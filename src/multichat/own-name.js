// Said your name — the lines heatsync read in chat (twitch, kick, youtube) that said your name while you were away.
// GET /api/own-name → { state, on, unread, seen, hits[] }; POST /api/own-name/seen is "I looked". The switch is
// the account setting ownNameAlerts (settings › system › privacy). A cell of the mentions tab (tab-registry's
// `dyn` hook asks ownNameCells), drawn as a pane (MC_SUB_PANES.name, main-overlay.js). No import/export: concatenated into the
// multichat bundle (build.js MULTICHAT_MODULES) after mention-rules.js.
//
// Signed out: no cell, no request, no error (the list lives on the account). Every answer is hostile: the view is
// rebuilt field by field, bounded, and drawn with textContent; the link only ever goes to heatsync.org.

const OWN_NAME_HITS_MAX = 50
const OWN_NAME_STATES = new Set(['off', 'no-name', 'setting-up', 'pending', 'timeout', 'done'])
const OWN_NAME_PLATS = new Set(['twitch', 'kick', 'youtube'])
// the states that have a list to show (off / no name / setting up are the site's notes, the switch is in settings)
const OWN_NAME_LISTED = new Set(['pending', 'timeout', 'done'])

/** @type {null | {state: string, unread: number, seen: number, hits: object[]}} */
let ownNameView = null
let ownNameTimer = 0
// the list held is older than the worker's last word (or none was read): it is read when the mentions tab or the
// list is looked at, not on every frame in every open tab
let ownNameDirty = true

const ownNameText = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '')

/** the answer, rebuilt: only known fields, bounded, never trusted */
function ownNameClean(d) {
  if (!d || typeof d !== 'object' || !OWN_NAME_STATES.has(d.state)) return null
  const hits = []
  for (const h of Array.isArray(d.hits) ? d.hits.slice(0, OWN_NAME_HITS_MAX) : []) {
    if (!h || typeof h !== 'object' || !OWN_NAME_PLATS.has(h.platform)) continue
    const at = Date.parse(h.matched_at)
    if (!Number.isFinite(at)) continue
    hits.push({
      platform: h.platform,
      channel: ownNameText(h.channel, 60),
      name: ownNameText(h.display_name, 60) || ownNameText(h.username, 60),
      snippet: ownNameText(h.snippet, 500),
      at,
      // a site-relative address only: the link can never leave heatsync.org
      url: typeof h.url === 'string' && /^\/[^/\\]/.test(h.url) ? `https://heatsync.org${h.url.slice(0, 500)}` : '',
    })
  }
  const unread = Number(d.unread)
  const seen = Number(d.seen)
  return {
    state: d.state,
    unread: Number.isFinite(unread) && unread > 0 ? Math.min(Math.floor(unread), 999) : 0,
    seen: Number.isFinite(seen) && seen > 0 ? seen : 0,
    hits,
  }
}

/** read the list again; signed out answers null and asks nothing */
async function ownNameLoad() {
  ownNameDirty = false
  if (!hsAuthToken) {
    ownNameView = null
    return null
  }
  try {
    const r = await apiFetch('/api/own-name')
    ownNameView = r?.ok ? ownNameClean(r.data) : null
  } catch {
    ownNameView = null
  }
  ownNameCellsChanged()
  return ownNameView
}

/** one read for a burst (a line, a line, the list opened): the frame and the switch both come here */
function ownNameRefreshSoon() {
  if (ownNameTimer) return
  ownNameTimer = setTimeout(() => {
    ownNameTimer = 0
    ownNameLoad().then(() => ownNamePaneRedraw())
  }, 400)
}

/** a login (or the page's start): nothing held is this account's; the list is read when it is looked at */
function ownNameReset() {
  ownNameView = null
  ownNameDirty = true
}

/** the worker heard own-name:changed: read at once only when the list or its tab is on screen, else when it opens */
function ownNameChanged() {
  ownNameDirty = true
  const pane = document.getElementById('hs-mc-subpane')
  if (currentTab === 'mentions' || pane?.classList.contains('hs-ownname-pane')) ownNameRefreshSoon()
}

/** the cells the mentions tab shows beside itself: none unless there is a list (asked on that tab: stale = read it) */
function ownNameCells() {
  if (ownNameDirty && hsAuthToken && currentTab === 'mentions') ownNameRefreshSoon()
  if (!hsAuthToken || !ownNameView || !OWN_NAME_LISTED.has(ownNameView.state)) return []
  const n = ownNameView.unread
  return [
    { id: 'mentions', labelKey: 'mc_tab_mentions' },
    { id: 'name', label: n ? `${t('mc_ownname_cell')} ${n}` : t('mc_ownname_cell') },
  ]
}

function ownNameCellsChanged() {
  if (currentTab === 'mentions' && typeof renderSubRow === 'function') renderSubRow()
}

/** "I looked": the count restarts from now, here and on every other client */
async function ownNameMarkSeen() {
  if (!ownNameView || !ownNameView.unread) return
  ownNameView.unread = 0
  ownNameCellsChanged()
  try {
    await apiFetch('/api/own-name/seen', { method: 'POST', body: {} })
  } catch {}
}

function ownNameNote(pane, text) {
  const el = document.createElement('div')
  el.className = 'hs-ownname-note'
  el.textContent = text
  pane.append(el)
}

function ownNameRow(h, fresh) {
  const mk = platformMark(h.platform)
  /** @type {HTMLAnchorElement | HTMLDivElement} */
  let row
  if (h.url) {
    const link = document.createElement('a')
    link.href = h.url
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    row = link
  } else row = document.createElement('div')
  row.className = `hs-ownname-row${fresh ? ' hs-ownname-fresh' : ''}`
  const tag = document.createElement('span')
  tag.className = 'hs-ownname-plat'
  if (mk.logo) tag.innerHTML = platformMarkInner(mk)
  else {
    tag.textContent = mk.label
    tag.style.color = mk.color
  }
  const where = document.createElement('span')
  where.className = 'hs-ownname-where'
  where.textContent = h.channel
  const when = document.createElement('span')
  when.className = 'hs-ownname-when'
  when.textContent = formatTimeFromTs(h.at)
  const text = document.createElement('span')
  text.className = 'hs-ownname-text'
  text.textContent = `${h.name}: ${h.snippet}`
  row.append(tag, where, when, text)
  return row
}

/** the list, drawn into the pane (a redraw keeps the same node) */
function ownNamePaneDraw(pane, fillFrom) {
  pane.replaceChildren()
  const v = ownNameView
  if (!v) return ownNameNote(pane, t('mc_ownname_timeout'))
  if (v.state === 'timeout') ownNameNote(pane, t('mc_ownname_timeout'))
  else if (!v.hits.length) ownNameNote(pane, t(v.state === 'pending' ? 'mc_ownname_pending' : 'mc_ownname_empty'))
  const list = document.createElement('div')
  list.className = 'hs-ownname-list'
  list.setAttribute('role', 'list')
  for (const h of v.hits) list.append(ownNameRow(h, h.at > fillFrom))
  pane.append(list)
}

let ownNameOpenFrom = 0

function ownNamePaneRedraw() {
  const pane = document.getElementById('hs-mc-subpane')
  if (!pane?.classList.contains('hs-ownname-pane')) return
  ownNamePaneDraw(pane, ownNameOpenFrom)
  // a line that lands under the eyes is seen at once
  if (!document.hidden) ownNameMarkSeen()
}

/** MC_SUB_PANES.name: the list opens, is read, and the count restarts */
async function ownNamePane(pane) {
  pane.classList.add('hs-ownname-pane')
  pane.addEventListener('keydown', (e) => {
    if (e.key !== 'j' && e.key !== 'k') return
    const rows = [...pane.querySelectorAll('a.hs-ownname-row')]
    const at = rows.indexOf(e.target)
    if (at < 0) return
    rows[at + (e.key === 'j' ? 1 : -1)]?.focus()
    e.preventDefault()
  })
  ownNameOpenFrom = ownNameView?.seen || 0
  ownNamePaneDraw(pane, ownNameOpenFrom)
  await ownNameLoad()
  if (!pane.isConnected) return
  ownNameOpenFrom = ownNameOpenFrom || ownNameView?.seen || 0
  ownNamePaneDraw(pane, ownNameOpenFrom)
  ownNameMarkSeen()
}

const _onceGuardsOwnName = {}
if (!_onceGuardsOwnName.listener) {
  _onceGuardsOwnName.listener = true
  try {
    // the worker heard own-name:changed (a line kept, or the list was opened on another client)
    const hub = /** @type {any} */ (cleanup) // HsCleanup's d.ts lacks addListener (as whispers.js)
    hub.addListener(chrome.runtime?.onMessage, (msg) => {
      if (msg?.type === 'own_name_changed' && hsAuthToken) ownNameChanged()
    })
  } catch {}
}
