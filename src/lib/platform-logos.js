// @ts-check
/**
 * platform-logos.js — the three platform logos that stand where [T] [K] [Y] stood, as `<img>` of the files in
 * chrome/logos (the site's own files, public/img/platform: twitch's glitch in flat purple, the K of kick's wordmark,
 * youtube's official 18px small-use icon; shapes and colours the platforms' own, never recoloured, cropped or
 * stretched). The same sizes as the site (docs/planning/platform-logo-badges.md there): every logo the full badge
 * height, its own width, the leftmost badge, the badges' own 2px after it, nothing before it.
 *
 * Youtube's rules say its icon must link to youtube content, so it is drawn only where a video or channel id that
 * passes its shape is known (the link is built from nothing else); with none the row keeps the letter [Y].
 *
 * The files are bundled and served from the extension itself (web_accessible_resources): no third party, no
 * svg markup in script.
 */
import { escapeHtml } from './utils.js'

/** the mark's height in css px: the badge height. Change it here and nowhere else. */
export const LOGO_PX = 18

/** @type {Record<string, {name: string, file: string, w: number}>} w = the file's own width at LOGO_PX */
export const PLATFORM_LOGOS = {
  twitch: { name: 'Twitch', file: 'logos/twitch.svg', w: 15.43 },
  kick: { name: 'Kick', file: 'logos/kick.svg', w: 16 },
  youtube: { name: 'YouTube', file: 'logos/youtube-18.svg', w: 25.7 },
}

const YT_VIDEO = /^[\w-]{11}$/

/** the platforms that have a logo; any other mark (heatsync, unknown) is not drawn as one */
export const hasPlatformLogo = (key) => Object.hasOwn(PLATFORM_LOGOS, key)

/**
 * Where a youtube mark links: the line's own video, '' (no link, so no icon) when it has none that passes its shape.
 * Built only from that id, never from a raw string. (The site also falls back to the tab's channel page; a row here
 * carries no channel id, so there is nothing to fall back to.)
 * @param {{videoId?: unknown}|null|undefined} ref
 */
export function youtubeHref(ref) {
  const v = ref?.videoId
  return typeof v === 'string' && YT_VIDEO.test(v) ? `https://www.youtube.com/watch?v=${v}` : ''
}

/** the bundled file's address: the extension's own, a plain relative path where there is no extension (tests) */
function logoSrc(file) {
  const g = /** @type {any} */ (globalThis)
  return g.chrome?.runtime?.getURL?.(file) || g.browser?.runtime?.getURL?.(file) || file
}

/** whether this platform's logo can be drawn for this line: twitch and kick always, youtube only with a link */
export const canDrawLogo = (key, ref) => hasPlatformLogo(key) && (key !== 'youtube' || youtubeHref(ref) !== '')

/**
 * The logo as markup: an `<img>` of the platform's file at the badge height and its own width, empty alt (the text
 * tag beside it says the name), the name as hover. Youtube's is wrapped in the link its rules ask for.
 * @param {string} key twitch | kick | youtube
 * @param {{title?: string, ref?: {videoId?: unknown}|null}} [o]
 */
export function platformLogoHtml(key, { title = '', ref = null } = {}) {
  const l = PLATFORM_LOGOS[key]
  if (!l) return ''
  const name = escapeHtml(String(title || l.name))
  const img = `<img class="hs-plat-logo" src="${escapeHtml(logoSrc(l.file))}" alt="" width="${l.w}" height="${LOGO_PX}" title="${name}" draggable="false">`
  if (key !== 'youtube') return img
  const href = youtubeHref(ref)
  return href
    ? `<a class="hs-plat-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" aria-label="${name}">${img}</a>`
    : ''
}
