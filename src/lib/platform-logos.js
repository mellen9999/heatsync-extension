// @ts-check
/**
 * platform-logos.js — the three platform logos that stand where [T] [K] [Y] stood, as `<img>` of the files in
 * chrome/logos (the site's own files, public/img/platform: twitch's glitch in flat purple, the K of kick's wordmark,
 * youtube's official 18px small-use icon; shapes and colours the platforms' own, never recoloured, cropped or
 * stretched). The same sizes as the site (docs/planning/platform-logo-badges.md there): every logo the full badge
 * height, its own width, the leftmost badge, the badges' own 2px after it, nothing before it.
 *
 * Youtube's rules say its icon must link to youtube content, and a channel page is youtube content. So the link is
 * the line's own video when known, else the tab's live video, else the channel's page (its UC id, else its @handle);
 * each id is checked by its shape and the link is built from nothing else. Only a line with no video AND no channel
 * keeps the letter [Y].
 *
 * The files are bundled and served from the extension itself (web_accessible_resources): no third party, no
 * svg markup in script.
 */
import { escapeHtml } from './utils.js'

/** @typedef {{videoId?: unknown, channelId?: unknown, handle?: unknown}} YtRef what a youtube mark can link to */

/** the mark's height in css px: the badge height. Change it here and nowhere else. */
export const LOGO_PX = 18

/** @type {Record<string, {name: string, file: string, w: number}>} w = the file's own width at LOGO_PX */
export const PLATFORM_LOGOS = {
  twitch: { name: 'Twitch', file: 'logos/twitch.svg', w: 15.43 },
  kick: { name: 'Kick', file: 'logos/kick.svg', w: 16 },
  youtube: { name: 'YouTube', file: 'logos/youtube-18.svg', w: 25.7 },
}

const YT_VIDEO = /^[\w-]{11}$/
const YT_CHANNEL = /^UC[\w-]{22}$/
const YT_HANDLE = /^[\w.-]{3,30}$/

/** the platforms that have a logo; any other mark (heatsync, unknown) is not drawn as one */
export const hasPlatformLogo = (key) => Object.hasOwn(PLATFORM_LOGOS, key)

/**
 * Where a youtube mark links, first that passes its shape: the video (`videoId`), else the channel's page by its UC id
 * (`channelId`), else by its handle (`handle`, at sign or not). '' (no link, so no icon) when none does. Built
 * only from those ids, never from a raw string; the callers fill the ref in that order of trust (a line's own video,
 * the tab's live video, the tab's channel: multichat/yt-mark-ref.js).
 * @param {YtRef|null|undefined} ref
 */
export function youtubeHref(ref) {
  const v = ref?.videoId
  if (typeof v === 'string' && YT_VIDEO.test(v)) return `https://www.youtube.com/watch?v=${v}`
  const c = ref?.channelId
  if (typeof c === 'string' && YT_CHANNEL.test(c)) return `https://www.youtube.com/channel/${c}`
  const h = typeof ref?.handle === 'string' ? ref.handle.replace(/^@/, '') : ''
  return YT_HANDLE.test(h) ? `https://www.youtube.com/@${h}` : ''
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
 * @param {{title?: string, ref?: YtRef|null}} [o]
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
