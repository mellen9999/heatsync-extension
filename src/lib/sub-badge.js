/**
 * sub-badge.js — the one mark a heatsync plus member wears before their name: heatsync's own logo (the flame
 * inside the globe), with a 1px square ring that says how long they have been subbed.
 *
 * Who wears it, and the months, are not decided here: `since` is `plus_since`, present only while the member is
 * entitled, and months come from plusTenureMonths (lib/plus-tenure.js, the site's file). This file only draws.
 *
 * Both drawings (a string for innerHTML rows, an element for native chat) read one style, one title, one picture.
 * The picture sits on a black tile, so it reads the same on the overlay's dark ground and on twitch's light theme
 * (a yellow ring on white is no ring at all). Styles are inline so the badge looks the same in the overlay and on
 * twitch's and kick's own rows, with no stylesheet of ours there.
 *
 * Needs, in scope: plusTenureMonths (lib/plus-tenure.js), t (browser-api.js), rawApi (browser-api.js), escapeHtml.
 *
 * @module lib/sub-badge
 */

const SUB_BADGE_1X = 'heatsync_logo_18.webp'
const SUB_BADGE_4X = 'heatsync_logo_72.webp'

/**
 * The ring colour for months subbed ('' = no ring). ANSI colours only.
 * Same function the site's lib/plus-tenure.js carries: when scripts/sync-paint-compiler.sh brings that file over,
 * delete this one and the mirror's takes its place (same bundle scope, same name).
 */
export function subBadgeRing(months) {
  const m = Number(months) || 0
  if (m >= 24) return '#ff00ff'
  if (m >= 12) return '#ffff00'
  if (m >= 6) return '#00ff00'
  if (m >= 3) return '#00ffff'
  return ''
}

/** Hover words: "heatsync sub · new" under a month, "· 1 month", "· 14 months", in the viewer's language. */
export function subBadgeTitle(months) {
  const m = Number(months) || 0
  if (m < 1) return t('mc_sub_badge_new')
  if (m === 1) return t('mc_sub_badge_one')
  return t('mc_sub_badge_n', [m])
}

/** The inline style of the badge: badge size, a black tile under the picture, the ring as a square 1px outline. */
function subBadgeStyle(months) {
  const ring = subBadgeRing(months)
  return (
    'display:inline;width:var(--hs-badge-img,18px);height:var(--hs-badge-img,18px);vertical-align:text-bottom;' +
    `margin:0 3px 0 1px;background:#000;border-radius:0;cursor:default${ring ? `;box-shadow:0 0 0 1px ${ring}` : ''}`
  )
}

function subBadgeUrl(file) {
  try {
    return rawApi?.runtime?.getURL?.(file) || ''
  } catch (_) {
    return ''
  }
}

/** The badge as HTML for an active member's `since`; '' when `since` is empty (not a member) or the picture has no address. */
export function subBadgeHtml(since) {
  if (!since) return ''
  const u1 = subBadgeUrl(SUB_BADGE_1X)
  const u4 = subBadgeUrl(SUB_BADGE_4X)
  if (!u1 || !u4) return ''
  const m = plusTenureMonths(since)
  const title = escapeHtml(subBadgeTitle(m))
  return `<img class="hs-sub-badge" src="${escapeHtml(u1)}" srcset="${escapeHtml(u1)} 1x, ${escapeHtml(u4)} 4x" alt="" width="18" height="18" title="${title}" aria-label="${title}" style="${subBadgeStyle(m)}" decoding="async">`
}

/** The same badge as an element (safe setters, no markup), null when there is none to draw. */
export function buildSubBadge(since) {
  if (!since) return null
  const u1 = subBadgeUrl(SUB_BADGE_1X)
  const u4 = subBadgeUrl(SUB_BADGE_4X)
  if (!u1 || !u4) return null
  const m = plusTenureMonths(since)
  const title = subBadgeTitle(m)
  const img = document.createElement('img')
  img.className = 'hs-sub-badge'
  img.src = u1
  img.srcset = `${u1} 1x, ${u4} 4x`
  img.alt = ''
  img.width = 18
  img.height = 18
  img.title = title
  img.setAttribute('aria-label', title)
  img.decoding = 'async'
  img.style.cssText = subBadgeStyle(m)
  return img
}
