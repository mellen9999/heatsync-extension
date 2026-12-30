// @ts-check
/**
 * platform-logos.js — the three platform logos that stand where [T] [K] [Y] stood, drawn as inline svg.
 *
 * The art is each platform's own, unmodified: twitch's glitch (brand kit, purple), the K of kick's logo
 * (path data byte-identical to static.kick.com/kick-logo.svg, viewBox cut to the K) and youtube's official
 * red icon from its small-use pack (the 18px file, used as provided). No recolour, no crop, no stretch: the
 * width always follows the file's own ratio. The same bytes are agreed with the site and the other apps in
 * ~/.local/state/heatsync/logo-badges-1230.md (art, size, gap, each brand's rules).
 *
 * LOGO_PX is the one number: the mark's height in css px, the badge height. Youtube's api rules set the floor
 * (12px) and a clear space around the icon of at least its triangle (7.72px at 18px). The mark is the leftmost
 * badge and sits in ONE box the same width for all three (youtube's icon plus that clear space each side, the
 * narrower twitch and kick centred in it), so a name starts at the same x on a T, K and Y line; nothing is added
 * outside the box, the next badge follows at the badge spacing. A test pins all of it.
 *
 * Inline svg (no file to fetch, nothing for a host page's csp to refuse, nothing the host can fingerprint).
 */

/** the mark's height in css px: the badge height. Change it here and nowhere else. */
export const LOGO_PX = 18
/** clear space each side of the icon inside the box, css px: >= youtube's icon triangle (7.72px at 18px), no more */
export const LOGO_CLEAR_PX = 7.75

/** @type {Record<string, {name: string, vb: [number, number], body: string, href?: string}>} */
export const PLATFORM_LOGOS = {
  twitch: {
    name: 'Twitch',
    vb: [2400, 2800],
    body: '<polygon fill="#FFFFFF" points="2200,1300 1800,1700 1400,1700 1050,2050 1050,1700 600,1700 600,200 2200,200"/><path fill="#9146FF" d="M500,0L0,500v1800h600v500l500-500h400l900-900V0H500z M2200,1300l-400,400h-400l-350,350v-350H600V200h1600V1300z"/><rect fill="#9146FF" x="1700" y="550" width="200" height="600"/><rect fill="#9146FF" x="1150" y="550" width="200" height="600"/>',
  },
  kick: {
    name: 'Kick',
    vb: [484.72, 545.32],
    body: '<path fill="#53fc18" fill-rule="evenodd" d="M0,0h181.77v121.18h60.59v-60.59h60.59V0h181.77v181.77h-60.59v60.59h-60.59v60.59h60.59v60.59h60.59v181.77h-181.77v-60.59h-60.59v-60.59h-60.59v121.18H0V0Z"/>',
  },
  youtube: {
    name: 'YouTube',
    vb: [25.7, 18],
    // youtube's rule: a logo in an app is a link to youtube content or a youtube part of the app
    href: 'https://www.youtube.com/',
    body: '<path fill="#f03" d="M2.82,17.46c-1.11-.3-1.97-1.18-2.29-2.27-.53-2.01-.53-6.19-.53-6.19,0,0,0-4.19.53-6.18C.84,1.71,1.71.84,2.82.54c1.99-.54,10.02-.54,10.02-.54,0,0,8.05,0,10.04.54,1.13.3,1.97,1.16,2.27,2.27.54,1.99.54,6.18.54,6.18,0,0,0,4.19-.54,6.19-.3,1.09-1.14,1.97-2.27,2.27-1.99.54-10.04.54-10.04.54,0,0-8.03,0-10.02-.54ZM10.29,12.86l6.66-3.87-6.66-3.85v7.71Z"/><polygon fill="#fff" points="10.29 12.86 16.95 8.99 10.29 5.14 10.29 12.86"/>',
  },
}

/** the platform's name as its mark's hover says it */
export const platformLogoName = (key) => PLATFORM_LOGOS[key]?.name ?? ''

/** the platforms that have a logo; any other mark (heatsync, unknown) stays its letter */
export const hasPlatformLogo = (key) => Object.hasOwn(PLATFORM_LOGOS, key)

/**
 * The logo as svg markup, `px` tall. `title` is its name for a screen reader and the hover of youtube's link (the platform's name
 * by default; a mark's own hover is its span's title). Youtube's is wrapped in the link its rules ask for.
 * @param {string} key twitch | kick | youtube
 * @param {{title?: string, px?: number}} [o]
 */
export function platformLogoSvg(key, { title = '', px = LOGO_PX } = {}) {
  const l = PLATFORM_LOGOS[key]
  if (!l) return ''
  const name = String(title || l.name).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
  const w = +((px * l.vb[0]) / l.vb[1]).toFixed(2)
  const svg = `<svg class="hs-plat-logo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${l.vb[0]} ${l.vb[1]}" width="${w}" height="${px}" role="img" aria-label="${name}">${l.body}</svg>`
  return l.href
    ? `<a class="hs-plat-link" href="${l.href}" target="_blank" rel="noopener noreferrer" title="${name}">${svg}</a>`
    : svg
}

/** the box every mark sits in, css px: the widest logo (youtube's icon) plus its clear space each side */
export const logoBoxPx = (px = LOGO_PX) =>
  +((px * PLATFORM_LOGOS.youtube.vb[0]) / PLATFORM_LOGOS.youtube.vb[1] + 2 * LOGO_CLEAR_PX * (px / LOGO_PX)).toFixed(2)
