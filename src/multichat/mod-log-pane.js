// Mod-action log tab — local-only history of ban/timeout/unban/delete actions
// (self + observed, all channels), newest-first. Streamers pop this out and
// drag it to a stream monitor. Data: modActionLog (main-state.js), recorded at the
// irc/kick message chokepoints. Render: safe createElement + textContent only
// (no innerHTML), mirroring renderPinnedTab; display strings from mod-log.js's
// unit-tested modLogLine().
// one logged action as a row: its time, the channel, what happened, and who did it when that is known
// (only actions taken through heatsync say). createElement + textContent only, never innerHTML.
function modLogRowEl(e) {
  const row = document.createElement('div')
  row.className = `hs-modlog-row hs-modlog-${e.action || 'action'}`
  const time = document.createElement('span')
  time.className = 'hs-modlog-time'
  try {
    time.textContent = new Date(e.time || 0).toLocaleTimeString()
  } catch {
    time.textContent = ''
  }
  row.appendChild(time)
  if (e.channel) {
    const ch = document.createElement('span')
    ch.className = 'hs-modlog-channel'
    ch.textContent = e.channel
    row.appendChild(ch)
  }
  const body = document.createElement('span')
  body.className = 'hs-modlog-body'
  body.textContent = modLogLine(e, t)
  row.appendChild(body)
  const by = modLogBy(e, t)
  if (by) {
    const who = document.createElement('span')
    who.className = 'hs-modlog-actor'
    who.textContent = by
    row.appendChild(who)
  }
  return row
}

// the runs the person opened, by the id of each run's first entry
const modLogOpenRuns = new Set()

// what the pane is narrowed to: one action and a word in the target or the channel. Per pane, not saved,
// like the site's (client/components/chat-tile/tabbar.js).
const modLogFilter = { action: '', query: '' }
const MODLOG_FILTER_ACTIONS = [
  ['', 'mc_logs_all'],
  ['ban', 'content_card_ban'],
  ['timeout', 'mc_input_timeout'],
  ['delete', 'mc_input_delete'],
]
let modLogFilterTimer = 0

// the two controls above the rows. Drawn once per visit: a redraw of the rows leaves them (and the
// caret in the box) alone, so typing is never cut off.
function modLogFilterBar() {
  const bar = document.createElement('div')
  bar.className = 'hs-modlog-filterbar'
  const sel = document.createElement('select')
  sel.className = 'hs-modlog-filter-select'
  sel.setAttribute('aria-label', t('mc_modlog_filter_action'))
  for (const [value, key] of MODLOG_FILTER_ACTIONS) {
    const o = document.createElement('option')
    o.value = value
    o.textContent = t(key)
    sel.appendChild(o)
  }
  sel.value = modLogFilter.action
  sel.addEventListener('change', () => {
    modLogFilter.action = sel.value
    renderModLogTab()
  })
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'hs-modlog-filter-input'
  input.placeholder = t('mc_modlog_filter_ph')
  input.setAttribute('aria-label', t('mc_modlog_filter_aria'))
  input.autocomplete = 'off'
  input.spellcheck = false
  input.value = modLogFilter.query
  input.addEventListener('input', () => {
    cleanup.clearTimeout(modLogFilterTimer)
    modLogFilterTimer = cleanup.setTimeout(() => {
      modLogFilter.query = input.value
      renderModLogTab()
    }, 150)
  })
  bar.append(sel, input)
  return bar
}

// `/` on the mod log (nothing being typed in) goes to the box; escape in the box clears it, and with
// nothing in it hands the keys back to the page
function modLogPaneKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return
  if (typeof currentTab === 'undefined' || currentTab !== 'modlog') return
  const box = /** @type {HTMLInputElement | null} */ (document.querySelector('#hs-mc-messages .hs-modlog-filter-input'))
  if (!box) return
  const el = /** @type {HTMLElement | null} */ (e.target)
  if (e.key === '/' && !(el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)))) {
    e.preventDefault()
    e.stopPropagation()
    box.focus()
  } else if (e.key === 'Escape' && el === box) {
    e.preventDefault()
    e.stopPropagation()
    if (box.value) {
      box.value = ''
      cleanup.clearTimeout(modLogFilterTimer)
      modLogFilter.query = ''
      renderModLogTab()
    } else box.blur()
  }
}
if (typeof mcSignal !== 'undefined')
  document.addEventListener('keydown', modLogPaneKey, { capture: true, signal: mcSignal })

function renderModLogTab() {
  if ((typeof activeProfileCard !== 'undefined' && activeProfileCard) || hsPanePanelOpen()) return
  const msgsEl = document.getElementById('hs-mc-messages')
  if (!msgsEl) return
  // the run the keyboard sits on: the redraw below puts focus back on it
  const held = /** @type {HTMLElement | null} */ (document.activeElement?.closest?.('.hs-modlog-run'))?.dataset.run
  // the bar stays where it is across redraws; anything else on the pane (another tab's rows) goes
  let bar = /** @type {HTMLElement | null} */ (msgsEl.querySelector(':scope > .hs-modlog-filterbar'))
  for (const c of [...msgsEl.children]) if (c !== bar) c.remove()
  if (!bar) {
    bar = modLogFilterBar()
    msgsEl.appendChild(bar)
  }
  const connect = typeof modlogConnectRow === 'function' ? modlogConnectRow() : null
  if (connect) msgsEl.insertBefore(connect, bar)
  const log = typeof modActionLog !== 'undefined' ? modActionLog : []
  const shown = filterModLog(log, modLogFilter)
  if (!shown.length) {
    const empty = document.createElement('div')
    empty.className = 'hs-mc-empty'
    empty.textContent = t(log.length ? 'mc_modlog_no_match' : 'mc_social_no_mod_actions')
    msgsEl.appendChild(empty)
    return
  }
  // timeouts and bans in a row fold into one line that opens to every original line (mod-log-runs.js);
  // oldest first in, newest first on screen
  const items = foldModLogRuns(shown)
  const runIds = new Set()
  const frag = document.createDocumentFragment()
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.type === 'line') {
      frag.appendChild(modLogRowEl(it.entry))
      continue
    }
    const id = String(it.entries[0].id)
    runIds.add(id)
    const open = modLogOpenRuns.has(id)
    const { key, n } = modLogRunHeader(it)
    const head = document.createElement('button')
    head.type = 'button'
    head.className = `hs-modlog-row hs-modlog-run ${it.bans ? 'hs-modlog-ban' : 'hs-modlog-timeout'}`
    head.dataset.run = id
    head.setAttribute('aria-expanded', String(open))
    const mark = document.createElement('span')
    mark.setAttribute('aria-hidden', 'true')
    mark.textContent = open ? '▾' : '▸'
    const label = document.createElement('span')
    label.className = 'hs-modlog-body'
    label.textContent = t(key, [n])
    head.append(mark, label)
    head.addEventListener('click', () => {
      head.focus()
      if (!modLogOpenRuns.delete(id)) modLogOpenRuns.add(id)
      renderModLogTab()
    })
    frag.appendChild(head)
    if (!open) continue
    for (let j = it.entries.length - 1; j >= 0; j--) {
      const sub = modLogRowEl(it.entries[j])
      sub.classList.add('hs-modlog-sub')
      frag.appendChild(sub)
    }
  }
  // a run that left the log (trimmed away) is forgotten, so its id cannot reopen a different run
  for (const id of modLogOpenRuns) if (!runIds.has(id)) modLogOpenRuns.delete(id)
  msgsEl.appendChild(frag)
  if (held !== undefined)
    /** @type {HTMLElement | null} */ (msgsEl.querySelector(`.hs-modlog-run[data-run="${CSS.escape(held)}"]`))?.focus()
}
