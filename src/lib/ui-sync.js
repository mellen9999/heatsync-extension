// Which ui_settings keys may ride chrome.storage.sync or the server's ui-state channel, and the sanitiser both ends of
// that run. One copy for the pages and the service worker.

// Keys that must NEVER be stored in chrome.storage.sync — they're either
// unbounded (per-tab maps, free-form text) or simply too large for the
// 8 KB QUOTA_BYTES_PER_ITEM ceiling. These move to chrome.storage.local
// (we hold the unlimitedStorage permission) instead.
//
// NOT all of them are device-local, though — chatFilterRules is a real
// cross-device preference (chatterino's #1 sync complaint is exactly "my
// highlight words don't follow me"), just too big for chrome.storage.sync.
// It DOES ride the server-backed ws ui-state
// channel (which has no 8 KB ceiling), size-capped per key — see
// LARGE_KEY_SYNC_MAX. Only DEVICE_LOCAL_KEYS below are excluded from that
// channel too.
const UI_SYNC_BLOCKLIST = new Set(['platformFilters', 'chatFilterRules'])

// Subset of UI_SYNC_BLOCKLIST that is genuinely per-device UI state, not a
// preference — platformFilters is keyed by this device's own multichat tab
// ids (the retired T/K/Y view filter; stale copies must never be adopted) and would be meaningless
// (or actively wrong) replayed onto a different device's tab layout. Never
// sent to, or adopted from, the server ui-state channel.
const DEVICE_LOCAL_KEYS = new Set(['platformFilters'])

// Keys the 2026-11 settings pass retired. Old builds, the server's ui_state
// and chrome.storage.sync blobs written before the update keep carrying them
// for months: they are never adopted from the server, and the stored blob
// drops them once this device has migrated their values (retireSettings in
// main.js) — they would only eat the 8 KB sync quota.
const RETIRED_UI_KEYS = new Set([
  'customPresets',
  'emoteWysiwyg',
  'emoteSpaceAfter',
  'rightClickBlockMode',
  'hideChatHeader',
  'compactChatInput',
  'highlightMentions',
  'showCosmetics',
  'lineHeight',
  'bttvBadges',
  'ffzBadges',
  'chatterinoBadges',
  'automodRegex',
  'automodAllCaps',
  'keywordHighlights',
  'debugLogging',
  'crashTelemetry',
  'emoteProviderPriority',
  'partialLinksEnabled',
  'channelVolumeTwitch',
  'channelVolumeKick',
  'channelVolumeYouTube',
  'crossFollowTwitchNotify',
  'ytFeedShelves',
  'nativeVisible',
  // 11-26: on by default for a day, and every device saved that default as if it were a choice; the
  // opt-in setting is bigEmoteLinesOptIn, so a stale true here never turns big lines back on
  'bigEmoteLines',
  // 12-24: the 🔥 before a heatsync user's name is gone (heatsync plus members wear the logo badge instead)
  'flame',
])

// registry key → chrome.storage.local key name, for every UI_SYNC_BLOCKLIST
// entry. Single source for the overflow-bucket names so main.js and
// background.js route a synced/received value to the same local slot.
const OVERFLOW_MIRROR_KEYS = {
  platformFilters: 'platform_filters',
  chatFilterRules: 'chat_filter_rules',
}

// Per-key cap for the two blocklist keys that DO ride the server ui-state
// channel. The server has no 8 KB ceiling, but "no limit" isn't a real
// limit — this keeps one runaway textarea from blowing an unbounded hole in
// the account's synced-state payload. Oversized values simply stay
// device-local: never truncated, never dropped from local storage — just
// not sent to (or adopted from) the server.
const LARGE_KEY_SYNC_MAX = 32768

// Serialized size of a value — char length for strings (settings text is
// effectively 1 byte/char in practice), JSON length for everything else.
// Returns Infinity for anything unmeasurable (circular refs, etc.) so
// callers fail closed (treat as oversized) instead of throwing.
function estimateSettingSize(value) {
  if (typeof value === 'string') return value.length
  try {
    return JSON.stringify(value).length
  } catch {
    return Infinity
  }
}

// True when `key` is a UI_SYNC_BLOCKLIST member that's a real cross-device
// preference (not in DEVICE_LOCAL_KEYS) and `value` fits under
// LARGE_KEY_SYNC_MAX — i.e. eligible to ride the server ws ui-state channel
// even though it can never enter chrome.storage.sync directly.
function isLargeKeySyncEligible(key, value) {
  return UI_SYNC_BLOCKLIST.has(key) && !DEVICE_LOCAL_KEYS.has(key) && estimateSettingSize(value) <= LARGE_KEY_SYNC_MAX
}

/**
 * Sanitize a ui_settings-shaped object before merging into chrome.storage.sync
 * or echoing into localStorage. Strips:
 *   - numeric-string keys (corruption marker)
 *   - prototype pollution keys
 *   - blocklist keys (platformFilters, chatFilterRules — too big for sync)
 *   - oversized strings (>4 KB) and oversized values (JSON >6 KB)
 *   - non-data values (function/symbol)
 * Returns a fresh plain object — never mutates input.
 * @param {*} obj
 * @returns {object}
 */
function sanitizeUiSettings(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {}
  const out = {}
  for (const key in obj) {
    if (!Object.hasOwn(obj, key)) continue
    if (/^\d+$/.test(key)) continue
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    if (key.length === 0 || key.length > 64) continue
    if (UI_SYNC_BLOCKLIST.has(key)) continue
    const v = obj[key]
    const t = typeof v
    if (t === 'function' || t === 'symbol') continue
    if (t === 'string' && v.length > 4096) continue
    if (t === 'object' && v !== null) {
      try {
        if (JSON.stringify(v).length > 6144) continue
      } catch {
        continue
      }
    }
    out[key] = v
  }
  return out
}

export {
  DEVICE_LOCAL_KEYS,
  estimateSettingSize,
  isLargeKeySyncEligible,
  LARGE_KEY_SYNC_MAX,
  OVERFLOW_MIRROR_KEYS,
  RETIRED_UI_KEYS,
  sanitizeUiSettings,
  UI_SYNC_BLOCKLIST,
}
