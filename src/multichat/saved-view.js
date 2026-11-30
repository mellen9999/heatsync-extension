// saved-view.js — the posts you bookmarked, newest first: a keyboard list in the pane panel. Port of
// the site's /profile/saved (client/features/bookmarks), over the same GET /api/bookmarks (cursor
// pages of 50). The bookmark toggle itself lives in feed-engage.js.
//
//   <Space>b (vi normal mode) or Alt+B   open · j/k or arrows move (the end loads the next page)
//   enter  open the post   x  unsave (u  undo, until the panel closes or another row goes)   r  retry   esc  close
//
// No import/export: concatenated into the multichat bundle (build.js).

const SAVED_MAX = 500
const SAVED_SNIP = 140

// the route's bookmarks → the rows shown: bounded, junk dropped, text on one line
function savedNormalize(list) {
  const out = []
  for (const b of Array.isArray(list) ? list : []) {
    const id = String(b?.base36_id || '')
    if (!id) continue
    out.push({
      id,
      author: String(b.author_username || b.posted_username || '').slice(0, 40),
      text: String(b.content || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, SAVED_SNIP),
      at: String(b.bookmarked_at || ''),
    })
    if (out.length >= SAVED_MAX) break
  }
  return out
}

function savedAge(at, now = Date.now()) {
  const ms = now - Date.parse(at || '')
  if (!Number.isFinite(ms) || ms < 60000) return ''
  const m = Math.floor(ms / 60000)
  if (m < 60) return `${m}m`
  if (m < 1440) return `${Math.floor(m / 60)}h`
  return `${Math.floor(m / 1440)}d`
}

// which plain-words line a failed load reads as: the answer's status, none at all = offline
function savedErr(r) {
  if (r?.status === 401) return 'mc_social_login_first'
  if (r?.status === 429) return 'mc_saved_err_busy'
  return r?.status ? 'mc_saved_err_load' : 'mc_saved_err_offline'
}

function openSavedView() {
  if (!hsAuthToken) {
    showToast(t('mc_social_login_first'), 'error')
    return false
  }
  let rows = []
  let cursor = null
  let busy = false
  let loaded = false
  let err = ''
  let pending = null // the one row shown as removed: its DELETE waits for undo to lapse
  const removed = new Set() // ids gone or going: a page that lands late never brings one back
  const inflight = new Set()
  let lp = null

  const more = async () => {
    if (busy || (loaded && !cursor)) return
    busy = true
    err = ''
    const q = cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
    const r = await apiFetch(`/api/bookmarks?limit=50${q}`)
    busy = false
    if (!activePanePanel) return
    if (!r?.ok) {
      err = savedErr(r)
      if (rows.length) showToast(t(err), 'error')
      return void lp.render()
    }
    const have = new Set(rows.map((x) => x.id))
    const fresh = savedNormalize(r.data?.bookmarks).filter((x) => !have.has(x.id) && !removed.has(x.id))
    rows = rows.concat(fresh).slice(0, SAVED_MAX)
    cursor = r.data?.nextCursor || null
    loaded = true
    lp.render()
  }
  // the DELETE, once undo has lapsed; a failure puts the row back
  const commit = async (r) => {
    if (inflight.has(r.id)) return
    inflight.add(r.id)
    if (pending === r) pending = null
    const res = await apiFetch(`/api/bookmarks/${encodeURIComponent(r.id)}`, { method: 'DELETE' })
    inflight.delete(r.id)
    if (res?.ok) {
      feedBookmarkSet(r.id, false)
      rows = rows.filter((x) => x !== r)
    } else {
      r.gone = false
      removed.delete(r.id)
      showToast(res?.error || t('mc_feed_action_failed'), 'error')
    }
    lp.render()
  }
  const unsave = (r) => {
    if (!r || r.gone || inflight.has(r.id)) return
    if (pending) commit(pending)
    r.gone = true
    removed.add(r.id)
    pending = r
    lp.render()
  }
  const undo = () => {
    if (!pending) return
    pending.gone = false
    removed.delete(pending.id)
    pending = null
    lp.render()
  }
  lp = hsListPanel({
    title: t('mc_saved_title'),
    hint: t('mc_saved_hint'),
    cls: 'hs-sv',
    rows: () => rows,
    count: () => (loaded ? String(rows.length) : ''),
    note: () => (err ? t(err) : loaded ? t('mc_saved_empty') : ''),
    row: (r) =>
      r.gone
        ? [hsListCell('hs-fl-name hs-sv-gone', r.author), hsListCell('hs-fl-game', t('mc_saved_removed'))]
        : [
            hsListCell('hs-fl-name', r.author),
            hsListCell('hs-fl-game', r.text),
            hsListCell('hs-fl-up', savedAge(r.at)),
          ],
    onEnter: (r) => {
      const url = r.gone ? null : buildPostPermalink(r.id)
      if (url) window.open(url, '_blank', 'noopener,noreferrer')
    },
    onMove: (sel, len) => {
      if (sel >= len - 1) more()
    },
    onKey: (e, r) => {
      if (e.key === 'x') unsave(r)
      else if (e.key === 'u') undo()
      else if (e.key === 'r') more()
      else return false
      return true
    },
    onDone: () => {
      if (pending) commit(pending)
    },
  })
  if (!lp) return false
  more()
  return true
}

function savedKeyHandler(e) {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.code !== 'KeyB') return
  const a = /** @type {any} */ (document.activeElement)
  if (a && a.id !== 'hs-mc-input' && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) return
  if (!document.getElementById('hs-mc-messages')) return
  e.preventDefault()
  e.stopPropagation()
  openSavedView()
}
