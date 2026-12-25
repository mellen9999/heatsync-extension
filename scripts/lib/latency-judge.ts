/**
 * The pure half of the latency bench: turning repetitions into one row, and judging rows against the two files
 * (latency-counts.json: per push, counts; latency-budget.json: nightly, ms). No browser, no clock, so
 * tests/latency-judge.test.js drives every edge.
 *
 * The rule both halves follow is a-timing-budget-measures-the-code-not-the-box: load, a GC pause and a neighbour on
 * the runner only ever ADD time, so the number that belongs to the code is the least of several runs. A count is
 * judged by its minimum; a time by its median against a baseline that already carries headroom, and only ever
 * reported (a drift), never a release gate.
 */
import type { Action, Sample } from './latency-actions'

export interface Row {
  browser: string
  platform: string
  id: string
  kind: Action['kind']
  reps: number
  errs: number
  err?: string
  /** ms: input to frame (latency), or the gap between frames (frames) */
  p50?: number
  p95?: number
  min?: number
  max?: number
  /** frames kind: how many frames, and how many took over 33ms */
  frames?: number
  dropped?: number
  /** least over the repetitions of what the action cost: the number that is the code's own */
  style?: number
  layout?: number
  mut?: number
  long?: number
  /** a drag's release: input (button up) to the frame with the new width */
  releaseP50?: number
}

/** nearest-rank percentile of a sorted copy */
export function pct(xs: number[], q: number): number | undefined {
  if (!xs.length) return undefined
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(s.length * q) - 1))]
}

const least = (xs: Array<number | undefined>): number | undefined => {
  const v = xs.filter((x): x is number => typeof x === 'number')
  return v.length ? Math.min(...v) : undefined
}

const DROPPED_MS = 33

export function summarise(browser: string, platform: string, a: Pick<Action, 'id' | 'kind'>, got: Sample[]): Row {
  const ok = got.filter((s) => !s.err)
  const row: Row = { browser, platform, id: a.id, kind: a.kind, reps: got.length, errs: got.length - ok.length, err: got.find((s) => s.err)?.err }
  if (a.kind === 'latency') {
    const ms = ok.map((s) => s.ms).filter((x): x is number => typeof x === 'number')
    Object.assign(row, { p50: pct(ms, 0.5), p95: pct(ms, 0.95), min: ms.length ? Math.min(...ms) : undefined, max: ms.length ? Math.max(...ms) : undefined })
  } else {
    // every frame of every repetition in one pile: a drag is judged by the frames it painted
    const gaps = ok.flatMap((s) => s.gaps ?? [])
    Object.assign(row, {
      p50: pct(gaps, 0.5),
      p95: pct(gaps, 0.95),
      min: gaps.length ? Math.min(...gaps) : undefined,
      max: gaps.length ? Math.max(...gaps) : undefined,
      frames: gaps.length,
      dropped: gaps.filter((g) => g > DROPPED_MS).length,
    })
    const rel = ok.map((s) => s.releaseMs).filter((x): x is number => typeof x === 'number')
    if (rel.length) row.releaseP50 = pct(rel, 0.5)
  }
  row.style = least(ok.map((s) => s.style))
  row.layout = least(ok.map((s) => s.layout))
  row.mut = least(ok.map((s) => s.mut))
  row.long = least(ok.map((s) => s.long))
  return row
}

export interface CountLimit {
  style?: number
  layout?: number
  mut?: number
  long?: number
}

/** Rows over their counts, as lines to print. A row with no limit is unjudged, and said so by the caller's table. */
export function judgeCounts(rows: Row[], limits: Record<string, CountLimit>): string[] {
  const over: string[] = []
  for (const r of rows) {
    if (r.browser !== 'chromium') continue
    const lim = limits[`${r.platform}.${r.id}`]
    if (!lim) {
      over.push(`${r.platform}.${r.id}: no entry in latency-counts.json (a new action needs its counts)`)
      continue
    }
    for (const k of ['style', 'layout', 'mut', 'long'] as const) {
      const have = r[k]
      const max = lim[k]
      if (max === undefined) continue
      if (have === undefined) over.push(`${r.platform}.${r.id}: ${k} was not measured`)
      else if (have > max) over.push(`${r.platform}.${r.id}: ${k} ${have} > ${max}${r.kind === 'frames' && (k === 'style' || k === 'layout') ? ' per frame' : ''}`)
    }
  }
  return over
}

export interface Baseline {
  p50: number
  p95?: number
}
export interface Budget {
  /** how far over its baseline a median may sit before it is called a drift: 0.5 = 50% */
  headroom: number
  /** and never less than this many ms over (a handful of ms is the lab's own spread) */
  floorMs: number
  baselines: Record<string, Baseline>
}

export const keyOf = (r: Pick<Row, 'browser' | 'platform' | 'id'>) => `${r.browser}.${r.platform}.${r.id}`

/** The medians that drifted, and a table for the run's summary page. A row with no baseline is `new`, never a drift. */
export function judgeDrift(rows: Row[], budget: Budget): { drift: string[]; lines: string[] } {
  const drift: string[] = []
  const lines = ['### overlay latency (ms, median of the repetitions; frames rows are the gap between frames)', '', '| action | now | baseline | limit | |', '| --- | ---: | ---: | ---: | --- |']
  for (const r of rows) {
    const now = r.p50
    const base = budget.baselines[keyOf(r)]
    if (now === undefined) {
      lines.push(`| ${keyOf(r)} | not measured | | | ${r.err ?? ''} |`)
      continue
    }
    if (!base) {
      lines.push(`| ${keyOf(r)} | ${now.toFixed(1)} | | | new |`)
      continue
    }
    const limit = Math.max(base.p50 * (1 + budget.headroom), base.p50 + budget.floorMs)
    const over = now > limit
    if (over) drift.push(`${keyOf(r)}: median ${now.toFixed(1)}ms, baseline ${base.p50}ms, limit ${limit.toFixed(1)}ms`)
    lines.push(`| ${keyOf(r)} | ${now.toFixed(1)} | ${base.p50} | ${limit.toFixed(1)} | ${over ? 'DRIFT' : ''} |`)
  }
  return { drift, lines }
}
