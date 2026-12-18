// Mention jump — a line in the mentions tab is a pointer to where it was said.
//
// Click it (a plain click: not on a name, link or emote), press Enter on it in row mode, or pick
// "go to line" in its menu: the tab it was said in opens, the pane scrolls to that line, and the
// line is marked for a moment. The mark is the row cursor's own look (reverse video, one css
// rule, no motion). The site (mention-jump.js _jumpToMention) and the desktop (jump_to_mention)
// walk the same way, and say the same two things when they cannot: the room is not an open tab,
// or the line has scrolled out of its tab. Never a silent jump to the wrong place.
//
// The jump is the reader's own move, so follow pauses (the "▼ resume" pill is the way back to the
// tail) and the pane does not snap to the bottom behind it.

const MJ_MARK = 'hs-mc-jumped'
const MJ_MARK_MS = 900
// a tap on any of these is theirs, not a jump: names, links, emotes, pictures, buttons
const MJ_OWN_CLICK =
  'a, button, input, textarea, select, img, video, [role="button"], [contenteditable], .hs-mc-user, .hs-mc-emote-wrapper, .hs-mc-emoji, .hs-mc-media-wrap, .hs-spoiler'

let _mjMark = null // { row, timer }: the line marked right now

/** The chat line a mentions row stands for, or null: another tab, a notice, a row with no message. */
function mentionLineOf(row) {
  if (currentTab !== 'mentions' || !row?.classList?.contains('hs-mc-msg')) return null
  const m = row._hsMsg
  return m && !m.type ? m : null
}

/** Does this tab hold the message (drawn or not)? */
function _mjTabHolds(id, m) {
  const key = msgKeyOf(m)
  return mergedTabSources(id, Number.POSITIVE_INFINITY, false).some((src) => src.some((x) => msgKeyOf(x) === key))
}

/**
 * The tab a mention was said in: the saved tab of its room, else the tab a youtube line joined,
 * else the temp live tab when that holds it. '' when none of your tabs shows that room.
 */
function mentionSourceTab(m) {
  const lk = getChannelLookup()
  const room = m.channel || ''
  const kick = lk.kick.get(room)
  const home = m.platform === 'kick' ? kick : lk.twitch.get(room) || (m.platform === 'youtube' ? kick : null)
  if (home?.id) return home.id
  if (m.platform === 'youtube') {
    const key = msgKeyOf(m)
    for (const [id, buf] of channelYtMessages) {
      if (!buf.some((x) => msgKeyOf(x) === key)) continue
      return id !== '__live_yt_auto__' ? id : liveTabShown() ? 'live' : ''
    }
  }
  return liveTabShown() && _mjTabHolds('live', m) ? 'live' : ''
}

function _mjRowFor(msgsEl, key) {
  for (const el of msgsEl.children) if (el.dataset?.msgKey === key) return el
  return null
}

function _mjMarkRow(row) {
  if (_mjMark) {
    cleanup.clearTimeout(_mjMark.timer)
    _mjMark.row.classList.remove(MJ_MARK)
  }
  row.classList.add(MJ_MARK)
  _mjMark = {
    row,
    timer: cleanup.setTimeout(() => {
      row.classList.remove(MJ_MARK)
      _mjMark = null
    }, MJ_MARK_MS),
  }
}

/**
 * Open the tab a mentions row was said in and show the line. Never rejects: a click or a key
 * does not wait on it.
 * @param {HTMLElement} row the .hs-mc-msg in the mentions pane
 * @returns {Promise<boolean>} true when the line was found and marked
 */
async function mentionJump(row) {
  try {
    return await _mentionJumpTo(row)
  } catch (err) {
    log('mention jump failed:', err?.message)
    return false
  }
}

async function _mentionJumpTo(row) {
  const m = mentionLineOf(row)
  if (!m) return false
  const tab = mentionSourceTab(m)
  if (!tab) {
    showToast(t('mc_mention_not_open', [m.channel || m.platform || '?']), 'info')
    return false
  }
  if (rowModeActive()) exitRowMode() // before the tab changes: the cursor's row is about to go
  switchTab(tab)
  // the switch pins the tail a frame later (a cached tab restoring): ours goes after it
  await new Promise((r) => rafOrTimeout(r))
  if (currentTab !== tab) return false // the reader went somewhere else meanwhile
  const msgsEl = document.getElementById('hs-mc-messages')
  if (!msgsEl) return false
  const key = msgKeyOf(m)
  // a tab paints its newest rows first and the rest in steps: take the whole list now
  flushHeldOlder()
  finishFirstPaint()
  let target = _mjRowFor(msgsEl, key)
  if (!target && _mjTabHolds(tab, m)) {
    // older than the rows drawn: draw further back, the way scrolling to the top does
    pauseFollow()
    _olderMissAt = 0
    for (let n = msgsEl.children.length; !target; ) {
      loadOlderScrollback()
      if (msgsEl.children.length === n) break
      n = msgsEl.children.length
      target = _mjRowFor(msgsEl, key)
    }
  }
  if (!target) {
    // held but never drawn (a rule hides it) or gone: back to the tail, and say so
    if (isScrolledUp) document.getElementById('hs-mc-new-msgs')?.click()
    showToast(t('mc_mention_gone'), 'info')
    return false
  }
  pauseFollow()
  isProgrammaticScroll = true
  target.scrollIntoView({ block: 'center', behavior: 'instant' })
  rafOrTimeout(() => {
    isProgrammaticScroll = false
  })
  _mjMarkRow(target)
  return true
}

/** The row menu's "go to line" for a mentions row, or null on any other row. */
function mentionJumpItem(row) {
  return mentionLineOf(row) ? { act: 'open', label: t('mc_mention_go'), fn: () => mentionJump(row) } : null
}

/** A plain click on a mentions line jumps. Once per overlay; unhooks with `signal`. */
function initMentionJump(signal) {
  document.addEventListener(
    'click',
    (e) => {
      if (currentTab !== 'mentions' || e.defaultPrevented || e.button !== 0) return
      if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return
      const el = e.target
      if (!el?.closest || el.closest(MJ_OWN_CLICK)) return
      const row = el.closest('#hs-mc-messages > .hs-mc-msg')
      if (!row || String(window.getSelection?.() || '')) return // reading, not tapping
      mentionJump(row)
    },
    { signal },
  )
}
