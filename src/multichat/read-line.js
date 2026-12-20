// Read line — where you stopped reading.
//
// Leave a chat tab (switch away, or the page goes to the background) while it sits at its newest
// row, and the line under that row turns red. What arrives while you are away lands below it, so
// coming back shows where you stopped. Left scrolled up, the old line stays; the next leave at the
// bottom moves it. `alt l` (or <Space> l in vi mode) scrolls to it. The site (read-line.js), the
// desktop app (read_line, `r`) and the terminal (`r`) do the same, on by default, same switch.
//
// Kept in memory per tab, never stored: a reload starts with none. The line is an inset 1px shadow
// on the row's own bottom edge, so drawing it costs no height and nothing under the reader moves.
// Red is the palette's, square, no motion.

const RL_CLS = 'hs-mc-read-line'

const _readAt = new Map() // tab id → msgKey of the last row read

const readLineOn = () => getSetting('hs_read_line') !== false

/** A tab that holds chat rows: the page's live tab or a saved channel's. */
function readLineTab(id) {
  return id === 'live' || !!getChannelById(id)
}

function _rlRowFor(msgsEl, key) {
  // the newest rows are where it usually is
  for (let el = msgsEl.lastElementChild; el; el = el.previousElementSibling) if (el.dataset?.msgKey === key) return el
  return null
}

/** The pane is leaving the open tab: sitting at its newest row, that row becomes the last one read. */
function markReadLine() {
  if (!readLineOn() || !readLineTab(currentTab)) return
  if (isScrolledUp || editingChannel || activeProfileCard) return
  const msgsEl = document.getElementById('hs-mc-messages')
  if (!msgsEl) return
  let last = /** @type {HTMLElement | null} */ (msgsEl.lastElementChild)
  while (last && !(last.classList.contains('hs-mc-msg') && last.dataset?.msgKey))
    last = /** @type {HTMLElement | null} */ (last.previousElementSibling)
  if (!last) return
  _readAt.set(currentTab, last.dataset.msgKey)
  paintReadLine()
}

/** Put the line on the open tab's last-read row, if it is in the pane; take it off any other. */
function paintReadLine() {
  const msgsEl = document.getElementById('hs-mc-messages')
  if (!msgsEl) return
  const key = readLineOn() && readLineTab(currentTab) ? _readAt.get(currentTab) : undefined
  const marked = msgsEl.getElementsByClassName(RL_CLS)
  if (key && marked.length === 1 && /** @type {HTMLElement} */ (marked[0]).dataset.msgKey === key) return // already right
  for (const el of [...marked]) el.classList.remove(RL_CLS)
  if (key) _rlRowFor(msgsEl, key)?.classList.add(RL_CLS)
}

/** A row rebuilt in its own slot (a repaint after a setting changed) keeps the line. */
function carryReadLine(oldRow, newRow) {
  if (oldRow?.classList?.contains(RL_CLS)) newRow.classList.add(RL_CLS)
}

/** The switch was turned off: every line goes, and no new one is drawn. */
function readLineSettingChanged() {
  if (!readLineOn()) _readAt.clear()
  paintReadLine()
}

function _rlTabHolds(id, key) {
  return mergedTabSources(id, Number.POSITIVE_INFINITY, false).some((src) => src.some((x) => msgKeyOf(x) === key))
}

/**
 * Scroll to the read line, a quarter down the view: a little of what you read above it, and what
 * came in since below. Says so when there is none, nothing came in since, or its row has scrolled
 * out of the tab. Never a silent jump to the wrong place.
 * @returns {boolean} false when this is not a chat tab (the key is not ours)
 */
function jumpToReadLine() {
  if (!readLineOn() || !readLineTab(currentTab)) return false
  const msgsEl = document.getElementById('hs-mc-messages')
  const key = _readAt.get(currentTab)
  if (!msgsEl || editingChannel || activeProfileCard) return false
  if (!key) {
    showToast(t('mc_readline_none'), 'info')
    return true
  }
  // a tab paints its newest rows first and the rest in steps: take the whole list now
  flushHeldOlder()
  finishFirstPaint()
  let row = _rlRowFor(msgsEl, key)
  if (!row && _rlTabHolds(currentTab, key)) {
    // older than the rows drawn: draw further back, the way scrolling to the top does
    pauseFollow()
    _olderMissAt = 0
    for (let n = msgsEl.children.length; !row; ) {
      loadOlderScrollback()
      if (msgsEl.children.length === n) break
      n = msgsEl.children.length
      row = _rlRowFor(msgsEl, key)
    }
  }
  if (!row) {
    // held but never drawn (a rule hides it) or gone from the tab
    if (isScrolledUp) document.getElementById('hs-mc-new-msgs')?.click()
    _readAt.delete(currentTab)
    showToast(t('mc_readline_gone'), 'info')
    return true
  }
  paintReadLine()
  if (!row.nextElementSibling) {
    showToast(t('mc_readline_caught_up'), 'info')
    return true
  }
  pauseFollow() // the jump is the reader's own move: "▼ resume" is the way back to the tail
  isProgrammaticScroll = true
  const at = row.getBoundingClientRect().bottom - msgsEl.getBoundingClientRect().top
  msgsEl.scrollTop += at - msgsEl.clientHeight / 4
  rafOrTimeout(() => {
    isProgrammaticScroll = false
  })
  return true
}

/** Wire the line into the page. Once per overlay; everything unhooks with `signal`. */
function initReadLine(signal) {
  registerOverlayKey('l', () => jumpToReadLine())
  // the page going to the background is a leave; coming back, the pane has caught up first
  document.addEventListener('visibilitychange', () => (document.hidden ? markReadLine() : paintReadLine()), { signal })
}
