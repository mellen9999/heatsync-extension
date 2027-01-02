/** What a canary run says: which checks count, and the one sentence for a person. Pure, no browser. */
import type { Host, Problem } from './landmarks'
import { plain } from './plain'

export type Outcome =
  | { host: Host; status: 'ok'; flaked: Problem[] }
  | { host: Host; status: 'fail'; counted: Problem[]; ran: number }
  | { host: Host; status: 'skipped'; why: string }
  /** the leg never wrote its answer: the install, the build or the browser died before the canary could say anything */
  | { host: Host; status: 'missing' }

/** a problem counts when the same check fails on the second look too; one that held the second time flaked */
export function decide(first: Problem[], again: Problem[] | null): { counted: Problem[]; flaked: Problem[] } {
  if (!again) return { counted: [...first].sort(byWeight), flaked: [] }
  const keys = new Set(again.map((p) => p.check))
  return { counted: first.filter((p) => keys.has(p.check)).sort(byWeight), flaked: first.filter((p) => !keys.has(p.check)) }
}

/**
 * Youtube's captcha wall (google.com/sorry) for the runner's datacenter ip: youtube refusing the
 * runner, not the extension (the nightly's rule, scripts/e2e/yt-wall.ts). On CI, a youtube host
 * whose every look ended on the wall is not checked, said out loud; on a desk it still counts.
 */
export const WALL_WHY = 'youtube walled this runner (google.com/sorry), not counted'
export function walledOut(host: Host, walls: boolean[], ci: boolean): Outcome | null {
  return ci && host === 'youtube' && walls.length > 0 && walls.every(Boolean) ? { host, status: 'skipped', why: WALL_WHY } : null
}

/** the panel first (what a person loses), then the page's landmarks, then the smaller checks */
const WEIGHT = ['panel', 'panel position', 'top bar', 'rows', 'composer']
const byWeight = (a: Problem, b: Problem) => {
  const w = (p: Problem) => (WEIGHT.includes(p.check) ? WEIGHT.indexOf(p.check) : 2.5)
  return w(a) - w(b)
}

/** the sentence for the page: every red host in full, every other host in two words */
export function sentence(outs: Outcome[]): string {
  const parts = outs.map((o) => {
    if (o.status === 'fail') return `${o.host}: ${o.counted.map((p) => plain(p.text, 160)).join('; ')} (${o.ran === 2 ? '2/2' : '1/1, no second look'})`
    if (o.status === 'skipped') return `${o.host} not checked: ${plain(o.why, 120)}`
    if (o.status === 'missing') return `${o.host} canary did not run`
    return `${o.host} ok`
  })
  return parts.join('; ')
}

/** the page's `reason` field is capped at 300 characters on the server: cut here, on a word, so the cut is ours */
export const REASON_MAX = 300
export function reasonOf(outs: Outcome[]): string {
  const line = sentence(outs).replace(/\s+/g, ' ').trim()
  return line.length <= REASON_MAX ? line : `${line.slice(0, REASON_MAX - 1).replace(/\s\S*$/, '')}…`
}

/**
 * Does this run page? A host that is red now pages unless the same host was red in the run before:
 * the same red does not ring again every half hour. `prev` is each host's leg conclusion in the
 * previous scheduled run that finished (success or failure), absent when there was none.
 */
export function pageable(outs: Outcome[], prev: Partial<Record<Host, string>>): { page: boolean; red: Host[]; repeats: Host[] } {
  const red = outs.filter((o) => o.status === 'fail' || o.status === 'missing').map((o) => o.host)
  const repeats = red.filter((h) => prev[h] === 'failure')
  return { page: red.some((h) => !repeats.includes(h)), red, repeats }
}

/** a committed skeleton older than this is a record of a page that has since moved on */
export const STALE_DAYS = 21
const DAY = 86_400_000
export const daysSince = (taken: string, at: number) => Math.floor((at - Date.parse(`${taken}T00:00:00Z`)) / DAY)

/**
 * The hosts whose committed skeleton turned stale between the run before (`prevAt`, ms) and now:
 * older than STALE_DAYS now, not yet at the run before. It happens once per skeleton, on the first
 * run after the day it crosses, so a skeleton nobody refreshes pages once and then stays quiet
 * (the summary keeps saying it). No run before (`prevAt` null: the lookup failed, or the first
 * run) is no crossing: a missed lookup must never turn into a page every half hour.
 */
export function staleCrossed(taken: Partial<Record<Host, string>>, now: number, prevAt: number | null): { host: Host; days: number }[] {
  if (prevAt === null) return []
  const out: { host: Host; days: number }[] = []
  for (const [host, t] of Object.entries(taken) as [Host, string][]) {
    const days = daysSince(t, now)
    if (days > STALE_DAYS && daysSince(t, prevAt) <= STALE_DAYS) out.push({ host, days })
  }
  return out
}

/** the page's words for a stale record: what is old and the one command that refreshes it */
export function staleReason(list: { host: Host; days: number }[]): string {
  return `${list.map((x) => `${x.host} skeleton is ${x.days} days old`).join(', ')}: run bun scripts/canary/snapshot.ts`
}
