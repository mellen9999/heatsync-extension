// ─── The browser's side panel ────────────────────────────────────────────────
// Chrome's side panel and firefox's sidebar show sidepanel.html: the panel's own code, run as an extension page
// with no tab under it. It holds a port here, and the worker speaks to it as one pseudo tab: a message a handler
// would send a tab goes down the port (tabSend), a broadcast to the platform tabs reaches it too
// (getMatchingTabs), and what it sends arrives with that pseudo tab as its sender (asPanelSender), so every
// "which tab asked" in the handlers works for it unchanged. Two windows' panels share it: each draws only its tabs.
const PANEL_TAB_ID = -2
const PANEL_PAGE = 'sidepanel.html'
const PANEL_PORT = 'hs-panel'
const panelPorts = new Set()
// this extension's own panel page, nothing else: no tab, its exact url
function isPanelSender(sender) {
  try {
    return sender?.id === browser.runtime.id && !sender.tab && sender.url === browser.runtime.getURL(PANEL_PAGE)
  } catch {
    return false
  }
}

function asPanelSender(sender) {
  return isPanelSender(sender) ? { ...sender, tab: { id: PANEL_TAB_ID, url: sender.url }, frameId: 0 } : sender
}

// a real tab gets tabs.sendMessage; the pseudo tab gets the message down every panel port (no answer comes back)
function tabSend(tabId, message) {
  if (tabId !== PANEL_TAB_ID) return browser.tabs.sendMessage(tabId, message)
  for (const port of panelPorts) {
    try {
      port.postMessage(message)
    } catch {}
  }
  return Promise.resolve(undefined)
}

browser.runtime.onConnect.addListener((port) => {
  if (port.name !== PANEL_PORT) return
  if (!isPanelSender(port.sender)) {
    port.disconnect()
    return
  }
  panelPorts.add(port)
  _cachedTabs = null
  // a panel open with no platform tab open still needs the readers up (they idle-close with the last tab)
  scheduleWsIdleCheck()
  port.onDisconnect.addListener(() => {
    panelPorts.delete(port)
    _cachedTabs = null
    if (panelPorts.size) return
    for (const fn of tabGoneFns) {
      try {
        fn(PANEL_TAB_ID)
      } catch {}
    }
  })
})
