// Kick host UI/nav — extracted from main.js (bundled into kick bundle only)

/**
 * Detect Kick's left sidebar at the current viewport width. Kick drops the
 * sidebar from the DOM at narrow widths (~< ~1000px). The padding-left we
 * apply to <main> needs to subtract the sidebar's effective width so the
 * video starts where our fixed panel ends — without leaving a gap when the
 * sidebar is present, and without overlapping the video when it isn't.
 */
// #sidebar-wrapper is the sidebar itself (256px open, a rail when collapsed).
// The class probe is the older markup: on current kick it hits an empty 0px
// node, which read the sidebar as absent and pushed the player under the panel.
function getKickSidebarWidth() {
  const el = hsQuery('kick:sidebar', ['#sidebar-wrapper', '[class*="sidebar-collapsed-width"]'])
  if (!el) return 0
  return hostSize('kick:sidebar', 'side', el.offsetWidth, 0)
}

/**
 * The widest the panel may be on kick: the window less kick's sidebar, less what the page needs to stay a page.
 * It was only ever held to 300-800, whatever the window: at 900px the 340px panel covered 38% of the video, at 600px
 * more than half, and the page grew a sideways scrollbar. The video keeps 300px, or half of what is left in a window
 * too small for that (the same rule twitch has, getTwitchMaxChatWidth).
 */
function getKickMaxChatWidth() {
  const vw = window.innerWidth || document.documentElement.clientWidth || 1280
  const tabStrip = tabPosition === 'left' || tabPosition === 'right' ? 90 : 0
  const sidebar = getKickSidebarWidth()
  const floor = Math.min(300, Math.floor((vw - sidebar - tabStrip) / 2))
  return Math.max(MIN_CHAT_WIDTH, Math.min(MAX_CHAT_WIDTH, vw - sidebar - floor - tabStrip))
}

/** The sizes put back after the panel guard forgot them: the bar is measured again (what it read while they were
 * forgotten may be what broke the panel), then pushed. */
function repushKickHostSizes() {
  updateKickTopNavHeight()
  syncKickSidebarVar()
  document.documentElement.style.setProperty('--hs-kick-topnav-h', `${_kickTopNavH}px`)
}

/** `measured` is a width read earlier: a caller that just wrote a variable on the root reads before it writes */
function syncKickSidebarVar(measured) {
  if (_hostMeasuredOff) return
  document.documentElement.style.setProperty('--hs-kick-sidebar-w', `${measured ?? getKickSidebarWidth()}px`)
}

/**
 * Apply chat width to Kick's fixed #channel-chatroom panel
 */
function applyKickChatWidth() {
  const chatroom = kickChatroom()
  if (!chatroom) return
  chatWidth = Math.min(MAX_CHAT_WIDTH, Math.max(MIN_CHAT_WIDTH, chatWidth))
  // a window narrower than the saved width squeezes it (and gives it back when the window widens again)
  fitChatWidth(chatPosition === 'top' || chatPosition === 'bottom' ? MAX_CHAT_WIDTH : getKickMaxChatWidth())
  // every read before the writes: the sidebar read after a write of a variable on the root made the page restyle and
  // lay out in place to answer it (~60ms on a full chat), and the frame then did it all over again
  const sidebar = getKickSidebarWidth()
  document.documentElement.style.setProperty('--hs-kick-chat-width', `${chatWidth}px`)
  document.documentElement.style.setProperty('--chat-width', `${chatWidth}px`)
  syncKickSidebarVar(sidebar)
  // C button took chat off the right edge — chatroom is hidden via CSS,
  // skip restoring its width (would un-hide it visually as the shell still
  // claims layout when display is intercepted by the cascade).
  if (chatPosition && chatPosition !== 'right') return
  chatroom.style.setProperty('width', `${chatWidth}px`, 'important')
}

/**
 * Setup resize handle for Kick — left edge of fixed #channel-chatroom panel
 * Uses rAF batching, iframe overlay, and kills Kick's native transitions
 */
function setupKickResizeHandle() {
  const chatroom = kickChatroom()
  const mcContainer = document.getElementById('hs-mc-container')
  if (!chatroom || !mcContainer || document.getElementById('hs-kick-resize-handle')) return

  const handle = document.createElement('div')
  handle.id = 'hs-kick-resize-handle'
  handle.style.touchAction = 'none'
  mcContainer.insertBefore(handle, mcContainer.firstChild)

  let isResizing = false
  let startX = 0
  let startWidth = 0
  let rafId = 0
  let pendingWidth = 0
  let lastGhostWidth = 0
  let activePointerId = -1
  let overlay = null
  let ghost = null
  // the widest the drag may go, read once when it starts: getKickMaxChatWidth reads kick's sidebar width, and a read
  // on every move came right after the frame's ghost write, so each move laid the whole page out again (the lag)
  let dragMax = 0

  function applyResize() {
    rafId = 0
    if (pendingWidth === lastGhostWidth) return
    lastGhostWidth = pendingWidth
    chatWidth = pendingWidth
    if (ghost) ghost.style.width = `${pendingWidth}px`
  }

  handle.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0) return
      isResizing = true
      activePointerId = e.pointerId
      try {
        handle.setPointerCapture(e.pointerId)
      } catch (_) {}
      startX = e.clientX
      startWidth = chatWidth
      dragMax = getKickMaxChatWidth()
      const rect = (
        document.body.classList.contains('hs-kick-native-hidden') ? mcContainer : chatroom
      ).getBoundingClientRect()
      const w0 = Math.round(rect.width)
      pendingWidth = chatWidth
      lastGhostWidth = w0
      // the cursor and the no-select go on the overlay (a leaf), not on <body>: both inherit, so on <body> each of the
      // two writes (and their undoing) made the page restyle every element, ~50ms apiece on a full chat

      ghost = document.createElement('div')
      ghost.id = 'hs-resize-ghost'
      ghost.style.cssText = buildGhostCss(rect, w0)
      document.body.appendChild(ghost)

      overlay = document.createElement('div')
      overlay.id = 'hs-resize-overlay'
      overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;cursor:col-resize;user-select:none'
      document.body.appendChild(overlay)
      handle.classList.add('hs-resizing') // lit for the whole drag (the pointer leaves it)
      e.preventDefault()
    },
    { signal: mcSignal },
  )

  handle.addEventListener(
    'pointermove',
    (e) => {
      if (!isResizing || e.pointerId !== activePointerId) return
      const delta = startX - e.clientX
      pendingWidth = Math.min(dragMax, Math.max(MIN_CHAT_WIDTH, startWidth + delta))
      if (!rafId) rafId = requestAnimationFrame(applyResize)
    },
    { signal: mcSignal },
  )

  function endDrag(e) {
    if (!isResizing || (e && e.pointerId !== activePointerId)) return
    isResizing = false
    activePointerId = -1
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
    chatWidth = pendingWidth || chatWidth
    if (ghost) {
      ghost.remove()
      ghost = null
    }
    applyKickChatWidth()
    if (overlay) {
      overlay.remove()
      overlay = null
    }
    handle.classList.remove('hs-resizing')
    // Force Kick's video.js player + any preroll/midroll ad layer to
    // re-measure so the ad video stops overlapping chat.
    try {
      window.dispatchEvent(new Event('resize'))
    } catch (_) {}
    saveChatWidth()
  }
  handle.addEventListener('pointerup', endDrag, { signal: mcSignal })
  handle.addEventListener('pointercancel', endDrag, { signal: mcSignal })

  loadChatWidth().then(() => {
    applyKickChatWidth()
  })
  loadChatHeight()
}

// Kick: re-apply player sizing on window resize AND on player mount.
// applyPlatformPositionOverrides runs early in init — usually before Kick
// mounts #injected-channel-player — and never re-ran, so overrides never
// landed. Always re-apply once the player is present, plus on every resize.
let _kickViewportClampTimer = null
let _kickPlayerMountObs = null
function watchKickViewportClamp() {
  if (!isKick) return
  const onResize = () => {
    if (_kickViewportClampTimer) cleanup.clearTimeout(_kickViewportClampTimer)
    _kickViewportClampTimer = cleanup.setTimeout(() => {
      _kickViewportClampTimer = null
      try {
        applyKickChatWidth() // a narrower window (or zoom) squeezes the panel, a wider one gives it back
      } catch {}
      applyPlatformPositionOverrides()
      try {
        positionChatResizeHandle()
      } catch {}
      try {
        _updateMcLayout()
      } catch {}
    }, 80)
  }
  window.addEventListener('resize', onResize, { signal: mcSignal })

  watchKickPlayerMount()
}

// Wait for kick to mount the player, then size it. One look per 250ms at most and 30s at most: on a page with no
// player (browse, a category, a popout) the page keeps changing and this used to look at every change for good.
// A soft nav onto a channel arms it again (softKickNav).
function watchKickPlayerMount() {
  if (!isKick || _kickPlayerMountObs) return
  if (hsQuery('kick:injected-channel-player', '#injected-channel-player', undefined, kickPlayerSane)) {
    // Player already mounted — apply now (early init call missed it).
    applyPlatformPositionOverrides()
    return
  }
  let wait = null
  const stop = () => {
    if (wait) cleanup.clearTimeout(wait)
    wait = null
    if (!_kickPlayerMountObs) return
    cleanup.untrackObserver(_kickPlayerMountObs)
    _kickPlayerMountObs = null
  }
  _kickPlayerMountObs = new MutationObserver(() => {
    if (wait) return
    wait = cleanup.setTimeout(() => {
      wait = null
      if (!hsQuery('kick:injected-channel-player', '#injected-channel-player', undefined, kickPlayerSane)) return
      stop()
      applyPlatformPositionOverrides()
    }, 250)
  })
  _kickPlayerMountObs.observe(document.body, { childList: true, subtree: true })
  cleanup.trackObserver(_kickPlayerMountObs)
  cleanup.setTimeout(stop, 30000, 'kick-player-watch')
}

let _kickTopNavObs = null
let _kickTopNavH = 60 // matches --hs-kick-topnav-h CSS fallback

// Kick's top nav is position:fixed, ~60px tall (matches the CSS fallback).
// The player is sized from <main>'s width, but main keeps settling after that
// first measure (kick's chatroom lands at its own width, then ours replaces
// it), and nothing re-sized the player — it stayed 68px past main and the
// stream's right edge was cut. Re-run on main's width changes. Safe from
// loops: we size the player inside main, never main itself.
let _kickMainObs = null
let _kickMainEl = null
let _kickMainW = 0
function watchKickMainWidth(main) {
  if (!main || main === _kickMainEl || typeof ResizeObserver === 'undefined') return
  if (_kickMainObs) cleanup.untrackObserver(_kickMainObs)
  _kickMainEl = main
  _kickMainW = Math.round(main.getBoundingClientRect().width)
  _kickMainObs = new ResizeObserver(() => {
    const w = Math.round(main.getBoundingClientRect().width)
    if (w === _kickMainW) return
    _kickMainW = w
    try {
      applyPlatformPositionOverrides()
    } catch (_) {}
  })
  _kickMainObs.observe(main)
  cleanup.trackObserver(_kickMainObs)
}

// Mirrors the twitch pattern: measure once, track via ResizeObserver, push
// --hs-kick-topnav-h so CSS rules that offset the panel don't need to
// hard-code the height. The bar is found by hostTopBar's rule (drawn, at the
// top, ending in the top half of the window), never by the first match: kick's
// page-wide wrapper carries "navbar" in its class list ahead of the bar,
// and read as the bar it put the panel's top at the bottom of the
// window, 0px tall. No bar drawn: the 60px the stylesheet falls back to.
const KICK_TOP_BAR = 'nav, [class*="navbar"]'
function updateKickTopNavHeight() {
  if (!isKick) return
  const h = hostTopBarBottom(KICK_TOP_BAR, 'kick:top-bar') || 60
  if (h === _kickTopNavH) return
  _kickTopNavH = h
  if (_hostMeasuredOff) return
  document.documentElement.style.setProperty('--hs-kick-topnav-h', `${h}px`)
}

// The bar being watched. Kick's page replaces it (a soft nav, a re-render), and a bar that is not drawn yet
// at load is drawn a moment after: an observer left on a node that is gone follows nothing, and the panel
// kept the height of the bar it started with.
let _kickTopNavEl = null
function setupKickTopNavObserver() {
  if (!isKick) return
  if (!_hostMeasuredOff) document.documentElement.style.setProperty('--hs-kick-topnav-h', `${_kickTopNavH}px`)
  if (_kickTopNavObs) {
    try {
      _kickTopNavObs.disconnect()
    } catch (_) {}
    _kickTopNavObs = null
  }
  const nav = hostTopBar(KICK_TOP_BAR, 'kick:top-bar')
  _kickTopNavEl = nav
  if (nav && typeof ResizeObserver !== 'undefined') {
    // a node taken out of the page reports a size change on its way out: that is the moment to look for its successor
    _kickTopNavObs = new ResizeObserver(() => (nav.isConnected ? updateKickTopNavHeight() : rearmKickTopNav()))
    _kickTopNavObs.observe(nav)
    cleanup.trackObserver(_kickTopNavObs)
  }
  updateKickTopNavHeight()
  if (!nav) armKickBarWatch()
}

/** Watch the bar again when the one watched left the page, or a different one is the bar now. */
function rearmKickTopNav() {
  if (!isKick) return
  const now = hostTopBar(KICK_TOP_BAR, 'kick:top-bar')
  if (_kickTopNavEl?.isConnected && (!now || now === _kickTopNavEl)) return
  setupKickTopNavObserver()
}

// No bar drawn yet (kick draws it after the page is up): look again as the page is built, for 15s at most,
// at most 4 times a second. A page that really has no bar (a popout) never gets one: it gives up.
let _kickBarWatch = null
function armKickBarWatch() {
  if (_kickBarWatch) return
  let wait = null
  const stop = () => {
    if (wait) cleanup.clearTimeout(wait)
    wait = null
    if (!_kickBarWatch) return
    cleanup.untrackObserver(_kickBarWatch)
    _kickBarWatch = null
  }
  _kickBarWatch = new MutationObserver(() => {
    if (wait) return
    wait = cleanup.setTimeout(() => {
      wait = null
      if (!hostTopBar(KICK_TOP_BAR, 'kick:top-bar')) return
      stop()
      setupKickTopNavObserver()
    }, 250)
  })
  _kickBarWatch.observe(document.getElementById('__next') || document.body, { childList: true, subtree: true })
  cleanup.trackObserver(_kickBarWatch)
  cleanup.setTimeout(stop, 15000, 'kick-bar-watch')
}

// Mirror of updateTwitchNoChannelClass for Kick. #channel-chatroom is
// present only on /<channel> pages; absent on /browse, /categories,
// /following, /search, /settings, etc. CSS keyed off this hides the panel
// (kept mounted, state and buffers intact) and leaves kick's page its whole
// window, like a hard load there, where no panel is mounted at all.
function updateKickNoChannelClass() {
  if (!isKick) return
  try {
    injectStyles()
  } catch (_) {} // kick SPA navs — same sweep guard

  const onChannel = !!kickChatroom()
  const popout = document.body.classList.contains('hs-popout')
  const noChannel = !onChannel && !popout
  const prev = document.body.classList.contains('hs-kick-no-channel')
  document.body.classList.toggle('hs-kick-no-channel', noChannel)
  // Initial load checks once, from loadChatPosition. On a slow load that runs
  // before kick mounts #channel-chatroom, so a channel page read as "no
  // channel" and stayed that way — kick's own chat showed beside ours and the
  // player shrank into the leftover strip. SPA navs re-check (softKickNav);
  // the first load had nothing. Watch for the chatroom, bounded, and re-run.
  if (noChannel) armKickChatroomWatch()
  if (prev !== noChannel) {
    try {
      applyChatPosition()
    } catch (_) {}
  }
}

let _kickChatroomWatch = null
function armKickChatroomWatch() {
  if (_kickChatroomWatch) return
  const stop = () => {
    if (!_kickChatroomWatch) return
    cleanup.untrackObserver(_kickChatroomWatch)
    _kickChatroomWatch = null
  }
  _kickChatroomWatch = new MutationObserver(() => {
    if (!kickChatroom()) return
    stop()
    updateKickNoChannelClass()
  })
  _kickChatroomWatch.observe(document.getElementById('__next') || document.body, { childList: true, subtree: true })
  cleanup.trackObserver(_kickChatroomWatch)
  // a real no-channel page (browse, categories) never mounts one — give up
  cleanup.setTimeout(stop, 15000, 'kick-chatroom-watch')
}

// Kick keeps the pages it navigated away from in the DOM, hidden with an inline
// display:none !important on the copy's root (react's Activity, next's instant
// back), and draws the new page in a fresh copy with its own #channel-chatroom.
// getElementById can hand back a hidden copy's: the panel sat there at 0x0 with no
// chat, and /browse read as a channel page. Every chatroom
// lookup goes through kickChatroom(). Inline only: our own modes hide by class, so a
// chat the user hid never reads as a kept copy.
function kickPageHidden(el) {
  for (let e = el; e && e !== document.body; e = e.parentElement)
    if (e.style?.getPropertyValue('display') === 'none') return true
  return false
}
// A docked panel (bottom, top, left) is fixed at z 9999, but on a channel page it lives beside the chatroom, and
// since 12-17 kick draws that column as its own layer (z 301) under its sidebar (z 401): the sidebar covered the
// panel's left end and no click reached its tabs. Docked, the layers between the panel and <body> stand down
// (z-index auto, inline, so a kick class can not win back); back on the right, or moved, each gets its own back.
// (each lifted layer carries what it had in data-hs-lifted: no state here, which chat-position.js would reach
// from the first layout, before a `let` of this file exists)
function liftKickPanelLayer(c, on) {
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-hs-lifted]'))) {
    const z = el.dataset.hsLifted
    if (z) el.style.setProperty('z-index', z)
    else el.style.removeProperty('z-index')
    delete el.dataset.hsLifted
  }
  if (!on || !c) return
  for (let e = c.parentElement; e && e !== document.body; e = e.parentElement) {
    if (getComputedStyle(e).zIndex === 'auto') continue
    e.dataset.hsLifted = e.style.getPropertyValue('z-index')
    e.style.setProperty('z-index', 'auto', 'important')
  }
}
// Theatre is read from the page on screen. Kick keeps the pages it left in the page, hidden, and a copy left in
// theatre could keep its flag: the first [data-theatre="true"] anywhere would then hold the new page in theatre.
// (On the live page a soft nav drew a single, fresh wrapper, so a flagged hidden copy was not seen there; the
// guard is the same one the chatroom and the player reads use.)
function kickTheatreOn() {
  for (const e of document.querySelectorAll('[data-theatre="true"]')) if (!kickPageHidden(e)) return true
  return false
}
function kickChatroom() {
  let found = null
  for (const r of document.querySelectorAll('#channel-chatroom'))
    if (!kickPageHidden(r.parentElement)) {
      found = r
      break
    }
  return hsCheck('kick:chatroom', found, kickChatroomSane, '#channel-chatroom')
}
// What the named kick reads must be, when they are drawn (hsCheck says so once when they are not).
// The chat column is a column: at a desktop width, a node most of the window wide is a page wrapper that took
// its name (kick's narrow layout may well give the chat the whole width).
function kickChatroomSane(_el, r) {
  return (
    !r.width ||
    (r.width >= 150 && (innerWidth < 1000 || r.width <= innerWidth * 0.6) && r.height >= 100 && r.height <= innerHeight)
  )
}
/**
 * The node around the player that is sized with it (kick's div.bg-black), or null when the parent is not that. The
 * parent was trusted blind and got the player's 16:9 size with !important whatever it was: if kick puts a layout node
 * between, or the player's parent becomes the page column, that node was squeezed to a picture. It is the wrapper
 * when it holds the player and nothing of the page: not <body>, not <main>, none of the chatroom, <main> or our panel
 * inside it, and (when both are drawn) not much bigger than the player. Otherwise the player is sized alone, and
 * that is said once.
 */
function kickPlayerWrap(injected) {
  const p = injected?.parentElement
  if (!p) return null
  let why = ''
  if (p === document.body || p === document.documentElement || p.matches('main')) why = 'is the page'
  else if (p.querySelector('main, #channel-chatroom, #hs-mc-container')) why = 'holds the page'
  else {
    const a = injected.getBoundingClientRect()
    const b = p.getBoundingClientRect()
    if (a.width && b.width && (b.width > a.width * 1.5 + 8 || b.height > a.height * 1.5 + 8))
      why = 'is much bigger than the player'
  }
  if (!why) return p
  hsReportOnce(
    'kick-player-wrap',
    `[heatsync] the player's parent ${why} (${p.tagName.toLowerCase()}${p.id ? `#${p.id}` : ''}): sizing the player alone`,
    'kick-player-wrap',
  )
  return null
}
// The player is a picture, at least thumbnail size and inside the window; the 200px floor is ours.
function kickPlayerSane(_el, r) {
  return !r.width || (r.width >= 160 && r.height >= 90 && r.width <= innerWidth && r.height <= innerHeight)
}
/** kickChatroom, else any shown node whose id names a chatroom (older kick markup). */
function kickChatroomLoose() {
  return kickChatroom() || [...document.querySelectorAll('[id*="chatroom"]')].find((e) => !kickPageHidden(e)) || null
}
/** The panel's host went hidden: move it beside the chatroom on screen. True when moved. */
function rehomeKickPanel() {
  const c = document.getElementById('hs-mc-container')
  if (!c?.parentElement || !kickPageHidden(c.parentElement)) return false
  // no chatroom on screen (left for /browse): the body, where a no-channel page keeps it
  const room = kickChatroom()
  if (room) room.after(c)
  else document.body.appendChild(c)
  try {
    updateKickNoChannelClass()
  } catch (_) {}
  return true
}
// The hide lands after the nav's reparent ran, in the commit that shows the new
// page: the panel's box going to 0 is the moment to look.
let _kickHostWatch = null
function armKickHostWatch(c) {
  if (!c || typeof ResizeObserver === 'undefined' || _kickHostWatch?.el === c) return
  if (_kickHostWatch) cleanup.untrackObserver(_kickHostWatch.ro)
  const ro = new ResizeObserver((entries) => {
    const r = entries[entries.length - 1]?.contentRect
    if (r && !r.width && !r.height) rehomeKickPanel()
  })
  ro.observe(c)
  _kickHostWatch = { el: c, ro }
  cleanup.trackObserver(ro)
}

// Kick mirror of softTwitchNav — keep the panel mounted across SPA nav.
// Pre-emptively migrate to <body> so kick's React teardown of the
// #channel-chatroom region doesn't take it down, refresh the no-channel
// class for the new URL, and reparent into a freshly-mounted #channel-
// chatroom once it appears (channel pages).
/** A new page: the player guard's bail-out was for the last one. Put our layout back if it had let go. */
function letGoOfKickPlayerGuard() {
  const had = playerGuardDisengaged()
  resetPlayerGuard()
  if (had) applyPlatformPositionOverrides()
}

// Kick can drop the column that holds the chatroom, and our panel beside it, and put it back as the same
// node or a new one. The 500ms watcher then built a second panel on <body> with no layout rules (its
// heatsync button above the window), beside the first that came back. The panel is kept, never rebuilt: its
// node still holds the tabs, the rows and every watcher. It goes to <body> and the nav's own wait puts it
// beside the chatroom the moment one is on screen. true = handled, the watcher has nothing to do.
function healKickPanel() {
  if (!isKick || document.body.classList.contains('hs-popout')) return false
  const c = document.getElementById('hs-mc-container')
  if (c && c.parentElement !== document.body) return false
  if (!c) {
    if (typeof _hsMcContainerNode === 'undefined' || !_hsMcContainerNode || _hsMcContainerNode.isConnected) return false
    const container = _hsMcContainerNode
    document.body.appendChild(container)
    softKickNav(null)
    return true
  }
  // on <body>: the nav's own hop and a page with no chatroom put it there on purpose; a chatroom on
  // screen after it left is where it belongs
  if (document.body.classList.contains('hs-mc-navigating')) return false
  if (!kickChatroom()) {
    if (!document.body.classList.contains('hs-kick-no-channel')) updateKickNoChannelClass() // the overlay
    return false
  }
  softKickNav(null)
  return true
}

function softKickNav(prevLiveCh) {
  try {
    letGoOfKickPlayerGuard()
  } catch (_) {}
  try {
    rearmKickTopNav()
  } catch (_) {}
  try {
    watchKickPlayerMount()
  } catch (_) {}
  const container = document.getElementById('hs-mc-container')
  // Bug #5: if the container is gone (e.g. back-button landed on a page
  // before our script had mounted it, or a prior nav already removed it),
  // run the full destroy+rebuild path rather than spinning a useless
  // MutationObserver that can never recover a null reference.
  if (!container) {
    fullSpaReinit()
    return
  }
  armKickHostWatch(container)
  // Only invalidate live cache — per-channel tabs stay valid (their
  // buffers are keyed by channel name, unchanged by URL).
  try {
    _dropTabCache('live')
  } catch {}
  try {
    rearmLiveYtAuto()
  } catch (_) {}
  document.body.classList.add('hs-mc-navigating')
  if (container.parentElement && container.parentElement !== document.body) {
    document.body.appendChild(container)
  }
  try {
    updateKickNoChannelClass()
  } catch (_) {}
  let done = false
  const finish = () => {
    try {
      setNativeChatHidden(true)
    } catch (_) {}
    isScrolledUp = false
    newMessageCount = 0
    resetScrollback() // new channel starts at the live tail
    // SPA nav changed the URL channel — re-join + repaint the live tab so the
    // new Kick channel connects and renders (otherwise the panel freezes on
    // the previous channel until an unrelated render fires).
    if (currentTab === 'live') {
      try {
        renderMessages('live')
      } catch (_) {}
    }
    const newBtn = document.getElementById('hs-mc-new-msgs')
    if (newBtn) newBtn.style.display = 'none'
    const msgsEl = document.getElementById('hs-mc-messages')
    if (msgsEl)
      try {
        scrollMsgsToBottom(msgsEl)
      } catch (_) {}
    // Join the new live channel (Bug #1 for Kick path).
    // Part the previous live channel (Bug #3) to avoid buffer accumulation.
    try {
      const newCh = getCurrentChannel()?.toLowerCase()
      if (prevLiveCh && prevLiveCh !== newCh) {
        const isConfigCh = config.channels.some(
          (ch) => ch.twitch?.toLowerCase() === prevLiveCh || ch.kick?.toLowerCase() === prevLiveCh,
        )
        if (!isConfigCh) {
          irc?.part(prevLiveCh)
          kickChat?.part(prevLiveCh)
        }
      }
      if (newCh && irc && !irc.channels.has(newCh)) irc.join(newCh)
      if (newCh && kickChat && !kickChat.channels.has(newCh)) kickChat.join(newCh)
      // the live tab only: a tab the reader picked keeps its own chat (repainting live here
      // blanked a picked saved tab to "connecting" on every channel the page moved to)
      if (currentTab === 'live') renderMessages('live')
    } catch (_) {}
    cleanup.setTimeout(
      () => {
        document.body.classList.remove('hs-mc-navigating')
      },
      300,
      'kick-soft-nav-release',
    )
  }
  const tryReparent = () => {
    if (done) return true
    // the chatroom of the copy on screen: getElementById can return the hidden old page's
    const chatRoom = kickChatroom()
    const c = document.getElementById('hs-mc-container')
    if (chatRoom && c && c.previousElementSibling !== chatRoom) {
      chatRoom.after(c)
      try {
        updateKickNoChannelClass()
      } catch (_) {}
      done = true
      finish()
      return true
    }
    return false
  }
  if (tryReparent()) return
  const obs = new MutationObserver(() => {
    if (tryReparent()) cleanup.untrackObserver(obs)
  })
  // #__next is Kick's Next.js app root (falls back to body on an app-router
  // page, which has no wrapper div) — present well before #channel-chatroom
  // mounts, and narrower than documentElement: no <head> mutation noise.
  obs.observe(document.getElementById('__next') || document.body, { childList: true, subtree: true })
  cleanup.trackObserver(obs)
  cleanup.setTimeout(
    () => {
      if (!done) {
        done = true
        cleanup.untrackObserver(obs)
        try {
          updateKickNoChannelClass()
        } catch (_) {}
        finish()
      }
    },
    4000,
    'kick-soft-nav-finalize',
  )
}
