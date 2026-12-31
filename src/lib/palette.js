import { canDrawLogo, hasPlatformLogo, PLATFORM_LOGOS, platformLogoHtml } from './platform-logos.js'
import { escapeHtml } from './utils.js'

// Palette — the ONE source of the brand hexes in JS (and, with 00-palette.css's
// tokens, anywhere). Lives in lib/ so content scripts, the schema and the overlay
// all read it instead of re-typing a hex. The one JS-side platform→accent map. CSS-side doctrine lives in
// styles/00-palette.css; anything a JS-built inline style needs should use
// `var(--hs-*)` rather than a hex from here. Values frozen; scope rule:
// platform hexes render ONLY next to a platform glyph/label ([T]/[K]/[Y]
// tags, dots, source chips), never as free-standing semantic color. Twitch, kick and youtube are drawn as their
// own logos (lib/platform-logos.js) wherever a mark is a picture; these hexes colour the letters that remain.
// Both `yt` and `youtube` keys exist — callers disagree on the spelling.
// moderator green — Twitch's real mod badge colour. The ONE place it is spelled in JS
// (the CSS twin is --hs-mod in styles/00-palette.css).
export const HS_MOD_GREEN = '#00ad03'

export const HS_PLAT_COLORS = {
  twitch: '#c8a8ff',
  kick: '#00ff00',
  yt: '#ffffff', // youtube is named in plain white: its red is its trade dress, never ours to wear
  youtube: '#ffffff',
  heatsync: '#ff8700',
}

// THE platform mark: every [T]/[K]/[Y]/[H] on every surface comes from here.
// Input is a row's own platform (aliases fold in: yt/tw/Twitch/k/hs); a chat row
// that carries none is the twitch convention and passes 'twitch' at the call site.
// Anything else is '[?]' — an ingest bug made visible, never a silent [T].
const MARK_ALIAS = { yt: 'youtube', tw: 'twitch', k: 'kick', hs: 'heatsync' }
const MARKS = {
  twitch: { cls: 'twitch', letter: 'T', color: HS_PLAT_COLORS.twitch },
  kick: { cls: 'kick', letter: 'K', color: HS_PLAT_COLORS.kick },
  youtube: { cls: 'yt', letter: 'Y', color: HS_PLAT_COLORS.youtube },
  heatsync: { cls: 'heatsync', letter: 'H', color: HS_PLAT_COLORS.heatsync },
}
const MARK_UNKNOWN = { cls: 'unknown', letter: '?', color: '#ffff00' }
const markReported = new Set()
export function platformMark(platform) {
  const raw = String(platform ?? '')
    .trim()
    .toLowerCase()
  const key = MARK_ALIAS[raw] || raw
  const hit = MARKS[key]
  if (hit) return { key, ...hit, label: `[${hit.letter}]`, logo: hasPlatformLogo(key) }
  if (!markReported.has(raw)) {
    markReported.add(raw)
    try {
      console.warn('[heatsync] row with no known platform renders [?]:', JSON.stringify(raw))
    } catch {}
  }
  return { key: 'unknown', ...MARK_UNKNOWN, label: '[?]', logo: false }
}

/**
 * The mark's inside: the platform's logo (twitch, kick, youtube) between its hidden text tag, or the letters `[T]` /
 * `[H]` / `[?]` where no logo is drawn (youtube with no video or channel id to link to). `num` is a leg's number,
 * `title` the hover, `ref` what the line can link to (platform-logos.js youtubeHref).
 * `bare` is a chat row's own badge (font-size 0, LOGO_STYLE): its letters are plain text in the badge, no element of
 * their own, because a row costs the page a style pass per element on every width change and a thousand rows carry this.
 * @param {any} mk
 * @param {{num?: string, title?: string, ref?: import('./platform-logos.js').YtRef|null, bare?: boolean}} [o]
 */
export function platformMarkInner(mk, { num = '', title = '', ref = null, bare = false } = {}) {
  if (!mk.logo || !canDrawLogo(mk.key, ref)) return escapeHtml(`[${mk.letter}${num}]`)
  if (bare)
    return `[${escapeHtml(mk.letter)}${platformLogoHtml(mk.key, { title, ref })}${num ? `<span class="hs-plat-leg">${escapeHtml(num)}</span>` : ''}]`
  // the letters stay in the row, visually hidden, so a copied line and a screen reader say what they always said
  return `<span class="hs-plat-hide">[${escapeHtml(mk.letter)}</span>${platformLogoHtml(mk.key, { title, ref })}${escapeHtml(num)}<span class="hs-plat-hide">]</span>`
}

/** a feed post's platform tag: the platform's logo, or its letters in its colour */
export function platformFeedTagHtml(mk) {
  if (mk.key === 'heatsync') return '' // a heatsync-only post has no platform to name: no mark (same rule as platformMarkHtml)
  const inner = platformMarkInner(mk)
  return mk.logo && canDrawLogo(mk.key, null)
    ? `<span class="hs-feed-tag hs-feed-tag-logo">${inner}</span>`
    : `<span class="hs-feed-tag" style="color:${escapeHtml(mk.color)}">${escapeHtml(mk.label)}</span>`
}

/** a discover row's platform tag, written into `el`: the logo, or the platform's letter. False (nothing written) for a
 * heatsync-only post, which has no platform to name. */
export function platformTagInto(el, mk) {
  if (mk.key === 'heatsync') return false
  if (mk.logo && canDrawLogo(mk.key, null)) el.innerHTML = platformMarkInner(mk)
  else el.textContent = mk.letter
  return true
}

// the badge spacing (.hs-mc-badge-img's 2px) is the only thing outside the logo: nothing before it
const LOGO_STYLE = 'display:inline-flex;align-items:center;vertical-align:middle;margin-right:2px;font-size:0'
const LETTER_STYLE = 'font-size:13px;margin-right:3px;font-weight:700;vertical-align:middle'

// The mark span every chat/event row wears. `host` is the page's platform
// ('twitch'|'kick'|'yt'): with the platform-badges setting off, only the page's
// OWN platform's mark is hidden (documented rule, same for every platform).
// `leg` is the channel's number in a tab that reads two or more channels of this platform ([T2]); it always shows,
// whatever the platform-badges setting says (the number is what tells the channels apart), and `title` is its hover text.
// `ref` is what the youtube line can link to ({videoId, channelId, handle}): its logo is that link, drawn only with a valid one, else the letter.
/**
 * @param {string} platform
 * @param {{enabled?: boolean, host?: string, leg?: string, title?: string, ref?: import('./platform-logos.js').YtRef|null}} [o]
 */
export function platformMarkHtml(platform, { enabled = true, host = '', leg = '', title = '', ref = null } = {}) {
  const mk = platformMark(platform)
  // a line that lives only on heatsync has no platform to name: no mark (the [H] tag is gone)
  if (mk.key === 'heatsync') return ''
  if (!enabled && !leg && mk.key === platformMark(host).key) return ''
  const logo = mk.logo && canDrawLogo(mk.key, ref)
  const tip = title || (logo ? PLATFORM_LOGOS[mk.key].name : '')
  const attrs = `${logo ? ` data-mark="${escapeHtml(`[${mk.letter}${leg}]`)}"` : ''}${tip ? ` title="${escapeHtml(tip)}"` : ''}`
  const style = logo ? LOGO_STYLE : `${LETTER_STYLE};color:${escapeHtml(mk.color)}`
  return `<span class="hs-mc-platform-badge hs-mc-pb-${escapeHtml(mk.cls)}"${attrs} style="${style}">${platformMarkInner(mk, { num: leg, title, ref, bare: logo })}</span>`
}

/**
 * One mark per chat a line is in, side by side, leftmost: a send that reached twitch and kick wears both logos. `keys`
 * is the list of platforms (hs-origins.js hsRowMarks); an empty list draws nothing. The `leg` number only goes on a
 * single mark.
 * @param {string[]} keys
 * @param {{enabled?: boolean, host?: string, leg?: string, title?: string, ref?: import('./platform-logos.js').YtRef|null}} [o]
 */
export function platformMarksHtml(keys, { enabled = true, host = '', leg = '', title = '', ref = null } = {}) {
  const one = keys.length === 1
  return keys
    .map((k) => platformMarkHtml(k, one ? { enabled, host, leg, title, ref } : { enabled, host, ref }))
    .join('')
}
