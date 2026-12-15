// The page reload a dead extension context asks for. An update or reload of the add-on orphans
// every tab it was in; the orphan can do nothing but reload, so each detector (the 2s probe, the
// port, a failed send, a thrown "context invalidated") ends here: ONE place, once per page
// (window.__heatsyncReloadScheduled, shared by every script in the page's world).
//
// Waits for the tab to be seen (an active tab reloads in 1-5s, a background tab on its first sight,
// so N tabs never reload as a herd; visibilitychange alone is not safe, popout windows miss it, so
// focus and pageshow wake it too) and for a typist: a focused box that holds text, or a key pressed
// in a box in the last 10s, holds the reload and re-asks every 2s. A line half-written in the
// page's own composer is worth more than a fresh context. `skip()` true means a newer copy of this
// script took the page over and the reload is not needed.
function hsScheduleCtxReload(skip) {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined' || window.__heatsyncReloadScheduled) return
    window.__heatsyncReloadScheduled = true
    let keyAt = 0
    const box = (el) =>
      !!el &&
      (el.isContentEditable ||
        (/^(INPUT|TEXTAREA)$/.test(el.tagName) &&
          !/^(checkbox|radio|button|submit|reset|range|color|file|image|hidden)$/.test(el.type)))
    window.addEventListener(
      'keydown',
      (e) => {
        if (box(e.target)) keyAt = Date.now()
      },
      true,
    )
    const typing = () => {
      const el = /** @type {any} */ (document.activeElement)
      return (
        Date.now() - keyAt < 10000 || (box(el) && !!((el.value ?? el.textContent).trim() || el.querySelector?.('img')))
      )
    }
    const seen = () => document.visibilityState === 'visible'
    const go = () => {
      if (skip?.()) return
      if (!seen() && !document.hasFocus()) return arm()
      if (typing()) {
        setTimeout(go, 2000)
        return
      }
      try {
        location.reload()
      } catch (_) {}
    }
    const arm = () => {
      if (seen()) {
        setTimeout(go, 1000 + Math.random() * 4000)
        return
      }
      const wake = () => {
        if (!seen() && !document.hasFocus()) return
        document.removeEventListener('visibilitychange', wake)
        window.removeEventListener('focus', wake)
        window.removeEventListener('pageshow', wake)
        setTimeout(go, 500 + Math.random() * 2000)
      }
      document.addEventListener('visibilitychange', wake)
      window.addEventListener('focus', wake)
      window.addEventListener('pageshow', wake)
    }
    arm()
  } catch (_) {}
}
