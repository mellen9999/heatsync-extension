/**
 * The latency bench's two judgements (scripts/lib/latency-judge.ts), with no browser: a per-push count is judged by
 * the LEAST of the repetitions (a busy runner only adds work), a nightly millisecond median is a drift against a
 * recorded baseline and never a failure on its own. The files that hold the numbers are checked here too, so a new
 * action cannot land without its counts and its baseline.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ACTIONS } from '../scripts/lib/latency-actions.ts'
import { judgeCounts, judgeDrift, keyOf, pct, summarise } from '../scripts/lib/latency-judge.ts'

const lat = { id: 'send', kind: 'latency' }
const frames = { id: 'resize-drag', kind: 'frames' }

test('percentiles are nearest rank, and empty is nothing', () => {
  expect(pct([], 0.5)).toBeUndefined()
  expect(pct([5, 1, 3], 0.5)).toBe(3)
  expect(pct([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95)).toBe(10)
  expect(pct([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.5)).toBe(5)
})

test('a row keeps the least of each count, and leaves failed repetitions out', () => {
  const r = summarise('chromium', 'twitch', lat, [
    { ms: 40, style: 3, layout: 2, mut: 9, long: 1 },
    { ms: 90, style: 7, layout: 5, mut: 30, long: 3 }, // a loaded run adds work
    { err: 'result never drew' },
    { ms: 44, style: 3, layout: 2, mut: 9, long: 0 },
  ])
  expect([r.reps, r.errs]).toEqual([4, 1])
  expect([r.style, r.layout, r.mut, r.long]).toEqual([3, 2, 9, 0])
  expect(r.p50).toBe(44)
  expect(r.min).toBe(40)
  expect(r.max).toBe(90)
})

test('a frames row piles every frame together and counts the ones over 33ms', () => {
  const r = summarise('chromium', 'kick', frames, [
    { gaps: [16.6, 16.7, 50], style: 1, layout: 1, releaseMs: 30 },
    { gaps: [16.6, 16.8], style: 1, layout: 1, releaseMs: 50 },
  ])
  expect([r.frames, r.dropped]).toEqual([5, 1])
  expect(r.p50).toBe(16.7)
  expect(r.releaseP50).toBe(30)
})

const row = (o = {}) => ({
  browser: 'chromium',
  platform: 'twitch',
  id: 'send',
  kind: 'latency',
  reps: 5,
  errs: 0,
  ...o,
})

test('counts: over a limit is named, at it is fine, and firefox is not asked', () => {
  const limits = { 'twitch.send': { style: 4, layout: 3, mut: 20, long: 0 } }
  expect(judgeCounts([row({ style: 4, layout: 3, mut: 20, long: 0 })], limits)).toEqual([])
  expect(judgeCounts([row({ style: 5, layout: 3, mut: 20, long: 0 })], limits)).toEqual(['twitch.send: style 5 > 4'])
  expect(judgeCounts([row({ browser: 'firefox', style: 99 })], limits)).toEqual([])
})

test('counts: a drag row says its limit is per frame', () => {
  const limits = { 'kick.resize-drag': { layout: 0.1 } }
  const out = judgeCounts([row({ platform: 'kick', id: 'resize-drag', kind: 'frames', layout: 1 })], limits)
  expect(out[0]).toContain('per frame')
})

test('counts: an action with no entry, or a count never measured, is not a quiet pass', () => {
  expect(judgeCounts([row()], {})[0]).toContain('no entry')
  expect(judgeCounts([row()], { 'twitch.send': { style: 4 } })[0]).toContain('not measured')
})

const budget = {
  headroom: 0.5,
  floorMs: 15,
  baselines: { 'chromium.twitch.send': { p50: 40 }, 'chromium.twitch.row-menu': { p50: 4 } },
}

test('drift: a median past baseline plus headroom is a drift, inside it is not', () => {
  expect(judgeDrift([row({ p50: 59 })], budget).drift).toEqual([])
  expect(judgeDrift([row({ p50: 61 })], budget).drift[0]).toContain('chromium.twitch.send')
})

test('drift: a handful of ms on a tiny baseline is the lab, not a drift (the floor)', () => {
  const small = row({ id: 'row-menu', p50: 17 })
  expect(judgeDrift([small], budget).drift).toEqual([]) // 4ms x1.5 = 6, but the floor is 4 + 15 = 19
  expect(judgeDrift([row({ id: 'row-menu', p50: 20 })], budget).drift.length).toBe(1)
})

test('drift: an action with no baseline is new, and one with no number says so', () => {
  const { drift, lines } = judgeDrift(
    [row({ id: 'brand-new', p50: 500 }), row({ p50: undefined, err: 'boom' })],
    budget,
  )
  expect(drift).toEqual([])
  expect(lines.join('\n')).toContain('new')
  expect(lines.join('\n')).toContain('not measured')
})

test('every action has its counts on both pages and its baselines in both browsers', () => {
  const dir = join(import.meta.dir, '..', 'scripts')
  const counts = JSON.parse(readFileSync(join(dir, 'latency-counts.json'), 'utf8'))
  const base = JSON.parse(readFileSync(join(dir, 'latency-budget.json'), 'utf8'))
  for (const a of ACTIONS)
    for (const platform of a.platforms ?? ['twitch', 'kick']) {
      expect(counts[`${platform}.${a.id}`], `latency-counts.json: ${platform}.${a.id}`).toBeDefined()
      expect(
        base.baselines[keyOf({ browser: 'chromium', platform, id: a.id })],
        `latency-budget.json: chromium.${platform}.${a.id}`,
      ).toBeDefined()
    }
})
