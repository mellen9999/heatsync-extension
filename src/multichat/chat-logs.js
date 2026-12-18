// chat-logs.js — chat archive viewer panel.
// Opens via right-click → "chat logs". Hijacks #hs-mc-messages (same pattern
// as profile-card.js). Infinite scroll up via cursor pagination against
// /api/archive/user/:platform/:username/messages?channel=...

let activeChatLogs = null
// Load-more observer — module-scoped so each re-render disconnects the prior
// one. Otherwise every loading/search/scope re-render orphans an observer still
// pinning a detached sentinel node.
let _clLoadMoreObs = null
// Shape: {
//   username, platform, channel,        // channel = null → all-channels view
//   rows: [],                            // newest-first as returned
//   cursor: null,                        // next_cursor for older pagination
//   loading: false,
//   exhausted: false,
//   query: '',                           // search-within filter
//   scope: 'channel' | 'all'             // matches whether channel is set
// }

const HS_CL_PAGE = 100
const HS_CL_PUBLIC_ORIGIN = 'https://heatsync.org'

// HS_LOG_PLATFORMS (the platforms the archive stores) lives in feed-embed.js —
// that file is concatenated BEFORE this one, and a const referenced from an
// earlier file would still be in its temporal dead zone.

// Build a public /search/logs/ permalink out of the four things that identify one
// archived line. THE canonical builder — the archive viewer, the live-row
// permalink and the thread composer all mint their URLs here.
//
// URL shape mirrors server/routes/chat-log-permalinks.ts:
//   /search/logs/<platform>/<channel>/<yyyy-mm-dd>?m=<message_id>
//
// The date is the UTC day (the archive partitions on it), taken from the
// message's own timestamp — never from "now", which is a different day for
// anyone reading chat across UTC midnight. It only picks the PAGE: the
// resolver keys off (platform, channel, message_id) and ignores the date
// entirely, so a message whose archived timestamp lands a few hundred ms the
// other side of midnight still quotes correctly, it just anchors on the
// neighbouring day. `m` is best-effort — the channel-day URL is a real page
// on its own when the id is missing.
function buildLogPermalink({ platform, channel, messageId, time }) {
  const p = (platform || '').toLowerCase()
  const c = (channel || '').toLowerCase().replace(/^#/, '')
  if (!HS_LOG_PLATFORMS.has(p) || !c || !time) return null
  const d = new Date(time)
  if (Number.isNaN(d.getTime())) return null
  const ymd = d.toISOString().slice(0, 10)
  let url = `${HS_CL_PUBLIC_ORIGIN}/search/logs/${encodeURIComponent(p)}/${encodeURIComponent(c)}/${ymd}`
  if (messageId) url += `?m=${encodeURIComponent(messageId)}`
  return url
}

// Public post/thread permalink out of a base36 message id. THE canonical
// builder — every place that links to a heatsync post must use this, not
// hand-roll the URL. /share/<id> is the public THREAD page; /m/<id> is a
// DIFFERENT server route (the multichat overlay's own layout permalink) that
// happens to share the origin — pointing a post link at it 404s the reader.
function buildPostPermalink(id) {
  if (!id) return null
  return `${HS_CL_PUBLIC_ORIGIN}/share/${encodeURIComponent(id)}`
}

// Outgoing content for a quote-mode post — pure, no DOM/network, so this is
// the one piece of the flow a unit test can pin exactly. `state` carries the
// citation (permalink) and, when the row could not be cited, the raw text +
// author as a fallback quote. Returns null when there is nothing to quote at
// all (should never happen — startQuoteFromRow refuses to enter quote mode
// without one or the other).
function buildQuoteContent(state, words) {
  const quoteLine = state?.permalink || (state?.text ? `"${state.text}" — ${state.user || 'anonymous'}` : null)
  if (!quoteLine) return null
  return words ? `${words}\n${quoteLine}` : quoteLine
}

// Archive-viewer row → permalink. Channel falls back to the view's channel
// (the all-channels view carries it per-row instead).
function buildChatLogPermalink(r) {
  if (!activeChatLogs) return null
  return buildLogPermalink({
    platform: activeChatLogs.platform,
    channel: r.channel || activeChatLogs.channel,
    messageId: r.message_id,
    time: r.timestamp,
  })
}

// Live chat row → permalink. Reads the identity the row already carries; the
// row stamps data-msg-time for exactly this (see main.js).
//
// `|| 'twitch'` matches every other row reader (mod-toolbar.js, input.js): a
// twitch IRC message never sets m.platform — only kick and youtube stamp
// themselves — so an empty attribute means twitch by construction. Measured on
// a live channel, 481 of 494 rows were empty, so without this the permalink
// fell back to a retyped quote on all but the handful of rows peekSentHost had
// retagged. The fallback is safe in the direction that matters: a kick or
// youtube row always carries its own value and can never land here.
//
// An id made up here names nothing in the archive: a mod notice or a share callout drawn locally
// carries one (hs-synth-…), and a send being tracked has one too (hs-pend-…, on no row today). The
// link of such a row is the day page, as on the site, never `?m=hs-synth-…`.
const HS_LOCAL_MSG_ID_RE = /^hs-(?:pend|synth)-/
function buildRowPermalink(row) {
  if (!row) return null
  const id = row.dataset.msgId
  return buildLogPermalink({
    platform: row.dataset.msgPlatform || 'twitch',
    channel: row.dataset.msgChannel,
    messageId: HS_LOCAL_MSG_ID_RE.test(id || '') ? '' : id,
    time: Number(row.dataset.msgTime) || 0,
  })
}

async function copyChatLogPermalink(btn, r) {
  const url = buildChatLogPermalink(r)
  if (!url) return
  const ok = await window.HS.copyText(url)
  if (!ok) {
    try {
      showToast(t('common_clipboard_blocked'), 'error')
    } catch {}
  }
  const time = btn.querySelector('time')
  const prev = time.textContent
  time.textContent = ok ? t('mc_logs_copied') : t('mc_logs_failed')
  if (ok) btn.classList.add('hs-cl-time-copied')
  setTimeout(() => {
    time.textContent = prev
    btn.classList.remove('hs-cl-time-copied')
  }, 1200)
}

async function openChatLogsView(username, opts = {}) {
  if (!username) return
  username = String(username).toLowerCase()
  const platform = (opts.platform || 'twitch').toLowerCase()
  const channel = opts.channel ? String(opts.channel).toLowerCase() : null

  activeChatLogs = {
    username,
    platform,
    channel,
    rows: [],
    cursor: null,
    loading: false,
    exhausted: false,
    query: '',
    scope: channel ? 'channel' : 'all',
  }
  hsTakeoverSync()
  renderChatLogsView()
  clLiveRoomSync()
  await fetchChatLogsPage()
}

// The server pushes this person's new archive lines (any channel the archive
// hears, not just the ones this tab is in) to a socket that joined their
// `ulog:` room. The background owns the socket; like a thread view, this tab
// only names the room it is looking at (null leaves) and re-announces it so a
// restarted service worker re-joins.
const CL_ULOG_NAME_RE = /^[a-z0-9_]{1,40}$/
// a youtube name arrives as "@handle"; the room is keyed by the bare handle
const clRoomName = (u) => String(u || '').replace(/^@/, '')
let _clRoom = null
let _clRoomKeep = null
function clLiveRoomSync() {
  const st = activeChatLogs
  const room =
    st && CL_ULOG_NAME_RE.test(clRoomName(st.username)) && ['twitch', 'kick', 'youtube'].includes(st.platform)
      ? `ulog:${st.platform}:${clRoomName(st.username)}`
      : null
  if (room === _clRoom && (room === null || _clRoomKeep)) return
  _clRoom = room
  safeSendMessage({ type: 'feed_thread', room })
  if (_clRoomKeep) {
    cleanup.clearInterval(_clRoomKeep)
    _clRoomKeep = null
  }
  if (room) {
    _clRoomKeep = cleanup.setPageIntervalIfVisible(() => {
      if (_clRoom) safeSendMessage({ type: 'feed_thread', room: _clRoom })
    }, 30000)
  }
}

// Forget the open view without leaving its cell (a pane remount owns the rest).
function dropChatLogsState() {
  activeChatLogs = null
  clLiveRoomSync()
  hsTakeoverSync()
  if (_clLoadMoreObs) {
    cleanup.untrackObserver(_clLoadMoreObs)
    _clLoadMoreObs = null
  }
}

// × / Esc: logs is a cell, so closing it goes back to the tab's home cell.
function closeChatLogsView() {
  if (!activeChatLogs) return
  dropChatLogsState()
  mcLeaveSubPane()
}

async function fetchChatLogsPage() {
  if (!activeChatLogs || activeChatLogs.loading || activeChatLogs.exhausted) return
  activeChatLogs.loading = true
  const state = activeChatLogs
  const params = new URLSearchParams()
  if (state.channel) params.set('channel', state.channel)
  params.set('limit', String(HS_CL_PAGE))
  if (state.cursor) params.set('cursor', state.cursor)
  // the first page again (a refresh, another channel, a cleared search): the list starts whole
  else state.cut = false
  const path = `/api/archive/user/${encodeURIComponent(state.platform)}/${encodeURIComponent(state.username)}/messages?${params.toString()}`
  let resp
  try {
    resp = await apiFetch(path)
  } catch {
    resp = { ok: false }
  }
  if (!activeChatLogs || activeChatLogs !== state) return
  state.loading = false
  if (!resp?.ok || !resp.data) {
    // Do NOT latch `exhausted` on a FAILED request — fetchChatLogsPage
    // early-returns on it, so a single blip would permanently end the archive
    // with no way to retry. Flag the error; the next load-more can try again.
    state.loadError = true
    renderChatLogsView()
    return
  }
  state.loadError = false
  const incoming = resp.data.results || []
  // results are newest-first; append to bottom of list since we're loading older
  state.rows.push(...incoming)
  // Cap accumulated rows so full-repaint cost stays bounded (matches DOM_RENDER_CAP elsewhere).
  // The reader is at the bottom asking for older lines, so the newest ones go, and the list
  // says so at its top (renderChatLogsView): it no longer starts at the newest line.
  if (state.rows.length > 500) {
    state.rows.splice(0, state.rows.length - 500)
    state.cut = true
  }
  state.cursor = resp.data.next_cursor || null
  if (!state.cursor || incoming.length === 0) state.exhausted = true
  // Server kicked off ivr.fi historical backfill — flag so the UI shows a
  // "fetching history" hint and the user knows to retry shortly.
  if (resp.data.backfill_pending) state.backfillPending = true
  renderChatLogsView()
}

// A message the person sends WHILE their logs are open lands at the top of the
// list as it arrives — the same chat line, in the archive's row shape — instead
// of waiting for a reopen. Skipped while a search is showing (results are not a
// timeline), and for anything that is not a plain chat line from this person on
// this platform (and this channel, when the view is scoped to one).
function chatLogsLive(msg) {
  const st = activeChatLogs
  if (!st || st.query || !msg || msg.hidden || msg.isHistory) return
  if (msg.type && msg.type !== 'chat') return
  const platform = String(msg.platform === 'yt' ? 'youtube' : msg.platform || 'twitch').toLowerCase()
  if (platform !== st.platform) return
  if (String(msg.login || msg.user || '').toLowerCase() !== st.username) return
  const channel = String(msg.channel || '').toLowerCase()
  if (st.channel && channel !== st.channel) return
  if (typeof msg.text !== 'string' || !msg.text) return
  const stamp = new Date(msg.time || Date.now()).toISOString()
  // a refetch of the first page can hand back the line we already added live
  if (st.rows.some((r) => r.live && r.timestamp === stamp && r.message === msg.text)) return

  const r = {
    id: msg.id,
    live: true,
    timestamp: stamp,
    channel,
    username: st.username,
    display_name: msg.user,
    message: msg.text,
    platform,
    user_id: msg.userId,
    color: msg.color,
  }
  clInsertLive(r)
}

// A line the archive just heard (server push). The tab's own chat may already
// have added the same line through chatLogsLive — that one stays; this is the
// fallback for every channel the tab is NOT in.
function chatLogsServerLive(row) {
  const st = activeChatLogs
  if (!st || st.query || !row || typeof row.message !== 'string' || !row.message) return
  if (String(row.platform || '').toLowerCase() !== st.platform) return
  if (String(row.username || '').toLowerCase() !== st.username) return
  const channel = String(row.channel || '').toLowerCase()
  if (st.channel && channel !== st.channel) return
  const ts = new Date(row.timestamp).getTime()
  if (Number.isNaN(ts)) return
  for (const r of st.rows.slice(0, 40)) {
    if (row.message_id && r.message_id === row.message_id) return
    if (
      r.live &&
      r.message === row.message &&
      r.channel === channel &&
      Math.abs(new Date(r.timestamp).getTime() - ts) < 15000
    ) {
      // our own chat heard it first: keep that row, but adopt the archive's badges/ids
      r.message_id = r.message_id || row.message_id
      return
    }
  }
  clInsertLive({ ...row, id: row.id || `srv-${row.message_id || ts}`, channel, username: st.username, srv: true })
}

// user-log:removed — archive lines were taken down. ids = those lines; after /
// before = a timestamp window (both exclusive); neither = all of this person's
// lines (in `channel`, when named). Pure: the rows that survive.
function clRowsAfterRemoval(rows, d) {
  const after = d.after ? Date.parse(d.after) : null
  const before = d.before ? Date.parse(d.before) : null
  const ids = Array.isArray(d.ids) ? d.ids : null
  const channel = d.channel ? String(d.channel).toLowerCase() : ''
  return rows.filter((r) => {
    if (channel && String(r.channel || '').toLowerCase() !== channel) return true
    if (ids && !ids.includes(r.message_id)) return true
    const at = Date.parse(r.timestamp)
    if (after !== null && !(at > after)) return true
    if (before !== null && !(at < before)) return true
    return false
  })
}
function chatLogsServerRemoved(d) {
  const st = activeChatLogs
  if (!st || !d) return
  if (String(d.platform || '').toLowerCase() !== st.platform) return
  if (String(d.username || '').toLowerCase() !== st.username) return
  const kept = clRowsAfterRemoval(st.rows, d)
  if (kept.length === st.rows.length) return
  st.rows = kept
  renderChatLogsView()
}

function clInsertLive(r) {
  const st = activeChatLogs
  if (!st) return
  // A list cut at its top does not show the newest lines: a new one has no place in it. A full
  // list has no room either: making room took the oldest row, which the next page starts after,
  // so a line went missing from the middle of the archive for each one added. It is cut instead.
  if (st.cut) return
  if (st.rows.length >= 500) {
    st.cut = true
    renderChatLogsView()
    return
  }
  st.rows.unshift(r)

  const list = document.querySelector('#hs-mc-subpane .hs-cl-list')
  if (!list || list.querySelector('.hs-cl-empty')) {
    renderChatLogsView() // first row into an empty view needs the whole frame
    return
  }
  // Keep the reader's place: at the top, new lines just appear; scrolled down
  // into older lines, the view must not slide under them.
  const row = clRow(r)
  const atTop = list.scrollTop < 4
  list.insertBefore(row, list.firstChild)
  if (!atTop) list.scrollTop += row.offsetHeight
}

async function refreshChatLogs() {
  if (!activeChatLogs) return
  activeChatLogs.rows = []
  activeChatLogs.cursor = null
  activeChatLogs.exhausted = false
  activeChatLogs.backfillPending = false
  renderChatLogsView()
  await fetchChatLogsPage()
}

async function searchChatLogs(query) {
  if (!activeChatLogs) return
  activeChatLogs.query = query
  if (!query) {
    // Reset to full timeline
    activeChatLogs.rows = []
    activeChatLogs.cursor = null
    activeChatLogs.exhausted = false
    renderChatLogsView()
    await fetchChatLogsPage()
    return
  }
  activeChatLogs.loading = true
  const state = activeChatLogs
  const params = new URLSearchParams()
  params.set('q', query)
  params.set('username', state.username)
  if (state.channel) params.set('channel', state.channel)
  params.set('limit', String(HS_CL_PAGE))
  const path = `/api/archive/search?${params.toString()}`
  let resp
  try {
    resp = await apiFetch(path)
  } catch {
    resp = { ok: false }
  }
  if (!activeChatLogs || activeChatLogs !== state) return
  state.loading = false
  if (!resp?.ok || !resp.data) {
    // Clear the previous query's rows too — leaving them on screen relabels
    // them as results for THIS query. And don't latch exhausted on a failure.
    state.rows = []
    state.loadError = true
    renderChatLogsView()
    return
  }
  state.loadError = false
  state.rows = resp.data.results || []
  state.cut = false
  state.cursor = null
  state.exhausted = true
  renderChatLogsView()
}

function exportChatLogs(format) {
  if (!activeChatLogs?.rows.length) return
  const { username, channel, rows } = activeChatLogs
  let body, mime, ext
  if (format === 'json') {
    body = JSON.stringify(rows, null, 2)
    mime = 'application/json'
    ext = 'json'
  } else {
    body = rows
      .slice()
      .reverse()
      .map((r) => {
        const d = r.timestamp ? new Date(r.timestamp) : null
        const ts = d && !Number.isNaN(d.getTime()) ? d.toISOString().replace('T', ' ').slice(0, 19) : ''
        const ch = r.channel ? `#${r.channel}` : ''
        return `[${ts}] ${ch} <${r.display_name || r.username}> ${r.message}`
      })
      .join('\n')
    mime = 'text/plain'
    ext = 'txt'
  }
  const blob = new Blob([body], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `chatlogs-${username}${channel ? `-${channel}` : ''}.${ext}`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// The reader's place in the logs list: the first row in view, and how far under the list's top
// edge it sits. Every change redraws the whole view, and a redraw starts at the top: an older
// page arrived and the reader, who had scrolled to the bottom to ask for it, was back at the
// newest line, with every page (kick, e2e s23, 11-17). Read before the redraw, put back after.
function clReadPlace(list) {
  if (!list) return null
  const top = list.getBoundingClientRect().top
  for (const el of list.children) {
    if (!el._hsRow) continue
    const b = el.getBoundingClientRect()
    if (b.bottom > top) return { row: el._hsRow, dy: b.top - top }
  }
  return null
}
// A row that is gone (another search, another channel) leaves the list at the top.
function clRestorePlace(list, place) {
  if (!place) return
  for (const el of list.children) {
    if (el._hsRow !== place.row) continue
    list.scrollTop += el.getBoundingClientRect().top - list.getBoundingClientRect().top - place.dy
    return
  }
}

function renderChatLogsView() {
  const msgsEl = document.getElementById('hs-mc-subpane')
  if (!msgsEl || !activeChatLogs) return
  const place = clReadPlace(msgsEl.querySelector('.hs-cl-list'))
  msgsEl.textContent = ''

  const { username, channel, rows, loading, exhausted, query, scope } = activeChatLogs

  const wrap = document.createElement('div')
  wrap.className = 'hs-cl-wrap'

  // Header
  const hdr = document.createElement('div')
  hdr.className = 'hs-cl-hdr'

  const title = document.createElement('div')
  title.className = 'hs-cl-title'
  const tName = document.createElement('span')
  tName.className = 'hs-cl-title-name'
  tName.textContent = username
  const tSub = document.createElement('span')
  tSub.className = 'hs-cl-title-sub'
  tSub.textContent = channel ? `#${channel}` : t('mc_logs_all_channels')
  title.appendChild(tName)
  title.appendChild(tSub)
  hdr.appendChild(title)

  wrap.appendChild(hdr)

  // Controls
  const ctrls = document.createElement('div')
  ctrls.className = 'hs-cl-ctrls'

  const search = document.createElement('input')
  search.type = 'text'
  search.className = 'hs-cl-search'
  search.placeholder = t('mc_logs_search')
  search.title = t('mc_logs_search_title', [username])
  search.value = query || ''
  let searchTimer = null
  search.addEventListener('input', () => {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => searchChatLogs(search.value.trim()), 250)
  })
  ctrls.appendChild(search)

  // Scope toggle (channel ↔ all) only meaningful if we have a channel context
  if (channel) {
    const scopeBtn = document.createElement('button')
    scopeBtn.className = 'hs-cl-scope'
    scopeBtn.type = 'button'
    scopeBtn.textContent = scope === 'channel' ? `#${channel}` : t('mc_logs_all')
    scopeBtn.title = scope === 'channel' ? t('mc_logs_scope_channel', [channel]) : t('mc_logs_scope_all', [channel])
    scopeBtn.addEventListener('click', async () => {
      const newScope = scope === 'channel' ? 'all' : 'channel'
      activeChatLogs.scope = newScope
      activeChatLogs.channel = newScope === 'channel' ? channel : null
      activeChatLogs.rows = []
      activeChatLogs.cursor = null
      activeChatLogs.exhausted = false
      renderChatLogsView()
      await fetchChatLogsPage()
    })
    ctrls.appendChild(scopeBtn)
  }

  const refreshBtn = document.createElement('button')
  refreshBtn.className = 'hs-cl-export'
  refreshBtn.type = 'button'
  refreshBtn.textContent = '↻'
  refreshBtn.title = t('mc_logs_refresh')
  refreshBtn.addEventListener('click', () => refreshChatLogs())
  ctrls.appendChild(refreshBtn)

  const exportTxt = document.createElement('button')
  exportTxt.className = 'hs-cl-export'
  exportTxt.type = 'button'
  exportTxt.textContent = '.txt'
  exportTxt.title = t('mc_logs_export_txt')
  exportTxt.addEventListener('click', () => exportChatLogs('txt'))
  ctrls.appendChild(exportTxt)

  const exportJson = document.createElement('button')
  exportJson.className = 'hs-cl-export'
  exportJson.type = 'button'
  exportJson.textContent = '.json'
  exportJson.title = t('mc_logs_export_json')
  exportJson.addEventListener('click', () => exportChatLogs('json'))
  ctrls.appendChild(exportJson)

  // Public archive link — only meaningful when scoped to a channel (the
  // public surface is /search/logs/<platform>/<channel>/<date>, channel-keyed).
  if (channel) {
    const pub = document.createElement('a')
    pub.className = 'hs-cl-public-archive'
    pub.href = `${HS_CL_PUBLIC_ORIGIN}/search/logs/${encodeURIComponent(activeChatLogs.platform)}/${encodeURIComponent(channel)}`
    pub.target = '_blank'
    pub.rel = 'noopener noreferrer'
    pub.textContent = t('mc_logs_public')
    pub.title = t('mc_logs_public_title', [channel])
    ctrls.appendChild(pub)
  }

  wrap.appendChild(ctrls)

  // Body — message list
  const list = document.createElement('div')
  list.className = 'hs-cl-list'

  if (rows.length === 0 && !loading) {
    const empty = document.createElement('div')
    empty.className = 'hs-cl-empty'
    if (activeChatLogs.loadError) {
      // A failed request is not an empty archive — saying "no matches" for a
      // request that never succeeded is the same lie as the rest of this sweep.
      empty.textContent = t('mc_logs_load_failed')
    } else if (activeChatLogs.backfillPending) {
      const src = activeChatLogs.platform === 'kick' ? 'kick archive' : 'logs.ivr.fi'
      empty.textContent = t('mc_logs_backfill', [src])
    } else {
      empty.textContent = query
        ? t('mc_logs_no_matches', [query])
        : channel
          ? t('mc_logs_none_in_channel', [username, channel])
          : t('mc_logs_none', [username])
    }
    list.appendChild(empty)
  } else {
    // The newest lines were let go to keep the list short: say so where they were, and one
    // press starts the list from the newest line again.
    if (activeChatLogs.cut) {
      const newer = document.createElement('div')
      newer.className = 'hs-cl-loader hs-cl-retry hs-cl-newer'
      newer.textContent = `\u2191 ${t('mc_logs_refresh')}`
      newer.addEventListener('click', refreshChatLogs)
      list.appendChild(newer)
    }
    // Render newest-at-top (matches Twitch viewer card mental model)
    for (const r of rows) list.appendChild(clRow(r))
  }

  // Load-more sentinel at the bottom (scroll-down to load older)
  if (!exhausted) {
    const failed = !!activeChatLogs.loadError
    const sentinel = document.createElement('div')
    sentinel.className = 'hs-cl-loader'
    // an empty list already says the load failed, right above: the loader is then the way to try again
    const failedText = rows.length ? t('mc_logs_load_failed') : t('common_retry')
    sentinel.textContent = loading ? t('content_card_loading') : failed ? failedText : t('mc_logs_scroll_older')
    sentinel.classList.toggle('hs-cl-retry', failed && !loading)
    list.appendChild(sentinel)
    const more = () => {
      if (_clLoadMoreObs) {
        cleanup.untrackObserver(_clLoadMoreObs)
        _clLoadMoreObs = null
      }
      // said here: the list is only redrawn when the page answers, and a slow one read as nothing happening
      sentinel.textContent = t('content_card_loading')
      fetchChatLogsPage()
    }
    if (failed && !loading) sentinel.addEventListener('click', more)
    // IntersectionObserver auto-fires when sentinel scrolls into view
    if (!loading && 'IntersectionObserver' in window) {
      if (_clLoadMoreObs) {
        cleanup.untrackObserver(_clLoadMoreObs)
        _clLoadMoreObs = null
      }
      const st = { armed: !failed }
      _clLoadMoreObs = cleanup.trackObserver(
        new IntersectionObserver(
          (entries) => {
            if (clLoaderAsks(entries, st)) more()
          },
          { root: list, rootMargin: '200px' },
        ),
      )
      _clLoadMoreObs.observe(sentinel)
    }
  }

  wrap.appendChild(list)
  msgsEl.appendChild(wrap)
  clRestorePlace(list, place)
}

// Does the loader ask for the next page? In view = yes. But after a failed page it is still in
// view, and asking again at once was a request loop for as long as the api stayed down: no
// pause between tries, and no word on screen (the failure was only said on an empty list). Then
// it has to leave the view and come back ("scroll again", as its text says), or be clicked.
function clLoaderAsks(entries, st) {
  for (const e of entries) {
    if (!e.isIntersecting) st.armed = true
    else if (st.armed) return true
  }
  return false
}

// A row's element, tagged with the line it shows so the reader's place can be found again.
function clRow(r) {
  const el = renderChatLogRow(r)
  el._hsRow = r
  return el
}

function renderChatLogRow(r) {
  const row = document.createElement('div')
  row.className = 'hs-cl-row'
  if (r.deleted_at) row.classList.add('hs-cl-deleted')

  // Time sits right and IS the permalink (like the site's logTimeHtml): first
  // in source so the float lands on the first line. Click copies the public
  // /search/logs/ URL; modified/middle click opens it.
  const d = r.timestamp ? new Date(r.timestamp) : null
  if (d && !Number.isNaN(d.getTime())) {
    const hhmmss = d.toISOString().slice(11, 19)
    const url = buildChatLogPermalink(r)
    const ts = document.createElement(url ? 'a' : 'span')
    ts.className = 'hs-cl-time'
    const time = document.createElement('time')
    time.dateTime = d.toISOString()
    time.textContent = hhmmss
    ts.appendChild(time)
    if (url) {
      ts.href = url
      ts.target = '_blank'
      ts.rel = 'noopener'
      ts.title = t('mc_logs_copy_permalink')
      ts.setAttribute('aria-label', t('mc_logs_permalink_aria', [hhmmss]))
      ts.addEventListener('click', (e) => {
        e.stopPropagation()
        if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return
        e.preventDefault()
        copyChatLogPermalink(ts, r)
      })
    }
    row.appendChild(ts)
  }

  if (activeChatLogs && activeChatLogs.scope === 'all' && r.channel) {
    const ch = document.createElement('span')
    ch.className = 'hs-cl-ch'
    ch.textContent = `#${r.channel}`
    row.appendChild(ch)
  }

  if (r.badges_html) appendArchiveBadges(row, r.badges_html)

  const name = document.createElement('span')
  name.className = 'hs-cl-user'
  // The archive row names the chatter (user_id + platform when the server sent
  // them, else the twitch id chat already resolved for that name), so the name
  // wears the same colour + heatsync paint + 7TV paint as in live chat. The
  // row's own colour wins; ids it lacks are queued and repaint on arrival.
  hsNameApply(name, {
    name: r.display_name || r.username || '?',
    userId: r.user_id,
    platform: r.platform,
    colour: r.color || r.user_color,
    login: String(r.username || '').toLowerCase(),
  })
  name.append(bidiClosers(r.display_name || r.username))
  row.appendChild(name)

  const body = document.createElement('span')
  body.className = 'hs-cl-body'
  appendChatLogBody(body, r)
  body.append(bidiClosers(body.textContent))
  row.appendChild(body)

  return row
}

const CL_SAFE_EMOTE_ID = /^[A-Za-z0-9_-]{1,64}$/

function clEmoteCdnUrl(platform, id) {
  if (!CL_SAFE_EMOTE_ID.test(id)) return null
  if (platform === 'twitch') return `https://static-cdn.jtvnw.net/emoticons/v2/${id}/default/dark/1.0`
  if (platform === 'kick') return `https://files.kick.com/emotes/${id}/fullsize`
  return null
}

function clEmoteImg(host, src, alt) {
  const img = document.createElement('img')
  img.className = 'hs-cl-emote'
  img.src = src
  img.alt = alt
  img.loading = 'lazy'
  // a picture that cannot be had reads as its name, not a broken icon; heatsync's copy of a provider's
  // picture (the page-wide fallback, content/shared-utils.js) is asked first, and its answer decides
  const failed = () => {
    if (hsEmoteOnItsCopy(img)) return
    img.removeEventListener('error', failed)
    hsEmoteAsName(img)
  }
  img.addEventListener('error', failed)
  host.appendChild(img)
}

// Name/hash-based block gate — same blockedEmoteNames/blockedEmoteHashes sets
// chat and feed check (emotes.js loads before this module in the bundle).
// Fail open on neither set existing yet (never blocked before boot finishes)
// since that mirrors every other blocked-check callsite's `typeof !== undefined` guard.
function clEmoteBlocked(name, idOrHash) {
  if (typeof blockedEmoteHashes !== 'undefined' && idOrHash && blockedEmoteHashes.has(String(idOrHash))) return true
  // by name only where no key tells the emotes apart (rule 9)
  if (typeof blockedEmoteNames !== 'undefined' && name && blockedEmoteNames.has(name))
    return typeof emoteIsBlocked === 'function' ? emoteIsBlocked(name, { hash: idOrHash }) : true
  return false
}

// Emote CDN allowlist for the twitch name→url map (shape B, below) — that
// shape's url is a server-relayed string with NO protocol/host check before
// this fix. Fail closed: only these hosts over https ever become an <img src>;
// anything else renders as plain text instead of hotlinking (or worse)
// unverified origins. Keep in sync with the emote-serving subset of
// HS_IMG_DIRECT_HOSTS (feed-embed.js) and manifest img-src.
const CL_EMOTE_HOSTS = new Set([
  'static-cdn.jtvnw.net',
  'cdn.7tv.app',
  'cdn.betterttv.net',
  'cdn.frankerfacez.com',
  'files.kick.com',
  'heatsync.org',
  'cdn.heatsync.org',
])
function clEmoteUrlAllowed(url) {
  if (typeof url !== 'string' || !url) return false
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && CL_EMOTE_HOSTS.has(u.hostname)
  } catch {
    return false
  }
}

// The server's own render of the line (message_html) knows every provider's
// emotes — 7TV, BTTV, FFZ, twitch, kick — where emote_refs only carries
// twitch/kick, so a 7TV emote like `1984` came out as plain text that could not
// be hovered. It is read here as DATA, never inserted as markup: parsed in an
// inert <template>, then rebuilt node by node — text stays text, an <img> only
// survives as one of our own emote paths on an allowed host.
const CL_HS_EMOTE_PATH = /^\/e\/(?:7tv|bttv|ffz|hs|twitch|kick)\/[A-Za-z0-9_-]{1,64}$/
function clArchiveEmoteSrc(src) {
  if (typeof src !== 'string') return null
  if (src.startsWith('/')) return CL_HS_EMOTE_PATH.test(src) ? `https://heatsync.org${src}` : null
  return clEmoteUrlAllowed(src) ? src : null
}

// Real badge art for the channel the line was posted in. badges_html is the
// server's own render; read as DATA like message_html — only an <img> pointing
// at heatsync's own badge mirror survives, rebuilt node by node.
const CL_BADGE_PATH = /^\/(?:b\/(?:twitch|kick|youtube)\/[A-Za-z0-9_-]{1,64}|badges\/[a-z0-9_/-]{1,60}\.(?:svg|png))$/
function appendArchiveBadges(row, html) {
  if (typeof html !== 'string' || !html.includes('<img')) return
  const tpl = document.createElement('template')
  tpl.innerHTML = html
  const wrap = document.createElement('span')
  wrap.className = 'hs-cl-badges'
  for (const n of tpl.content.querySelectorAll('img')) {
    const src = n.getAttribute('src') || ''
    if (!CL_BADGE_PATH.test(src)) continue
    const img = document.createElement('img')
    img.className = 'hs-cl-badge-img'
    img.src = `https://heatsync.org${src}`
    img.alt = (n.getAttribute('alt') || '').slice(0, 40)
    img.title = img.alt
    img.loading = 'lazy'
    wrap.appendChild(img)
  }
  if (wrap.childNodes.length) row.appendChild(wrap)
}

// Text of a logged line with the same link rules as live chat: full urls,
// plus partial/defanged ones ("watch?v=…") when that setting is on. Linkified as
// escaped html, then rebuilt node by node — only http(s) anchors survive.
function appendLoggedText(host, text) {
  const raw = String(text == null ? '' : text)
  if (typeof linksEnabled === 'undefined' || !linksEnabled || !raw) return appendTextWithHashtags(host, raw)
  let html = escapeHtml(raw)
  html = html.replace(/https?:\/\/[^\s<]+/gi, (m) =>
    /[\u202a-\u202e\u2066-\u2069]/.test(m) ? m : `<a href="${m}" class="hs-mc-link hs-link">${m}</a>`,
  )
  html = linkifyPartialLinks(html)
  if (!html.includes('<a ')) return appendTextWithHashtags(host, raw)
  const tpl = document.createElement('template')
  tpl.innerHTML = html
  for (const n of tpl.content.childNodes) {
    if (n.nodeName === 'A' && /^https?:\/\//i.test(n.getAttribute('href') || '')) {
      const a = document.createElement('a')
      a.className = 'hs-mc-link hs-link hs-cl-link'
      a.href = n.getAttribute('href')
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      a.textContent = n.textContent
      a.addEventListener('click', (e) => e.stopPropagation())
      host.appendChild(a)
    } else appendTextWithHashtags(host, n.textContent || '')
  }
}

/** True when the line was drawn from message_html (caller skips its own shapes). */
function appendArchiveHtmlBody(host, html) {
  if (typeof html !== 'string' || !html.includes('<img')) return false
  const tpl = document.createElement('template')
  tpl.innerHTML = html
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) appendLoggedText(host, n.nodeValue || '')
      else if (n.nodeName === 'IMG') {
        const alt = n.getAttribute('alt') || ''
        const src = clArchiveEmoteSrc(n.getAttribute('src'))
        if (src && !clEmoteBlocked(alt)) {
          const prev = host.lastChild
          clEmoteImg(host, src, alt)
          // only a real overlay (something to sit on) goes zero-width + click-through;
          // a lone zero-width emote is just an emote and must stay interactive
          if ((n.classList.contains('zw') || n.classList.contains('zwo')) && prev?.tagName === 'IMG')
            host.lastChild.classList.add('zw')
        } else host.appendChild(document.createTextNode(alt))
      } else if (n.nodeType === 1) walk(n)
    }
  }
  walk(tpl.content)
  return true
}

function appendChatLogBody(host, r) {
  if (appendArchiveHtmlBody(host, r.message_html)) return
  const text = String(r.message || '')
  const refs = r.emote_refs || null

  // Shape A — position-based (Kick webhooks, IVR backfill). Mirrors the site +
  // server renderers so Kick rows show emotes instead of plain text.
  const list = refs && Array.isArray(refs.emotes) ? refs.emotes : []
  if (list.length > 0) {
    const spans = []
    for (const entry of list) {
      if (!entry || !CL_SAFE_EMOTE_ID.test(entry.emote_id || '') || !Array.isArray(entry.positions)) continue
      for (const p of entry.positions) {
        if (typeof p?.s !== 'number' || typeof p?.e !== 'number') continue
        if (p.s < 0 || p.e < p.s || p.e >= text.length) continue
        spans.push({ s: p.s, e: p.e, emote_id: entry.emote_id })
      }
    }
    if (spans.length > 0) {
      spans.sort((a, b) => a.s - b.s)
      let cursor = 0
      for (const span of spans) {
        if (span.s < cursor) continue
        if (span.s > cursor) appendLoggedText(host, text.slice(cursor, span.s))
        const slice = text.slice(span.s, span.e + 1)
        const altMatch = slice.match(/^\[emote:[^:]+:([^\]]+)\]$/)
        const altName = altMatch ? altMatch[1] : slice
        const src = clEmoteCdnUrl(r.platform, span.emote_id)
        // blocked → plain name, never the real image (matches chat/feed)
        if (src && !clEmoteBlocked(altName, span.emote_id)) clEmoteImg(host, src, altName)
        else host.appendChild(document.createTextNode(src ? altName : slice))
        cursor = span.e + 1
      }
      if (cursor < text.length) appendLoggedText(host, text.slice(cursor))
      return
    }
  }

  // Shape B — twitch name→url map (ext relay)
  const twitchEmotes = refs?.twitch || null
  if (!twitchEmotes) {
    appendLoggedText(host, text)
    return
  }
  const parts = text.split(/(\s+)/)
  for (const part of parts) {
    const emoteUrl = twitchEmotes[part]
    // blocked, OR the url fails the CDN allowlist (untrusted host) → plain
    // text; never set an unvalidated string straight into img.src.
    if (emoteUrl && !clEmoteBlocked(part) && clEmoteUrlAllowed(emoteUrl)) clEmoteImg(host, emoteUrl, part)
    else appendLoggedText(host, part)
  }
}

// ESC closes the panel (matches profile-card convention)
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Escape') return
    if (activeChatLogs) {
      e.preventDefault()
      closeChatLogsView()
      return
    }
    // Predictions/polls view — same convention, same file so the two takeover
    // surfaces can't disagree about what Escape does.
    if (typeof predViewOpen === 'function' && predViewOpen()) {
      e.preventDefault()
      closePredView()
    }
  },
  { signal: mcSignal, capture: true },
)

// Close-button repaint-race guard — the chat-logs and profile-card views
// full-repaint every time async data lands (fetch pages, enrich, live
// status), replacing their × node. A real mouse click then computes its
// target against the DETACHED old button and never reaches the direct click
// listener — the × silently "does nothing" (worst on popout cold loads,
// where everything is uncached and repaints stack up). Delegate on
// pointerdown instead: its target is whatever node is live at press time,
// so no repaint can outrun it. The direct listeners stay as backup; both
// close fns are idempotent (null-guard) so double-fire is a no-op. The
// paired click is swallowed once (350ms disarm) so whatever repaints in
// under the cursor doesn't receive a stray click.
document.addEventListener(
  'pointerdown',
  (e) => {
    if (e.button !== 0) return
    const x = e.target?.closest?.('.hs-pcard-close, .hs-pv-close')
    if (!x) return
    e.preventDefault()
    e.stopPropagation()
    const swallow = (c) => {
      c.stopPropagation()
      c.preventDefault()
    }
    document.addEventListener('click', swallow, { capture: true, once: true, signal: mcSignal })
    cleanup.setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 350)
    if (x.classList.contains('hs-pv-close')) closePredView()
    else if (typeof closeProfileCard === 'function') closeProfileCard()
  },
  { signal: mcSignal, capture: true },
)
