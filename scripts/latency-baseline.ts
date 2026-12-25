/**
 * Writes the two files the latency bench judges against, from runs it recorded.
 *
 *   bun scripts/latency-ext.ts --json /tmp/a.json; bun scripts/latency-ext.ts --browser firefox --json /tmp/b.json   (3 times each is better)
 *   bun scripts/latency-baseline.ts /tmp/a.json /tmp/b.json ...
 *
 * latency-counts.json  per push: the most any run's LEAST count reached, plus room (half again, and a little over).
 * latency-budget.json  nightly: the median of the runs' medians per browser, platform and action, with headroom.
 * Run it on a quiet box, read the diff, commit it. Never run it to make a red nightly green: a drift is a finding.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Row } from './lib/latency-judge'

const files = process.argv.slice(2)
if (!files.length) {
  console.error('usage: bun scripts/latency-baseline.ts run.json [run.json ...]')
  process.exit(2)
}
const rows: Row[] = files.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')) as Row[])
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}
const nums = (xs: Array<number | undefined>) => xs.filter((x): x is number => typeof x === 'number')
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d

const groups = new Map<string, Row[]>()
for (const r of rows) {
  if (r.p50 === undefined) continue
  const k = `${r.browser}.${r.platform}.${r.id}`
  groups.set(k, [...(groups.get(k) ?? []), r])
}

const baselines: Record<string, { p50: number; p95: number }> = {}
const counts: Record<string, Record<string, number>> = {}
for (const [k, rs] of [...groups].sort()) {
  baselines[k] = { p50: round(median(nums(rs.map((r) => r.p50)))), p95: round(median(nums(rs.map((r) => r.p95))) || 0) }
  if (!k.startsWith('chromium.')) continue
  const key = k.slice('chromium.'.length)
  const lim: Record<string, number> = {}
  const frames = rs[0].kind === 'frames'
  for (const m of ['style', 'layout'] as const) {
    const v = nums(rs.map((r) => r[m]))
    if (v.length) lim[m] = frames ? round(Math.max(...v) * 1.5 + 0.3) : Math.ceil(Math.max(...v) * 1.5) + 1
  }
  const mut = nums(rs.map((r) => r.mut))
  if (mut.length) lim.mut = Math.ceil(Math.max(...mut) * 1.5) + 10
  const long = nums(rs.map((r) => r.long))
  if (long.length) lim.long = Math.max(...long) + 1
  counts[key] = lim
}

const dir = import.meta.dir
const budget = {
  note: 'ms from input to the frame that shows the result (frames kind: the gap between frames), the median of the recorded runs on a quiet box. nightly only, a drift is a warning, never a release gate. re-record with scripts/latency-baseline.ts',
  headroom: 0.5,
  floorMs: 15,
  baselines,
}
writeFileSync(join(dir, 'latency-budget.json'), `${JSON.stringify(budget, null, 2)}\n`)
writeFileSync(join(dir, 'latency-counts.json'), `${JSON.stringify(counts, null, 2)}\n`)
console.log(`${Object.keys(baselines).length} baselines, ${Object.keys(counts).length} count limits from ${files.length} files`)
