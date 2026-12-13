// A mod panel that stays true while it is open: when this account saves something in the same panel from another
// tab, phone or window, the server says so (mod:panel-changed, relayed by the background as mod_panel_changed; it
// also reaches the tab that saved) and the open panel reads its state again. The frame names the panel, not the
// channel, so a panel open on another channel makes one extra quiet read, never a wrong draw.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).
//
//   hsModPanelFollow(panel, reread)  → stop; panel: chat-settings | blocked-terms | automod | unban
//   hsModPanelChanged(panel)         the relay below, per frame

const _hsModFollows = new Set() // { panel, reread }

function hsModPanelFollow(panel, reread) {
  const f = { panel, reread }
  _hsModFollows.add(f)
  return () => {
    _hsModFollows.delete(f)
  }
}

function hsModPanelChanged(panel) {
  for (const f of [..._hsModFollows]) {
    if (f.panel !== panel) continue
    try {
      f.reread()
    } catch {}
  }
}

try {
  const hub = /** @type {any} */ (cleanup)
  hub.addListener(chrome.runtime?.onMessage, (msg) => {
    if (msg?.type === 'mod_panel_changed') hsModPanelChanged(msg.panel)
  })
} catch {}
