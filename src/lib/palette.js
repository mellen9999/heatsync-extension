import { hasPlatformLogo, logoBoxPx, platformLogoName, platformLogoSvg } from './platform-logos.js'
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

/** The mark's inside: the platform's logo (twitch, kick, youtube) or its letters, `[T]` / `[H]` / `[?]`. `num` is a leg's number, `title` the hover. */
export function platformMarkInner(mk, { num = '', title = '' } = {}) {
  if (!mk.logo) return escapeHtml(`[${mk.letter}${num}]`)
  const n = num ? `<span class="hs-plat-leg">${escapeHtml(num)}</span>` : ''
  return `<span class="hs-plat-box" style="display:inline-flex;align-items:center;justify-content:center;width:${logoBoxPx()}px">${platformLogoSvg(mk.key, { title })}</span>${n}`
}

// the badge spacing (.hs-mc-badge-img's 2px) is the only thing outside the box
const LOGO_STYLE = 'display:inline-flex;align-items:center;vertical-align:middle;margin-right:2px'
const LETTER_STYLE = 'font-size:13px;margin-right:3px;font-weight:700;vertical-align:middle'

// The mark span every chat/event row wears. `host` is the page's platform
// ('twitch'|'kick'|'yt'): with the platform-badges setting off, only the page's
// OWN platform's mark is hidden (documented rule, same for every platform).
// `leg` is the channel's number in a tab that reads two or more channels of this platform ([T2]); it always shows,
// whatever the platform-badges setting says (the number is what tells the channels apart), and `title` is its hover text.
export function platformMarkHtml(platform, { enabled = true, host = '', leg = '', title = '' } = {}) {
  const mk = platformMark(platform)
  if (!enabled && !leg && mk.key === platformMark(host).key) return ''
  const tip = title ? ` title="${escapeHtml(title)}"` : ''
  if (mk.logo) {
    // the hover is the platform's name unless the caller says more (a leg's channel)
    const hover = ` title="${escapeHtml(title || platformLogoName(mk.key))}"`
    // a logo: its own colours, in the one equal-width box that holds its clear space
    return `<span class="hs-mc-platform-badge hs-mc-pb-${escapeHtml(mk.cls)} hs-mc-plat-logo" data-mark="${escapeHtml(`[${mk.letter}${leg}]`)}"${hover} style="${LOGO_STYLE}">${platformMarkInner(mk, { num: leg, title })}</span>`
  }
  return `<span class="hs-mc-platform-badge hs-mc-pb-${escapeHtml(mk.cls)}"${tip} style="${LETTER_STYLE};color:${escapeHtml(mk.color)}">${platformMarkInner(mk, { num: leg })}</span>`
}

/** The one DOM patch for "this row's mark is now that platform's": the mark span's class, style and inside (the simulcast fold's [H], a corrected tag). */
export function platformMarkPatch(pb, platform) {
  const mk = platformMark(platform)
  pb.className = `hs-mc-platform-badge hs-mc-pb-${mk.cls}${mk.logo ? ' hs-mc-plat-logo' : ''}`
  pb.style.cssText = mk.logo ? LOGO_STYLE : `${LETTER_STYLE};color:${mk.color}`
  if (mk.logo) {
    pb.dataset.mark = mk.label
    pb.innerHTML = platformMarkInner(mk)
  } else {
    delete pb.dataset.mark
    pb.textContent = mk.label
  }
}
