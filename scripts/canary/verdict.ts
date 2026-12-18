/** What a canary run says: which checks count, and the one sentence for a person. Pure, no browser. */
import type { Host, Problem } from './landmarks'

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

/** the panel first (what a person loses), then the page's landmarks, then the smaller checks */
const WEIGHT = ['panel', 'panel position', 'top bar', 'rows', 'composer']
const byWeight = (a: Problem, b: Problem) => {
  const w = (p: Problem) => (WEIGHT.includes(p.check) ? WEIGHT.indexOf(p.check) : 2.5)
  return w(a) - w(b)
}

/** the sentence for the page: every red host in full, every other host in two words */
export function sentence(outs: Outcome[]): string {
  const parts = outs.map((o) => {
    if (o.status === 'fail') return `${o.host}: ${o.counted.map((p) => p.text).join('; ')} (${o.ran === 2 ? '2/2' : '1/1, no second look'})`
    if (o.status === 'skipped') return `${o.host} not checked: ${o.why}`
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
