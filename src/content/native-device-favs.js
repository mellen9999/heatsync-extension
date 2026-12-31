// native-device-favs.js — the native picker's "mine" tab with no heatsync login.
// The account's inventory needs the account; the favourites you starred in the overlay do not, they
// live on this device (chrome.storage.local `emote_favorites`, written by multichat/emote-favorites.js).
// Signed out the tab shows those instead of a bare login wall.
//
// Self-contained: embedded by build.js (ENTRY_MODULES). Needs the global `browser`.

const HS_NDF_KEY = 'emote_favorites'
// this device's own list (multichat/emote-favorites.js): up to 300, the account's copy above it carries 32
const HS_NDF_DEVICE = 'emote_favorites_device'
const HS_NDF_MAX = 32
const HS_NDF_KEEP = 300

/** a stored list as picker emotes. Never trusted: a record that is not a name and an https picture is dropped. */
function hsNativeDeviceFavs(raw, max = HS_NDF_MAX) {
  const out = []
  if (!Array.isArray(raw)) return out
  for (const e of raw) {
    if (out.length >= max) break
    if (!e || typeof e.name !== 'string' || !e.name || e.name.length > 100) continue
    if (typeof e.url !== 'string' || e.url.length > 400 || !e.url.startsWith('https://')) continue
    const rec = { name: e.name, url: e.url, provider: typeof e.provider === 'string' ? e.provider : 'hs' }
    if (typeof e.hash === 'string' && e.hash) rec.hash = e.hash
    if (e.zeroWidth === true) rec.zeroWidth = true
    if (typeof e.animated === 'boolean') rec.animated = e.animated
    out.push(rec)
  }
  return out
}

async function hsNativeDeviceFavsLoad() {
  try {
    const d = await browser.storage.local.get([HS_NDF_KEY, HS_NDF_DEVICE])
    // the device's own list when it has one (a store that is not a list is no answer: the account's copy shows)
    /** @type {any} */
    const own = d?.[HS_NDF_DEVICE]
    if (own && typeof own === 'object' && Array.isArray(own.list)) return hsNativeDeviceFavs(own.list, HS_NDF_KEEP)
    return hsNativeDeviceFavs(d?.[HS_NDF_KEY])
  } catch (_) {
    return []
  }
}
