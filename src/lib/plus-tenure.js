/**
 * plus-tenure.js — how long someone has been on HeatSync Plus.
 *
 * The facts behind the sub badge (the heatsync logo beside an ACTIVE Plus
 * member's name): whole months on plus, the art step those months earn (and
 * which steps move), and the English hover words. The badge itself is drawn by each surface; this
 * file is only the rules, so the site, the server pages and the extension
 * agree on them.
 *
 * Data source: `plus_since` (users.plus_first_subscribed_at), which the server
 * exposes ONLY while the user is currently entitled (see server/routes/
 * profiles.ts + /api/auth/me). A null `since` means "not an active Plus member"
 * → no badge. Inputs are date/number coerced, so the output needs no escaping.
 *
 * @module utils/plus-tenure
 */

const MONTH_MS = 2629746000 // average gregorian month (365.2425/12 days)

/** Whole months a member has been on Plus, from their first-subscribed date. */
export function plusTenureMonths(since) {
  if (!since) return 0
  const t = since instanceof Date ? since.getTime() : Date.parse(since)
  if (!Number.isFinite(t)) return 0
  return Math.max(0, Math.floor((Date.now() - t) / MONTH_MS))
}

/** The sub badge's art steps, in whole months on plus: 10 years of them, 120 the ultimate. A name wears the highest step at or under its months. */
export const SUB_BADGE_TIERS = [0, 1, 2, 3, 6, 9, 12, 18, 24, 36, 48, 60, 72, 84, 96, 108, 120]
/** From this tier up (5 years) the art moves. */
export const SUB_BADGE_MOVING_FROM = 60
export function subBadgeTier(months) { const m = Math.max(0, Math.floor(Number(months) || 0)); let t = 0; for (const s of SUB_BADGE_TIERS) if (m >= s) t = s; return t }

/** Hover text, no middot. "3 years on heatsync plus" / "heatsync plus member". */
export function plusTenureTitle(months) {
  const m = Number(months) || 0
  if (m < 1) return 'heatsync plus member'
  if (m < 12) return `${m} month${m === 1 ? '' : 's'} on heatsync plus`
  const y = Math.floor(m / 12), r = m % 12
  const yr = `${y} year${y === 1 ? '' : 's'}`
  return r > 0 ? `${yr} ${r}mo on heatsync plus` : `${yr} on heatsync plus`
}
