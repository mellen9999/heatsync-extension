/**
 * sub-badge.js — the one mark a heatsync plus member wears before their name: a small tile of heatsync's logo
 * (the flame inside the globe) whose colours and motion are the step they have reached, new through ten years.
 *
 * Who wears it, and the months, are not decided here: `since` is `plus_since`, present only while the member is
 * entitled, and months come from plusTenureMonths (lib/plus-tenure.js, the site's file). This file only draws.
 *
 * The art is the site's, on its own host (heatsync.org/assets/badges/sub/), never bundled: one png pair per step
 * (18px and 36px for hi-dpi), and for the steps from SUB_BADGE_MOVING_FROM months a webp pair that moves. Each tile
 * carries its own black ground, so it reads the same on the overlay's dark ground and on twitch's light chat. The
 * markup is a <picture>: the moving file is offered only to a viewer who has not asked for reduced motion, so the
 * choice follows the system setting with no script. Built with DOM setters; the overlay's row markup is the same
 * element's outerHTML, so there is one drawing and one set of words.
 *
 * Needs, in scope: plusTenureMonths (lib/plus-tenure.js), t and CONFIG (browser-api.js, config.js).
 *
 * @module lib/sub-badge
 */

/** The steps, in months: new, then 1 2 3 6 9 months, years 1 1.5 2 3 4 5 6 7 8 9 10 (the ultimate, the last). The site holds the same table. */
export const SUB_BADGE_TIERS = [0, 1, 2, 3, 6, 9, 12, 18, 24, 36, 48, 60, 72, 84, 96, 108, 120]
/** From this many months the step's art moves. */
export const SUB_BADGE_MOVING_FROM = 60

/** The step a member has reached: the largest in SUB_BADGE_TIERS that their months cover (0 for anything that is not a number of months). */
export function subBadgeTier(months) {
  const m = Math.max(0, Math.floor(Number(months) || 0))
  let t = 0
  for (const s of SUB_BADGE_TIERS) if (m >= s) t = s
  return t
}

/** Hover words, the site's own: "heatsync plus member" under a month, "7 months on heatsync plus", "1 year 3mo on heatsync plus", in the viewer's language. */
export function subBadgeTitle(months) {
  const m = Math.max(0, Math.floor(Number(months) || 0))
  if (m < 1) return t('mc_sub_badge_member')
  if (m < 12) return t(m === 1 ? 'mc_sub_badge_month_one' : 'mc_sub_badge_month_many', [m])
  const y = Math.floor(m / 12)
  const r = m % 12
  if (r > 0) return t(y === 1 ? 'mc_sub_badge_year_month_one' : 'mc_sub_badge_year_month_many', [y, r])
  return t(y === 1 ? 'mc_sub_badge_year_one' : 'mc_sub_badge_year_many', [y])
}

/** The address of a step's picture: size 18 or 36, ext png (every step) or webp (moving steps only). */
export function subBadgeUrl(tier, size, ext) {
  return `${CONFIG.API_URL}/assets/badges/sub/sub-${String(tier).padStart(3, '0')}-${size}.${ext}`
}

const SUB_BADGE_STYLE =
  'display:inline;width:var(--hs-badge-img,18px);height:var(--hs-badge-img,18px);vertical-align:text-bottom;margin:0 3px 0 1px;border-radius:0;cursor:default'

/** The badge as an element for an active member's `since`, null when `since` is empty (not a member). */
export function buildSubBadge(since) {
  if (!since) return null
  const months = plusTenureMonths(since)
  const tier = subBadgeTier(months)
  const title = subBadgeTitle(months)
  const pic = document.createElement('picture')
  pic.className = 'hs-sub-badge'
  if (tier >= SUB_BADGE_MOVING_FROM) {
    const moving = document.createElement('source')
    moving.media = '(prefers-reduced-motion: no-preference)'
    moving.type = 'image/webp'
    moving.srcset = `${subBadgeUrl(tier, 18, 'webp')} 1x, ${subBadgeUrl(tier, 36, 'webp')} 2x`
    pic.appendChild(moving)
  }
  const img = document.createElement('img')
  img.src = subBadgeUrl(tier, 18, 'png')
  img.srcset = `${subBadgeUrl(tier, 18, 'png')} 1x, ${subBadgeUrl(tier, 36, 'png')} 2x`
  img.alt = ''
  img.width = 18
  img.height = 18
  img.title = title
  img.setAttribute('aria-label', title)
  img.decoding = 'async'
  img.style.cssText = SUB_BADGE_STYLE
  pic.appendChild(img)
  return pic
}

/** The same badge as markup for a row that is drawn from a string ('' when there is none). */
export function subBadgeHtml(since) {
  return buildSubBadge(since)?.outerHTML ?? ''
}
