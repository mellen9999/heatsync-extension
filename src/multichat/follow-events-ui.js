// follow-events-ui.js — the settings group for which followed channels show their event lines (notifications ›
// channels with event lines): a search box, a checklist of every channel you follow, check all / uncheck all, a note
// on what a new follow does, and the "only these games" list. Every rule is the site's (follow-events.js asks
// hsFollowEvt) and the server applies the filter; this file only draws and listens.
//
// The checklist is virtualized: rows are placed at a fixed height and only the ones in view (plus a few) exist, so
// 2,000 follows draw about 20 rows. Toggling a row redraws the list in place, never the whole panel.
//
//   feGroupHtml()          the group (settings-ui drops it under notifications, after the stream events)
//   feBind(msgsEl)         the listeners and the first paint of the list, once per panel paint
//   feRowKey(row, key)     a key pressed on a focused settings row: true when it was ours
//   feRepaint()            the whole panel again (the lists arrived, or came back from the account)
//
// Keyboard: in the settings, j/k reach the list, enter opens it; then j k move, space (or enter, x) toggles, / searches,
// g G home end page-up page-down jump, esc leaves. A listed game is a row too: delete removes it.

const FE_FOLD = 'followevents'
const FE_OVERSCAN = 4
const FE_PAGE = 8
const FE_FALLBACK_ROW_PX = 24
const FE_FALLBACK_ROWS = 10
const FE_LIST_ROW = 'followevents:list'
// the panel-wide listeners feBind keeps (one set, replaced on every paint)
const FE_LISTENERS = [
  ['_hsFeClick', 'click'],
  ['_hsFeInput', 'input'],
  ['_hsFeKey', 'keydown'],
  ['_hsFeFocus', 'focusin'],
]

let feShown = [] // the rows the search shows, as last drawn

/** @returns {HTMLElement | null} */
const feInPanel = (sel) => /** @type {HTMLElement | null} */ (document.querySelector(`#hs-mc-messages ${sel}`))

/** text into a part of the panel, if the panel is showing it */
function feText(sel, text) {
  const n = feInPanel(sel)
  if (n) n.textContent = text
}

/** a part of the panel shown or hidden, if the panel is showing it */
function feHide(sel, hidden) {
  const n = feInPanel(sel)
  if (n) n.hidden = hidden
}

function feEl(tag, cls, text) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = text
  return n
}

function feRepaint() {
  if (currentTab === 'settings') renderSettingsTab()
}

/** where the cursor is, in words, so a redraw of the panel can put it back */
function feActiveField() {
  const a = document.activeElement
  if (!(a instanceof HTMLElement) || !a.closest('.hs-mc-fe')) return ''
  return a.classList.contains('hs-mc-fe-list') ? 'list' : a.dataset.feField || ''
}

// ── markup ─────────────────────────────────────────────────────────────────

function feNoteGroup(title, text, retry) {
  return (
    `<div class="hs-mc-settings-group">${title}` +
    `<div class="hs-mc-setting-row"><span class="hs-mc-fe-note">${escapeHtml(text)}</span>` +
    (retry
      ? `<button type="button" class="hs-mc-settings-btn" data-fe-action="reload">${escapeHtml(t('mc_fe_retry'))}</button>`
      : '') +
    '</div></div>'
  )
}

/** signed out: the channels hidden on this device, each with a button to show it again */
function feDeviceGroup(title) {
  const rows = [...hsFollowDevice].map(([key, e]) => {
    const label = escapeHtml(t('mc_fe_device_show', [e.channel]))
    return (
      `<div class="hs-mc-setting-row"><span class="hs-mc-fe-note">${escapeHtml(e.channel)}</span>` +
      `<button type="button" class="hs-mc-settings-btn" data-fe-action="dev-show" data-fe-key="${escapeHtml(key)}">${label}</button></div>`
    )
  })
  return (
    `<div class="hs-mc-settings-group">${title}` +
    `<div class="hs-mc-setting-row"><span class="hs-mc-fe-note">${escapeHtml(t('mc_fe_device_note'))}</span></div>` +
    `${rows.join('')}</div>`
  )
}

function feGameRowHtml(name) {
  const n = escapeHtml(name)
  const label = escapeHtml(t('mc_fe_game_remove', [name]))
  return (
    `<div class="hs-mc-setting-row hs-mc-fe-game" data-set-row="followevents:game:${n}" data-fe-game="${n}">` +
    `<span class="hs-mc-fe-name">${n}</span>` +
    hsXButtonHtml('hs-x-inline', label, `data-fe-action="game-remove" data-fe-game="${n}" title="${label}"`) +
    '</div>'
  )
}

function feInHtml(field, ph, extra) {
  const p = escapeHtml(ph)
  return `<input type="text" class="hs-mc-fe-in" data-fe-field="${field}" autocomplete="off" spellcheck="false" placeholder="${p}" aria-label="${p}"${extra || ''}>`
}

const feBtnHtml = (action, key, hidden) =>
  `<button type="button" class="hs-mc-settings-btn" data-fe-action="${action}"${hidden ? ' hidden' : ''}>${escapeHtml(t(key))}</button>`

function feGroupHtml() {
  feUi.focus = feActiveField()
  const fold = _setCollapsed.has(`notifs|${FE_FOLD}`)
  const title =
    `<div class="hs-mc-settings-group-title" data-set-fold="${FE_FOLD}">${fold ? '▸ ' : '▾ '}` +
    `${escapeHtml(t('mc_fe_title'))}</div>`
  if (fold) return `<div class="hs-mc-settings-group">${title}</div>`
  if (!hsAuthToken) {
    feData.loaded = false
    return hsAuthToken === false ? feDeviceGroup(title) : feNoteGroup(title, t('mc_main_cw_signin'))
  }
  const stale = feData.loaded && Date.now() - feData.at > FE_REFRESH_MS
  if ((!feData.loaded || stale) && !feData.loading && Date.now() - feData.failedAt > FE_RETRY_MS) {
    void feLoadSettings().then((changed) => changed && feRepaint())
  }
  if (!feData.loaded) {
    if (!feData.failedAt) return feNoteGroup(title, t('mc_fe_loading'))
    return feNoteGroup(title, feData.unauthed ? t('mc_main_cw_signin') : t('mc_feed_action_failed'), !feData.unauthed)
  }
  const listLabel = escapeHtml(t('mc_fe_channels'))
  return (
    `<div class="hs-mc-settings-group">${title}` +
    '<div class="hs-mc-setting-row hs-mc-setting-row-block hs-mc-fe">' +
    `<div class="hs-mc-fe-head">${listLabel}</div>` +
    `<div class="hs-mc-fe-note">${escapeHtml(t('mc_fe_channels_hint'))}</div>` +
    '<div class="hs-mc-fe-bar">' +
    feInHtml('search', t('mc_fe_search'), ` value="${escapeHtml(feUi.query)}"`) +
    feBtnHtml('all', 'mc_fe_check_all') +
    feBtnHtml('none', 'mc_fe_uncheck_all') +
    '</div>' +
    '<div class="hs-mc-fe-count" aria-live="polite"></div>' +
    `<div class="hs-mc-fe-list" data-set-row="${FE_LIST_ROW}" tabindex="0" role="listbox" aria-multiselectable="true" aria-label="${listLabel}"><div class="hs-mc-fe-spacer"></div></div>` +
    '<div class="hs-mc-fe-note hs-mc-fe-status"></div>' +
    feBtnHtml('retry', 'mc_fe_retry', true) +
    '<div class="hs-mc-fe-note hs-mc-fe-new"></div>' +
    `<div class="hs-mc-fe-note hs-mc-fe-keys">${escapeHtml(t('mc_fe_keys'))}</div>` +
    '</div>' +
    '<div class="hs-mc-setting-row hs-mc-setting-row-block hs-mc-fe">' +
    `<div class="hs-mc-fe-head">${escapeHtml(t('mc_fe_games'))}</div>` +
    `<div class="hs-mc-fe-note">${escapeHtml(t('mc_fe_games_hint'))}</div>` +
    '<div class="hs-mc-fe-bar">' +
    feInHtml(
      'game',
      t('mc_fe_game_ph'),
      ` maxlength="${hsFollowEvt.MAX_FOLLOW_EVENT_GAME_LEN}" list="hs-mc-fe-cats" value="${escapeHtml(feUi.game)}"`,
    ) +
    feBtnHtml('game-add', 'mc_fe_game_add') +
    feBtnHtml('game-clear', 'mc_fe_game_clear', true) +
    '</div>' +
    '<datalist id="hs-mc-fe-cats"></datalist>' +
    '<div class="hs-mc-fe-note hs-mc-fe-gnote"></div>' +
    '</div>' +
    '<div class="hs-mc-fe-games"></div>' +
    '</div>'
  )
}

// ── drawing ────────────────────────────────────────────────────────────────

function feRowPx(list) {
  const px = parseFloat(getComputedStyle(list).getPropertyValue('--hs-mc-fe-row'))
  return Number.isFinite(px) && px > 0 ? px : FE_FALLBACK_ROW_PX
}

/** the rows in view (and a few either side), at their fixed places */
function feDrawRows() {
  const list = feInPanel('.hs-mc-fe-list')
  const spacer = /** @type {HTMLElement | null | undefined} */ (list?.firstElementChild)
  if (!list || !spacer) return
  // every layout read comes before the first write: a box read between emptying the spacer and refilling it sees
  // the scroll range collapsed, and the browser puts the scroll back at the top
  const h = feRowPx(list)
  const visible = list.clientHeight || h * FE_FALLBACK_ROWS
  const { first, last } = feWindow(list.scrollTop, visible, h, feShown.length, FE_OVERSCAN)
  const st = feData.channels
  const rows = []
  for (let i = first; i < last; i++) {
    const r = feShown[i]
    const shown = hsFollowEvt.isChannelShown(st, r.key)
    const row = feEl('div', `hs-mc-fe-row${i === feUi.cursor ? ' cur' : ''}`)
    row.id = `hs-mc-fe-row-${i}`
    row.setAttribute('role', 'option')
    row.setAttribute('aria-selected', shown ? 'true' : 'false')
    row.dataset.i = String(i)
    row.style.top = `${i * h}px`
    const pill = feEl('span', `hs-mc-toggle-pill${shown ? ' active' : ''}`)
    pill.setAttribute('aria-hidden', 'true')
    row.append(pill, feEl('span', 'hs-mc-fe-name', r.label))
    rows.push(row)
  }
  spacer.style.height = `${feShown.length * h}px`
  spacer.replaceChildren(...rows)
  if (feShown.length)
    list.setAttribute('aria-activedescendant', `hs-mc-fe-row-${Math.min(feUi.cursor, feShown.length - 1)}`)
  else list.removeAttribute('aria-activedescendant')
}

/** the count, the notes and the rows: everything in the channel half that a click or a search changes */
function feDrawAll() {
  const count = feInPanel('.hs-mc-fe-count')
  if (!count) return
  const rows = feRows()
  feShown = feFilterRows(rows, feUi.query)
  feUi.cursor = Math.max(0, Math.min(feUi.cursor, feShown.length - 1))
  count.textContent = t('mc_fe_count', [String(feShown.length), String(rows.length)])
  feText('.hs-mc-fe-new', t(feData.channels.mode === 'only' ? 'mc_fe_new_hidden' : 'mc_fe_new_shown'))
  const state = feData.note === 'full' ? 'full' : feData.followsStatus
  const words = {
    loading: 'mc_fe_loading',
    failed: 'mc_fe_failed',
    no_twitch: 'mc_fe_no_twitch',
    relink: 'mc_fe_relink',
    full: 'mc_fe_full',
  }
  feText(
    '.hs-mc-fe-status',
    state
      ? t(words[state], state === 'full' ? [String(hsFollowEvt.MAX_FOLLOW_EVENT_CHANNELS)] : [])
      : feShown.length
        ? ''
        : t('mc_fe_none'),
  )
  feHide('[data-fe-action="retry"]', feData.followsStatus !== 'failed')
  feDrawRows()
}

function feDrawGames() {
  const box = feInPanel('.hs-mc-fe-games')
  if (!box) return
  box.innerHTML = feData.games.map(feGameRowHtml).join('')
  feText(
    '.hs-mc-fe-gnote',
    feData.gamesNote
      ? t('mc_fe_games_full', [String(hsFollowEvt.MAX_FOLLOW_EVENT_GAMES)])
      : feData.games.length
        ? ''
        : t('mc_fe_games_all'),
  )
  feHide('[data-fe-action="game-clear"]', feData.games.length === 0)
  if (_setFocusRow) feInPanel(`[data-set-row="${CSS.escape(_setFocusRow)}"]`)?.classList.add('hs-mc-set-row-focus')
}

// ── actions ────────────────────────────────────────────────────────────────

function feMove(to) {
  if (!feShown.length) return
  const list = feInPanel('.hs-mc-fe-list')
  if (!list) return
  feUi.cursor = Math.max(0, Math.min(feShown.length - 1, to))
  const h = feRowPx(list)
  const top = feUi.cursor * h
  const visible = list.clientHeight || h * FE_FALLBACK_ROWS
  if (top < list.scrollTop) list.scrollTop = top
  else if (top + h > list.scrollTop + visible) list.scrollTop = top + h - visible
  feUi.top = list.scrollTop
  feDrawRows()
}

function feToggleAt(i) {
  const r = feShown[i]
  if (!r) return
  feUi.cursor = i
  feToggle(r.key)
  feDrawAll()
}

/** check all / uncheck all act on what the search shows, or on everything when nothing is typed */
function feAll(shown) {
  feSetAll(
    feShown.map((r) => r.key),
    shown,
    feUi.query.trim() === '',
  )
  feDrawAll()
}

function feGameAdd() {
  const input = /** @type {HTMLInputElement | null} */ (feInPanel('[data-fe-field="game"]'))
  if (!input) return
  if (feAddGame(input.value)) {
    input.value = ''
    feUi.game = ''
  }
  feDrawGames()
}

function feGameRemove(name) {
  const rows = /** @type {HTMLElement[]} */ (_setVisibleRows())
  const at = rows.findIndex((r) => r.dataset.feGame === name)
  feRemoveGame(name)
  feDrawGames()
  if (at >= 0 && _setFocusRow?.startsWith('followevents:game:')) _setFocusMove(_setVisibleRows(), at)
}

async function feReloadFollows() {
  const done = feLoadFollows(true) // marks the list "loading" before its first await
  feDrawAll()
  await done
  feDrawAll()
}

function feAction(el) {
  const act = el.dataset.feAction
  if (act === 'all' || act === 'none') return feAll(act === 'all')
  if (act === 'retry') return void feReloadFollows()
  if (act === 'game-add') return feGameAdd()
  if (act === 'game-remove') return feGameRemove(el.dataset.feGame || '')
  if (act === 'game-clear') {
    feClearGames()
    return feDrawGames()
  }
  if (act === 'reload') {
    feData.failedAt = 0
    feRepaint()
  }
  if (act === 'dev-show') {
    hsFollowDeviceShow(el.dataset.feKey || '')
    feRepaint()
  }
}

/** a key pressed on a focused settings row: enter opens the checklist, delete removes a listed game */
function feRowKey(row, key) {
  if (row?.dataset?.setRow === FE_LIST_ROW && (key === 'Enter' || key === ' ')) {
    row.focus()
    return true
  }
  const game = row?.dataset?.feGame
  if (game && key === 'Delete') {
    feGameRemove(game)
    return true
  }
  return false
}

// ── keys ───────────────────────────────────────────────────────────────────

function feListKey(e) {
  const k = e.key
  let took = true
  if (k === 'j' || k === 'ArrowDown') feMove(feUi.cursor + 1)
  else if (k === 'k' || k === 'ArrowUp') feMove(feUi.cursor - 1)
  else if (k === 'g' || k === 'Home') feMove(0)
  else if (k === 'G' || k === 'End') feMove(feShown.length - 1)
  else if (k === 'PageDown') feMove(feUi.cursor + FE_PAGE)
  else if (k === 'PageUp') feMove(feUi.cursor - FE_PAGE)
  else if (k === ' ' || k === 'Enter' || k === 'x') feToggleAt(feUi.cursor)
  else if (k === '/') feInPanel('[data-fe-field="search"]')?.focus()
  else if (k === 'Escape') e.target.blur()
  else took = false
  // a key the list used is the list's alone: the settings' own j/k and / must not also take it
  if (took) {
    e.preventDefault()
    e.stopPropagation()
  }
}

function feSearchKey(e) {
  const input = e.target
  const list = feInPanel('.hs-mc-fe-list')
  if (e.key === 'Escape') {
    // inside the box it first clears the search, then hands the keyboard to the list
    e.preventDefault()
    e.stopPropagation()
    if (input.value) {
      input.value = ''
      feUi.query = ''
      feUi.cursor = 0
      feDrawAll()
    } else list?.focus()
  } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
    e.preventDefault()
    e.stopPropagation()
    list?.focus()
  }
}

function feGameKey(e) {
  if (e.key === 'Enter') {
    e.preventDefault()
    e.stopPropagation()
    feGameAdd()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    if (e.target.value) {
      e.target.value = ''
      feUi.game = ''
    } else e.target.blur()
  }
}

// ── wiring ─────────────────────────────────────────────────────────────────

// Called once per panel paint; replaces the listeners it left on the last one, then draws the list.
function feBind(msgsEl) {
  for (const [name, type] of FE_LISTENERS) if (msgsEl[name]) msgsEl.removeEventListener(type, msgsEl[name])
  msgsEl._hsFeClick = (e) => {
    const act = e.target.closest?.('[data-fe-action]')
    if (act) return feAction(act)
    const row = e.target.closest?.('.hs-mc-fe-row')
    if (!row) return
    row.closest('.hs-mc-fe-list')?.focus({ preventScroll: true })
    feToggleAt(Number(row.dataset.i))
  }
  msgsEl._hsFeInput = (e) => {
    const field = e.target?.dataset?.feField
    if (field === 'game') feUi.game = e.target.value
    else if (field === 'search') {
      feUi.query = e.target.value
      feUi.cursor = 0
      feUi.top = 0
      const list = feInPanel('.hs-mc-fe-list')
      if (list) list.scrollTop = 0
      feDrawAll()
    }
  }
  msgsEl._hsFeKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
    const field = e.target?.dataset?.feField
    if (field === 'search') feSearchKey(e)
    else if (field === 'game') feGameKey(e)
    else if (e.target?.classList?.contains('hs-mc-fe-list')) feListKey(e)
  }
  // the live category names are asked for once, the first time the game box is used
  msgsEl._hsFeFocus = (e) => {
    if (e.target?.dataset?.feField !== 'game') return
    const dl = document.getElementById('hs-mc-fe-cats')
    if (!dl || dl.childElementCount) return
    void feLoadCategories().then((names) => {
      for (const n of names) {
        const o = document.createElement('option')
        o.value = n
        dl.append(o)
      }
    })
  }
  for (const [name, type] of FE_LISTENERS) msgsEl.addEventListener(type, msgsEl[name])

  // the cursor goes back where it was when the panel was drawn over it
  const back = feUi.focus
  feUi.focus = ''
  const list = msgsEl.querySelector('.hs-mc-fe-list')
  if (!list) return
  let booked = false
  list.addEventListener('scroll', () => {
    feUi.top = list.scrollTop
    if (booked) return
    booked = true
    requestAnimationFrame(() => {
      booked = false
      feDrawRows()
    })
  })
  void feLoadFollows().then(feDrawAll)
  list.scrollTop = feUi.top
  feDrawAll()
  feDrawGames()
  const target = back === 'list' ? list : back ? msgsEl.querySelector(`[data-fe-field="${back}"]`) : null
  if (target instanceof HTMLElement) {
    target.focus({ preventScroll: true })
    if (target instanceof HTMLInputElement) target.setSelectionRange(target.value.length, target.value.length)
  }
}
