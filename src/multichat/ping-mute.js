// Per-tab ping mute — the one place that answers "should this tab ping?" (the site's tab-ping-mute.js).
//
// A muted tab (config.channels[].pingMuted, set in its edit panel, synced with the tab list) still highlights
// the row and still lands the line in the mentions list; it raises no sound, no title flash and no desktop
// notice. The screen-reader "mentions only" line still speaks (it is that mode's only output, same as the site).
// A merged tab is one entry, so a line from any of its platforms is muted.
//
// The same channel can sit in two tabs. It is muted only when every tab holding it is muted: one unmuted tab
// keeps the channel loud, whichever of the two the line happened to arrive in.

const _pmLow = (v) => String(v || '').toLowerCase()

function _pmLegs(ch) {
  return [
    ['twitch', _pmLow(ch.twitch)],
    ['kick', _pmLow(ch.kick)],
    ['youtube', tabYtHandle(ch) || _pmLow(ch.youtube)], // a handle, a full url and "@name" are one channel
  ].filter(([, c]) => c)
}

/**
 * @param {{tabId?: string, platform?: string, channel?: string}} where the tab a line arrived in (youtube
 *   knows it), or the channel a twitch / kick line came from
 * @returns {boolean} true only when at least one tab holds it and every one is muted
 */
function isPingMuted({ tabId, platform, channel } = {}) {
  try {
    const tabs = typeof config !== 'undefined' && Array.isArray(config?.channels) ? config.channels : []
    const own = tabId ? tabs.find((c) => c?.id === tabId) : null
    const want = own ? _pmLegs(own) : channel ? [[_pmLow(platform), _pmLow(channel)]] : []
    if (!want.length) return false
    const holding = tabs.filter(
      (c) => c && _pmLegs(c).some(([p, n]) => want.some(([wp, wn]) => n === wn && (!wp || p === wp))),
    )
    if (own && !holding.includes(own)) holding.push(own)
    return holding.length > 0 && holding.every((c) => c.pingMuted === true)
  } catch {
    return false
  }
}
