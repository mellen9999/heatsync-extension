// "no pings" — people whose lines still show but never ping you. The one place that answers
// "may this line's sender ping me?" (the site's chat/ping-gate.js): the row's mention mark, a highlight
// rule's sound / flash / mentions entry, the mentions tab, the desktop notice and the screen-reader line
// all ask senderMayPing(msg) before they fire.
//
// A blocked sender never may either: their row is hidden, but the cue used to fire first.
// An entry is one login on one platform (`twitch:alice`, never a bare name, never a linked alias).
// The list lives in the background (storage `ping_ignores`: this browser while signed out, the account's
// list once signed in); this file reads it and follows its changes.

const PING_IGNORE_PLATFORMS = ['twitch', 'kick', 'youtube']
let pingIgnores = new Set()

// the key an entry is stored under, '' for a platform that has no list (a feed post, a notification)
function pingIgnoreKey(username, platform) {
  const p = canonPlatform(platform || 'twitch')
  const u = String(username || '')
    .toLowerCase()
    .replace(/^@/, '')
  return u && PING_IGNORE_PLATFORMS.includes(p) ? `${p}:${u}` : ''
}

function isPingIgnored(username, platform) {
  if (pingIgnores.size === 0) return false
  const k = pingIgnoreKey(username, platform)
  return !!k && pingIgnores.has(k)
}

/**
 * @param {{user?: string, platform?: string}|null|undefined} msg a chat line
 * @returns {boolean} false when the sender is blocked or on the no-pings list
 */
function senderMayPing(msg) {
  if (!msg) return true
  const platform = msg.platform || 'twitch'
  if (typeof isUserBlocked === 'function' && isUserBlocked(msg.user, platform)) return false
  return !isPingIgnored(msg.user, platform)
}

function _readPingIgnores(raw) {
  pingIgnores = new Set(Array.isArray(raw) ? raw.filter((k) => typeof k === 'string') : [])
  if (typeof currentTab !== 'undefined' && currentTab === 'settings' && typeof renderSettingsTab === 'function')
    renderSettingsTab()
}

api.storage.local
  .get('ping_ignores')
  .then((s) => _readPingIgnores(s?.ping_ignores))
  .catch(() => {})
// @ts-expect-error HsCleanup's d.ts lacks addListener, as for every other storage listener here
cleanup.addListener(api.storage.onChanged, (changes, area) => {
  if (area === 'local' && changes.ping_ignores) _readPingIgnores(changes.ping_ignores.newValue)
})

// Flip one person. The background writes the list first (optimistic), then the account; a refusal rolls it
// back and comes back here as { ok: false } — said out loud, never swallowed.
async function setPingIgnore(username, platform, on) {
  const p = canonPlatform(platform || 'twitch')
  const u = String(username || '')
    .toLowerCase()
    .replace(/^@/, '')
  if (!u || !PING_IGNORE_PLATFORMS.includes(p)) return false
  const r = await safeSendMessage({ type: 'ping_ignore_set', username: u, platform: p, on })
  if (r?.ok) {
    showToast(t(on ? 'mc_ping_off_done' : 'mc_ping_on_done', [username]), 'success')
    return true
  }
  showToast(t(r?.error === 'list_full' ? 'mc_ping_list_full' : 'mc_ping_save_failed'), 'error')
  return false
}

// the row menu's item, right after mute: nothing for a feed post or a platform with no list
function pingMenuItems(username, platform, isFeedPost) {
  if (isFeedPost || !pingIgnoreKey(username, platform)) return []
  const on = isPingIgnored(username, platform)
  return [
    {
      act: on ? 'allow_pings' : 'no_pings',
      ...hsCtxNamed(on ? 'mc_input_ping_on' : 'mc_input_ping_off', username),
      fn: () => setPingIgnore(username, platform, !on),
    },
  ]
}
