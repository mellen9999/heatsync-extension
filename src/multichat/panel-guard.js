// The outcome guard: the panel is up, the host's own chat is hidden behind it, and the panel is no
// use. Whatever the cause (a host page change that fed us a wrong size, a style that lost to the
// host's), nobody has chat. 12-17: kick's page changed, the panel was 340x0 under the bottom edge
// and kick's own chat hidden, for 11 hours, with nothing noticing.
//
// It does not know which measurement was wrong, it only looks at the result. A panel the dock says
// should be large (see panelUnusable) that stays unusable for 3s: forget every size read from the
// host so the stylesheet's own fallbacks apply, look again after 2s, and if it is still no use give
// the host's own chat back and say so once. Once per cause per page load: a guard that flips chat
// back and forth is worse than the thing it guards. Every bad spell goes the same way, the first or
// the tenth. A panel that heals after the sizes were forgotten reads them again (once: if they break
// it a second time they stay forgotten, or it would flap for as long as the page lives).

const PANEL_FLOOR = 150 // a side narrower than this, of a panel meant to be large, is no use
const PANEL_BAD_MS = 3000 // unusable this long before anything is done
const PANEL_RECHECK_MS = 2000 // after the host sizes are forgotten, look again this much later
const PANEL_FINE_MS = 3000 // judged fine this long, after the sizes were forgotten, before they are read again
const PANEL_REMEASURES = 1 // heals that turn the host size readers back on
const HOST_MEASURED_VARS = [
  '--hs-kick-topnav-h',
  '--hs-kick-sidebar-w',
  '--hs-twitch-sidenav-w',
  '--hs-twitch-topnav-h',
]
// set once the guard has forgotten the host sizes: the readers that push them stop pushing
let _hostMeasuredOff = false
// set once the guard gave the host's own chat back: nothing hides it again until the page loads again
let _panelGaveBack = false

/**
 * Why a panel box is no use, '' when it is fine. `r` is its box, `win` the window, `dock` where it is
 * docked (pos) and the width / height the person set for it (w, h). A side that is meant to be large
 * (the window's, or the chosen size when that is itself under the floor: a panel dragged small on
 * purpose is not broken) must show at least the floor of it, inside the window.
 */
function panelUnusable(r, win, dock) {
  const left = Math.max(0, r.left)
  const top = Math.max(0, r.top)
  const w = Math.min(win.w, r.left + r.width) - left
  const h = Math.min(win.h, r.top + r.height) - top
  if (w <= 0 || h <= 0) return 'off'
  const side = dock.pos === 'left' || dock.pos === 'right'
  const needW = Math.min(PANEL_FLOOR, (side ? dock.w : win.w) / 2)
  const needH = Math.min(PANEL_FLOOR, (side ? win.h : dock.h) / 2)
  if (w < needW || h < needH) return 'tiny'
  // a bottom dock starts low by design; every other dock starts in the top half
  if (dock.pos !== 'bottom' && r.top >= win.h / 2) return 'low'
  return ''
}

/**
 * One look, as a pure step: what to do now. `reason` is panelUnusable's answer ('' = judged fine), or null when
 * the panel is not expected to be large right now (hidden on purpose, fullscreen, popout, a tiny window,
 * the host's chat showing: nothing was judged). `st` is {since, fineSince, cleared, caused, healed} and is changed in place.
 * Returns 'clear' (forget the host sizes), 'restore' (the panel is fine after a clear: read them again),
 * 'giveback' (show the host's chat) or ''.
 */
function panelGuardStep(st, reason, now) {
  if (reason === null) {
    st.since = 0
    st.fineSince = 0
    return ''
  }
  if (reason === '') {
    st.since = 0
    if (!st.cleared) return ''
    if (!st.fineSince) st.fineSince = now
    if (now - st.fineSince < PANEL_FINE_MS) return ''
    st.cleared = 0
    st.fineSince = 0
    return st.healed++ < PANEL_REMEASURES ? 'restore' : ''
  }
  st.fineSince = 0
  if (!st.since) st.since = now
  if (now - st.since < PANEL_BAD_MS) return ''
  if (st.caused[reason]) return ''
  if (!st.cleared) {
    st.cleared = now
    return 'clear'
  }
  if (now - st.cleared < PANEL_RECHECK_MS) return ''
  st.caused[reason] = true
  return 'giveback'
}

/** True when the panel, or anything above it, is not rendered at all (display: none). */
function panelHiddenAbove(c) {
  try {
    if (typeof c.checkVisibility === 'function') return !c.checkVisibility()
  } catch (_) {}
  for (let e = c; e && e !== document.documentElement; e = e.parentElement) {
    if (getComputedStyle(e).display === 'none') return true
  }
  return false
}

/** The panel's box and dock as the guard reads them, or null when the panel is not meant to be large now. */
function panelGuardLook() {
  const c = document.getElementById('hs-mc-container')
  const body = document.body
  if (!c || !c.isConnected || document.hidden || !body) return null
  if (_panelGaveBack || body.classList.contains('hs-popout')) return null
  if (body.classList.contains('hs-chat-hidden') || chatPosition === 'hidden') return null
  if (body.classList.contains('hs-fs') || document.fullscreenElement) return null
  const win = { w: window.innerWidth, h: window.innerHeight }
  // a window smaller than two floors can not hold a panel that size, whatever we do
  if (win.w < PANEL_FLOOR * 2 || win.h < PANEL_FLOOR * 2) return null
  // hidden by a rule of ours or the host's, or by something above it (twitch folds its column away in
  // theatre and on narrow windows): a panel that is not drawn on purpose has no box to judge
  if (panelHiddenAbove(c)) return null
  // only when the host's chat is hidden behind the panel: with it showing, nobody lacks a chat
  if (!hostChatHidden()) return null
  const b = c.getBoundingClientRect()
  return {
    r: { left: b.left, top: b.top, width: b.width, height: b.height },
    win,
    dock: { pos: chatPosition, w: chatWidth, h: chatHeight },
  }
}

/** True while our takeover hides the host's own chat. */
function hostChatHidden() {
  const cl = document.body.classList
  if (isKick) return cl.contains('hs-kick-native-hidden')
  if (hostPlatform === 'yt')
    return !cl.contains('hs-offline') && !cl.contains('hs-yt-owns-chat') && !cl.contains('hs-yt-peek')
  return !!document.querySelector('.hs-native-hidden')
}

const _panelGuard = { since: 0, fineSince: 0, cleared: 0, caused: {}, healed: 0 }
function panelGuardTick(now = Date.now()) {
  let reason = null
  let seen = null
  try {
    seen = panelGuardLook()
    if (seen) reason = panelUnusable(seen.r, seen.win, seen.dock)
  } catch (_) {
    return
  }
  const act = panelGuardStep(_panelGuard, reason, now)
  if (act === 'clear') {
    _hostMeasuredOff = true
    for (const v of HOST_MEASURED_VARS) document.documentElement.style.removeProperty(v)
  } else if (act === 'restore') {
    _hostMeasuredOff = false
    if (isKick) repushKickHostSizes()
    else if (hostPlatform === 'twitch') repushTwitchHostSizes()
  } else if (act === 'giveback') {
    _panelGaveBack = true
    if (hostPlatform === 'yt') document.body.classList.add('hs-panel-gave-back')
    else setNativeChatHidden(false)
    const { r, win, dock } = seen
    hsReportOnce(
      `panel-guard:${reason}`,
      `[heatsync] panel unusable (${reason}) after the host sizes were forgotten: box=[${[r.left, r.top, r.width, r.height].map(Math.round)}] window=${win.w}x${win.h} dock=${dock.pos} ${dock.w}x${dock.h}; the host's own chat is shown again`,
      `panel-guard:${hostPlatform}`,
    )
    hsDiag('panel_gave_back', { reason, box: [r.left, r.top, r.width, r.height].map(Math.round), dock: dock.pos })
  }
}

let _panelGuardTimer = 0
function startPanelGuard() {
  if (_panelGuardTimer) return
  _panelGuardTimer = cleanup.setPageInterval(panelGuardTick, 1000)
}
