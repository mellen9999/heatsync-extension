// What a TWITCH chat line wears before the name, besides badges: the sub flair, the heatsync sub badge
// (the host draws it and hands it in), a heat badge. Every decision lives here so the extension, the site and the rust app agree
// (heatsync-chat docs/contract.md "render rules"). Self-contained — no imports: the site vendors
// this file byte for byte (scripts/sync-ext-copies.sh), so it must stay free of bundle-scope names.
//
// order before the name: chatterino badge (the callers' third-party badges), sub flair, heatsync sub badge, heat badge.
// all server data here is hostile: bounded + validated.

const HSM_FLAIR_BATCH = 50
const HSM_FLAIR_TTL = 600000
const HSM_FLAIR_MAX = 500
const HSM_HEAT_BATCH = 25
const HSM_HEAT_TTL = 120000
const HSM_HEAT_MAX = 1000
const HSM_URL_MAX = 512
const HSM_HEAT_CAP = 1e9
const HSM_IMAGE_HOSTS = [
  '7tv.app',
  'betterttv.net',
  'frankerfacez.com',
  'kick.com',
  'ggpht.com',
  'googleusercontent.com',
  'static-cdn.jtvnw.net',
  'heatsync.org',
  'fourtf.com',
  '7tv.io',
  'cdn.heatsync.org',
  'files.kick.com',
]

/** A twitch login as heatsync takes it: lowercase letters, digits, underscore, 1..25. */
function hsMarksValidLogin(s) {
  return typeof s === 'string' && /^[a-z0-9_]{1,25}$/.test(s)
}

/** A score off the wire: finite, >= 0, whole, clamped; anything else is 0. */
function hsMarksScore(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(Math.min(v, HSM_HEAT_CAP)) : 0
}

// the heat ladder, top first: the same numbers as client/config/colors.js HEAT_THRESHOLDS (spark 10, warm 100, hot 500, blowing up 2000),
// copied here because this file imports nothing; tests/unit/heat-badge-ladder.test.ts pins the two equal. `key` is the host's word key
// (web_about_ladder_<key>), `name` the plain-text twin used when the host brings no words of its own.
const HSM_HEAT_BADGES = [
  { min: 2000, emoji: '🌋', key: 'blowing', name: 'blowing up' },
  { min: 500, emoji: '🌶️', key: 'hot', name: 'hot' },
  { min: 100, emoji: '🌡️', key: 'warm', name: 'warm' },
  { min: 10, emoji: '⚡', key: 'spark', name: 'spark' },
]

/** The badge a score wears: { emoji, key, name } for its highest level, or null under 10. */
function hsMarksBadge(heat) {
  const h = hsMarksScore(heat)
  for (const b of HSM_HEAT_BADGES) if (h >= b.min) return b
  return null
}

/** Which heat marks a line wears: the badge for a score, when the switch is on. */
function hsMarksWear(barsOn, heat) {
  return { badge: barsOn ? hsMarksBadge(heat) : null }
}

/** An image on the shared allowlist: https, no userinfo / port / control bytes, <= 512, exact host or `.`-suffix. */
function hsMarksImageOk(url) {
  if (typeof url !== 'string' || url.length > HSM_URL_MAX) return false
  const m = /^https:\/\/([\w.-]+)(?:[/?#]|$)/.exec(url)
  if (!m || /[\u0000- \u007f]/.test(url)) return false
  const h = m[1].toLowerCase()
  return HSM_IMAGE_HOSTS.some((a) => h === a || h.endsWith(`.${a}`))
}

/** One /api/users/flair row -> { url, title } or null. Only a twitch_sub on the allowlist. */
function hsMarksFlair(row) {
  if (!row || typeof row !== 'object' || row.flair_type !== 'twitch_sub') return null
  if (!hsMarksImageOk(row.badge_url)) return null
  const who = String(row.broadcaster_login ?? '')
    .replace(/[^A-Za-z0-9_]/g, '')
    .slice(0, 25)
  return { url: row.badge_url, title: who ? `${who} sub` : 'sub' }
}

function _hsmEsc(s) {
  return String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

/** The markup for the marks a line wears (flair already validated by hsMarksFlair), '' for none.
 * sub: the host's own markup for the heatsync sub badge ('' for none), set between the flair and the heat badge.
 * words: the host's translated level names by key ({ spark: '...' }), else the english names. */
function hsMarksHtml(flair, wear, sub = '', words = null) {
  let out = ''
  if (flair) {
    const t = _hsmEsc(flair.title)
    out += `<img class="hs-mark-flair" src="${_hsmEsc(flair.url)}" alt="${t}" title="${t}" width="18" height="18" decoding="async">`
  }
  out += sub
  if (wear?.badge) {
    const w = _hsmEsc(typeof words?.[wear.badge.key] === 'string' && words[wear.badge.key] ? words[wear.badge.key] : wear.badge.name)
    out += `<span class="hs-mark-heat" role="img" aria-label="${w}" title="${w}">${wear.badge.emoji}</span>`
  }
  return out
}

export {
  HSM_FLAIR_BATCH,
  HSM_FLAIR_MAX,
  HSM_FLAIR_TTL,
  HSM_HEAT_BADGES,
  HSM_HEAT_BATCH,
  HSM_HEAT_MAX,
  HSM_HEAT_TTL,
  hsMarksBadge,
  hsMarksFlair,
  hsMarksHtml,
  hsMarksImageOk,
  hsMarksScore,
  hsMarksValidLogin,
  hsMarksWear,
}
