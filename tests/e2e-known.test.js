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
const S18 = 's18 the composer on kick: tab-complete, picker, local slash commands, two tabs'
const S18_CLICK =
  "\"7Cinema\" picked from the picker's search on page 1: in the input: threw: click: Timeout 5000ms exceeded.\nCall log:\n  - waiting for locator('#hs-mc-emote-btn')"
const S20 = 's20 chat list scroll: pause, new pill, tail, older rows, reload'
const S20_CLICK =
  "kick: the leg crashed: click: Timeout 15000ms exceeded.\nCall log:\n  - waiting for locator('#hs-mc-new-msgs')\n"
const S28 = 's28 the other settings, reset, export / import and the local slash commands'
const S28_MIX =
  'kick: the controls show the stored mix: threw: click: Timeout 10000ms exceeded. [tab xqc, page undefined, 0 controls]'
const S28_SET =
  'kick: /set from the composer: threw: click: Timeout 5000ms exceeded. [tab xqc, page undefined, 0 controls]'
const DAY = '2026-12-16'

test('the two kick findings of 12-15 are known on the runner, in their own scenarios only', () => {
  expect(knownIssue(S25, STYLE, true, DAY)?.until).toBe('2027-01-30')
  expect(knownIssue(S16, CLICK, true, DAY, 'sane')?.until).toBe('2027-01-30')
  expect(knownIssue(S16, STYLE, true, DAY)).toBe(null)
  expect(knownIssue('s2 kick chain', CLICK, true, DAY)).toBe(null)
})

test('the click timeouts s18, s20 and s28 saw on kick (12-14 to 12-16) are known, each in its own scenario', () => {
  expect(knownIssue(S18, S18_CLICK, true, DAY, 'sane')?.until).toBe('2027-01-30')
  expect(knownIssue(S20, S20_CLICK, true, DAY, 'sane')?.until).toBe('2027-01-30')
  expect(knownIssue(S28, S28_MIX, true, DAY, 'sane')?.until).toBe('2027-01-30')
  expect(knownIssue(S28, S28_SET, true, DAY, 'sane')?.until).toBe('2027-01-30')
  expect(knownIssue(S18, S18_CLICK, false, DAY)).toBe(null)
  expect(knownIssue(S20, S28_SET, true, DAY)).toBe(null)
  expect(knownIssue('s5 anything', S28_MIX, true, DAY)).toBe(null)
})

test('the kick click timeouts do not cover a wider failure: twitch, another check, a wrong wait, an answer that is not a click', () => {
  expect(
    knownIssue(
      's18 the composer on twitch: tab-complete, picker, local slash commands, two tabs',
      S18_CLICK,
      true,
      DAY,
    ),
  ).toBe(null)
  expect(knownIssue(S18, 'page 1\'s picker lists "7Cinema" first in recents: recents start []', true, DAY)).toBe(null)
  expect(knownIssue(S18, 'a pick: threw: locator: Timeout 5000ms exceeded', true, DAY)).toBe(null)
  expect(knownIssue(S20, 'twitch: the leg crashed: click: Timeout 15000ms exceeded.', true, DAY)).toBe(null)
  expect(knownIssue(S20, 'kick: the leg crashed: the page did not answer in 8s', true, DAY)).toBe(null)
  expect(knownIssue(S28, 'kick: the controls show the stored mix: 3 of 4', true, DAY)).toBe(null)
  expect(knownIssue(S28, 'twitch: /set from the composer: threw: click: Timeout 5000ms exceeded.', true, DAY)).toBe(
    null,
  )
  expect(knownIssue(S28, 'kick: reset clears the mix: threw: click: Timeout 5000ms exceeded.', true, DAY)).toBe(null)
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
  expect(knownIssue(S25, STYLE, true, '2027-01-30')).not.toBe(null)
  expect(knownIssue(S25, STYLE, true, '2027-02-01')).toBe(null)
  expect(knownIssue(S16, CLICK, true, '2027-02-02', 'sane')).toBe(null)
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

test('a click timeout is forgiven only beside a panel that was fine: a dead panel IS a click that never lands', () => {
  const clicks = [
    [S16, CLICK],
    [S18, S18_CLICK],
    [S20, S20_CLICK],
    [S28, S28_MIX],
    [S28, S28_SET],
  ]
  for (const [scn, what] of clicks) {
    expect(knownIssue(scn, what, true, DAY, 'sane')).not.toBe(null)
    // 12-17: the panel was 0px tall on every kick page and these six were called "the runner is slow"
    expect(knownIssue(scn, what, true, DAY, 'not')).toBe(null)
    // no box was read beside the click: no evidence, no forgiveness
    expect(knownIssue(scn, what, true, DAY, 'unknown')).toBe(null)
    expect(knownIssue(scn, what, true, DAY)).toBe(null)
  }
})

test('the entry that is not about a click does not ask for a panel', () => {
  expect(knownIssue(S25, STYLE, true, DAY)?.until).toBe('2027-01-30')
  expect(KNOWN.filter((k) => !k.needsPanel).map((k) => k.scenario.source)).toEqual(['^s25 '])
})
