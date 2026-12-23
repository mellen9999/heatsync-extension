// pane-panel.js — a popup that is the whole message pane. Shared by the user
// card (profile-card.js) and the confirm dialog (hsConfirm, below).
//
// The panel fills #hs-mc-messages (below the tabs + 2nd row); the 2nd row
// (#hs-mc-subrow) carries the surface's actions and ONE thick × as its last
// cell. Esc, ×, or a tab switch closes it and the row goes back to what it was.

// Draw `items` ([{label,href,external?,live?}]) into the 2nd row, led by a ×
// when `onClose` is given. The card passes none: while it is open the active tab
// reads ← back (takeover.js), which is its way out — a second close is noise.
function hsPaneMountRow(items, onClose) {
  const row = document.getElementById('hs-mc-subrow')
  if (!row) return
  // the × leads: it is the one cell that is always there, so it stays at the
  // top where it can be found, and the destinations hang under it
  row.replaceChildren(
    ...(onClose ? [hsXButton('hs-x-cell', t('mc_xg_close'), onClose)] : []),
    ...items.map((it) => {
      const a = document.createElement('a')
      a.className = 'hs-mc-dest'
      a.textContent = it.label + (it.live ? ' ●' : '')
      a.href = it.external ? it.href : `https://heatsync.org${it.href}`
      a.target = '_blank'
      a.rel = 'noopener'
      return a
    }),
  )
  row.hidden = false
}

let activePanePanel = null // { el, finish }

// A card or a pane panel over the list: the overlay says so with a class, and the filter input and
// the banner strips step aside on it. This was `#hs-mc-overlay:has(> #hs-mc-messages > …)`. A
// :has() on an ancestor of the list is re-checked for every row added, and what that costs is
// set by the host page's own css: on kick one rule of theirs turned each new row into a re-style
// of every row on screen (40 of 60 cpu-seconds on a slow cpu, 5 frames a second, 11-18). No
// ancestor of the list is the anchor of a :has() (tests/list-ancestors-carry-no-has.test.js).
function watchPaneTaken(msgsEl) {
  const overlay = msgsEl.parentElement
  if (!overlay) return
  const takes = (n) =>
    n.nodeType === 1 && (n.classList.contains('hs-card-panel') || n.classList.contains('hs-pane-panel'))
  const sync = () => {
    let on = false
    for (let c = msgsEl.firstElementChild; c && !on; c = c.nextElementSibling) on = takes(c)
    overlay.classList.toggle('hs-pane-taken', on)
  }
  const obs = cleanup.trackObserver(
    new MutationObserver((ms) => {
      for (const m of ms) {
        for (const n of m.addedNodes) if (takes(n)) return sync()
        for (const n of m.removedNodes) if (takes(n)) return sync()
      }
    }),
  )
  obs.observe(msgsEl, { childList: true })
  sync()
}

function hsPanePanelOpen() {
  return !!activePanePanel
}

// ── takeover bookkeeping (see takeover.js) ──
// Returns the closer for the topmost open takeover, or null. Computed from live
// state each call so a missed close path can't leave the tab stuck on ← back.
function hsTakeoverCloser() {
  // Panels first, the filled player last: a card opened over a playing video
  // is the newer, shallower surface, and ← back has to close IT. With the fill
  // checked first, a popout that held a video answered every ← back by
  // un-filling the player behind the card and left the card on screen
  // (reported 2026-10-23, popout, wollip's card).
  if (hsPanePanelOpen()) return () => activePanePanel?.finish(false, true)
  if (typeof activeProfileCard !== 'undefined' && activeProfileCard && !activeProfileCard.floating)
    return closeProfileCard
  if (typeof activeChatLogs !== 'undefined' && activeChatLogs) return closeChatLogsView
  if (typeof predViewOpen === 'function' && predViewOpen()) return closePredView
  if (typeof imgViewOpen === 'function' && imgViewOpen()) return closeImgView
  if (typeof _hsAudio !== 'undefined' && _hsAudio?.fill) return () => _hsSetFill(false)
  return null
}

/** Is something other than the tab's own content in the pane: a confirm panel, a card, the
 *  prediction view, a full-size picture, or the edit-channel form? A tab's renderer that runs
 *  late (a fetch answer, a refresh timer, a setting echoed back from storage) asks first:
 *  painting would wipe that surface and leave its state open with nothing on screen. */
function hsPaneTaken() {
  if (hsPanePanelOpen()) return true
  if (typeof activeProfileCard !== 'undefined' && activeProfileCard) return true
  if (typeof predViewOpen === 'function' && predViewOpen()) return true
  if (typeof imgViewOpen === 'function' && imgViewOpen()) return true
  return typeof editingChannel !== 'undefined' && !!editingChannel
}

function hsTakeoverSync() {
  document.documentElement.classList.toggle('hs-mc-fill-on', !!hsTakeoverCloser())
}

// A tab switch tears the panel down WITHOUT touching the row: the switch repaints
// the row for the new tab itself. The pending promise resolves as a cancel.
function hsPanePanelAbort() {
  if (activePanePanel) activePanePanel.finish(false, false)
}

// Mount `body` (node) + `buttons` (nodes, laid out at the bottom) as the pane
// panel. Resolves once with whatever `settle(v)` is given. `onKey` may claim a key.
// Returns null (nothing mounted) when the pane isn't there.
/** @param {{label: string, body: Node, buttons: Node[], onKey?: (e: KeyboardEvent, finish: (value: any, restoreRow?: boolean) => void) => void, onDone?: (value: any) => void, onEsc?: (e: KeyboardEvent) => boolean}} opts */
function hsPanePanelOpenWith({ label, body, buttons, onKey, onDone, onEsc }) {
  const msgsEl = document.getElementById('hs-mc-messages')
  if (!msgsEl) return null
  if (activePanePanel) activePanePanel.finish(false, true)
  const row = document.getElementById('hs-mc-subrow')
  const savedRow = row ? { nodes: [...row.childNodes], hidden: row.hidden } : null
  const el = document.createElement('div')
  el.className = 'hs-pane-panel'
  el.setAttribute('role', 'dialog')
  el.setAttribute('aria-modal', 'true')
  el.setAttribute('aria-label', label)
  const bodyEl = document.createElement('div')
  bodyEl.className = 'hs-pane-body'
  bodyEl.append(body)
  const actions = document.createElement('div')
  actions.className = 'hs-pane-actions'
  actions.append(...buttons)
  el.append(bodyEl, actions)

  let closed = false
  const finish = (value, restoreRow) => {
    if (closed) return
    closed = true
    document.removeEventListener('keydown', keyHandler, true)
    el.remove()
    if (activePanePanel?.el === el) activePanePanel = null
    hsTakeoverSync()
    if (restoreRow && row && savedRow) {
      row.replaceChildren(...savedRow.nodes)
      row.hidden = savedRow.hidden
      // chat rows that arrived while the panel covered the pane are in the buffer
      if (typeof activeProfileCard !== 'undefined' && activeProfileCard) renderProfileCardView()
      else if (typeof activeChatLogs !== 'undefined' && activeChatLogs) {
        // chat-logs paints itself on its own data; nothing was skipped for it
      } else if (typeof predViewOpen === 'function' && predViewOpen()) renderPredView()
      else if (typeof renderMessages === 'function') renderMessages(currentTab, { bypassScrollPause: true })
    }
    onDone?.(value)
  }
  const keyHandler = (e) => {
    // a repaint that wiped the pane took the panel with it: nothing to answer
    if (!el.isConnected) return finish(false, false)
    if (e.key === 'Escape') {
      // a panel with its own first Esc (ctrl+k search clears its words) says so; the next one closes
      if (onEsc?.(e)) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      e.preventDefault()
      e.stopPropagation()
      finish(false, true)
      return
    }
    onKey?.(e, finish)
  }
  document.addEventListener('keydown', keyHandler, true)
  hsPaneMountRow([], () => finish(false, true))
  msgsEl.appendChild(el)
  // The panel is the scroller's LAST child (rows stay, a repaint is held off) and
  // sticks to its top at full height — chat sits pinned to the bottom, so the
  // bottom is the one place a panel is on screen. Absolute inset: 0 put it
  // ~15000px above the viewport: /modtools "did nothing", the pane just flashed.
  msgsEl.scrollTop = msgsEl.scrollHeight
  activePanePanel = { el, finish }
  hsTakeoverSync()
  return el
}

// Confirm dialog — Promise<{ ok, reason }>. Esc / × / tab switch = cancel, Enter =
// confirm. `reasons` (optional) renders selectable chips; the chosen one comes back
// in `reason` (empty if none / cancelled). Reusable for any destructive action.
// The pane absent (overlay not mounted) resolves a cancel: a destructive action
// never runs on a dialog nobody could see.
function hsConfirm(message, confirmLabel = 'confirm', reasons = []) {
  return new Promise((resolve) => {
    let selectedReason = ''
    const body = document.createElement('div')
    const msg = document.createElement('div')
    msg.className = 'hs-mc-confirm-msg'
    msg.textContent = message
    body.append(msg)
    if (Array.isArray(reasons) && reasons.length) {
      const chips = document.createElement('div')
      chips.className = 'hs-mc-confirm-reasons'
      for (const rsn of reasons) {
        const chip = document.createElement('button')
        chip.type = 'button'
        chip.className = 'hs-mc-confirm-reason'
        chip.textContent = rsn
        chip.addEventListener('click', () => {
          const wasSel = chip.classList.contains('sel')
          for (const c of chips.querySelectorAll('.hs-mc-confirm-reason')) c.classList.remove('sel')
          selectedReason = wasSel ? '' : rsn
          if (!wasSel) chip.classList.add('sel')
        })
        chips.append(chip)
      }
      body.append(chips)
    }
    const cancelBtn = document.createElement('button')
    cancelBtn.type = 'button'
    cancelBtn.className = 'hs-mc-confirm-cancel'
    cancelBtn.textContent = t('mc_mr_cancel')
    const okBtn = document.createElement('button')
    okBtn.type = 'button'
    okBtn.className = 'hs-mc-confirm-ok'
    okBtn.textContent = confirmLabel
    let finishRef = null
    cancelBtn.addEventListener('click', () => finishRef?.(false, true))
    okBtn.addEventListener('click', () => finishRef?.(true, true))
    const el = hsPanePanelOpenWith({
      label: message,
      body,
      buttons: [cancelBtn, okBtn],
      onKey: (e, finish) => {
        if (e.key !== 'Enter') return
        e.preventDefault()
        e.stopPropagation()
        finish(true, true)
      },
      onDone: (v) => resolve({ ok: !!v, reason: v ? selectedReason : '' }),
    })
    if (!el) return resolve({ ok: false, reason: '' })
    finishRef = activePanePanel.finish
    okBtn.focus()
  })
}
