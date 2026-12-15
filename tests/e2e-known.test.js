/**
 * The nightly's dated known-issue list (scripts/e2e/known.ts): a finding whose cause is known and
 * waits on a decision is said and not counted on the runner, until its date, and never on a desk.
 * 12-15: the kick style share (parked dock branch) and a kick click timeout turned the night red
 * beside the one finding that was real.
 */
import { expect, test } from 'bun:test'
import { KNOWN, knownIssue, utcDay } from '../scripts/e2e/known.ts'

const S25 = 's25 rows: every drawn row read on three sites'
const S16 = 's16 channels added and removed from the panel'
const STYLE = 'kick: working out styles takes under 25% of the main thread while chat flows: 85%'
const CLICK = 'kick the same channel again is refused, one tab: threw: click: Timeout 10000ms exceeded.'
const DAY = '2026-12-16'

test('the two kick findings of 12-15 are known on the runner, in their own scenarios only', () => {
  expect(knownIssue(S25, STYLE, true, DAY)?.until).toBe('2026-12-29')
  expect(knownIssue(S16, CLICK, true, DAY)?.until).toBe('2026-12-29')
  expect(knownIssue(S16, STYLE, true, DAY)).toBe(null)
  expect(knownIssue('s2 kick chain', CLICK, true, DAY)).toBe(null)
})

test('the same check on twitch or youtube counts, and so does a kick finding that is not the known one', () => {
  expect(knownIssue(S25, STYLE.replace('kick', 'twitch'), true, DAY)).toBe(null)
  expect(knownIssue(S25, STYLE.replace('kick', 'youtube'), true, DAY)).toBe(null)
  expect(knownIssue(S25, 'kick: text hygiene', true, DAY)).toBe(null)
  expect(knownIssue(S16, 'kick the same channel again is refused, one tab: two tabs', true, DAY)).toBe(null)
})

test('on a desk everything counts', () => {
  expect(knownIssue(S25, STYLE, false, DAY)).toBe(null)
  expect(knownIssue(S16, CLICK, false, DAY)).toBe(null)
})

test('an entry is a loan: its last day still holds, the day after counts again', () => {
  expect(knownIssue(S25, STYLE, true, '2026-12-29')).not.toBe(null)
  expect(knownIssue(S25, STYLE, true, '2026-12-30')).toBe(null)
  expect(knownIssue(S16, CLICK, true, '2027-01-01')).toBe(null)
})

test('no entry is a mute: a real date, at most 45 days out, and a reason', () => {
  const today = Date.parse(`${utcDay()}T00:00:00Z`)
  for (const k of KNOWN) {
    expect(k.until).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    const until = Date.parse(`${k.until}T00:00:00Z`)
    expect(Number.isFinite(until)).toBe(true)
    expect((until - today) / 86_400_000).toBeLessThanOrEqual(45)
    expect(k.why.length).toBeGreaterThan(20)
  }
})

test('utcDay reads the utc date', () => {
  expect(utcDay(new Date('2026-12-15T23:59:59Z'))).toBe('2026-12-15')
  expect(utcDay(new Date('2026-12-16T00:00:01Z'))).toBe('2026-12-16')
})
