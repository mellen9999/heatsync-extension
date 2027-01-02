/**
 * The end of a canary run (scripts/canary): what a host's page looks like against the committed
 * skeleton, what the run's legs say together, and whether that pages. All pure, on records.
 */
import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { diffSkeletons } from '../scripts/canary/diff.ts'
import { prevByHost, readLeg, takenOf } from '../scripts/canary/page.ts'
import { pageable, reasonOf, staleCrossed, staleReason, walledOut } from '../scripts/canary/verdict.ts'

const fix = (f) => JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', 'host', f), 'utf8'))
const P = (check, text = check) => ({ check, text })
const red = (host) => ({ host, status: 'fail', ran: 2, counted: [P('panel', 'panel 340x0 off screen')] })
const ok = (host) => ({ host, status: 'ok', flaked: [] })

describe('what moved on the page', () => {
  test('the same page: nothing', () => {
    expect(diffSkeletons(fix('kick.skeleton.json'), fix('kick.skeleton.json'))).toEqual([])
  })

  test('a class that came onto a landmark is a warning that names it', () => {
    const live = fix('kick.skeleton.json')
    const bar = live.nodes[live.landmarks.topBar.find((i) => live.nodes[i].tag === 'header')]
    bar.cls.push('navbar')
    const m = diffSkeletons(fix('kick.skeleton.json'), live)
    expect(m.map((x) => x.text)).toContain('kick topBar: class +navbar')
    expect(m.every((x) => x.level === 'warning')).toBe(true)
  })

  test('a new node above a landmark is said, with its size', () => {
    const was = fix('kick.skeleton.json')
    const live = fix('kick.skeleton.json')
    // the page wrapper is a new ancestor of the sidebar in the live copy
    const wrap = live.nodes.length
    live.nodes.push({
      i: wrap,
      parent: null,
      tag: 'section',
      id: '',
      cls: ['x'],
      pos: 'static',
      pe: 'auto',
      vis: 'visible',
      box: [0, 0, 1600, 900],
      hit: true,
    })
    const side = live.nodes[live.landmarks.sidebar[0]]
    side.parent = wrap
    expect(diffSkeletons(was, live).map((x) => x.text)).toContain(
      `kick sidebar: new ancestor section.x 1600x900 (above ${'div#sidebar-wrapper.flex.w-(--sidebar-expanded-width).shrink-0'})`,
    )
  })

  test('a new node ahead of the top bar is a warning (the shape both 12-17 breaks had)', () => {
    const m = diffSkeletons(fix('broken/kick-1217-wrapper.skeleton.json'), fix('broken/kick-1217-blur.skeleton.json'))
    expect(
      m
        .map((x) => x.text)
        .some(
          (t) =>
            t.startsWith('kick top bar candidate div.pointer-events-none.progressive-blur') &&
            t.endsWith('1600x116 is new'),
        ),
    ).toBe(true)
  })

  test('noise from the hidden twins and the ad players is not said', () => {
    const live = fix('kick.skeleton.json')
    for (const i of live.landmarks.video) live.nodes[i].cls.push('ad')
    expect(diffSkeletons(fix('kick.skeleton.json'), live)).toEqual([])
  })
})

describe('a run, said once', () => {
  test('the sentence is cut at 300 characters, on a word, with a mark', () => {
    const long = {
      host: 'kick',
      status: 'fail',
      ran: 2,
      counted: ['panel', 'top bar', 'rows', 'composer'].map((c) => P(c, `${c} ${'word '.repeat(30)}`)),
    }
    const r = reasonOf([long, ok('twitch')])
    expect(r.length).toBeLessThanOrEqual(300)
    expect(r.endsWith('…')).toBe(true)
  })

  test('a red host pages; the same host red in the run before does not ring again', () => {
    expect(pageable([red('kick'), ok('twitch'), ok('youtube')], {})).toEqual({ page: true, red: ['kick'], repeats: [] })
    expect(pageable([red('kick'), ok('twitch'), ok('youtube')], { kick: 'failure' })).toEqual({
      page: false,
      red: ['kick'],
      repeats: ['kick'],
    })
  })

  test('a second host going red pages even while the first is a repeat', () => {
    const v = pageable([red('kick'), red('twitch'), ok('youtube')], { kick: 'failure', twitch: 'success' })
    expect(v.page).toBe(true)
    expect(v.repeats).toEqual(['kick'])
  })

  test('a leg that never wrote its answer is red, said in words, and pages like the rest', () => {
    const outs = [{ host: 'kick', status: 'missing' }, ok('twitch'), ok('youtube')]
    expect(reasonOf(outs)).toBe('kick canary did not run; twitch ok; youtube ok')
    expect(pageable(outs, {}).page).toBe(true)
  })

  test('green and "not checked" page nobody', () => {
    const outs = [
      ok('kick'),
      ok('twitch'),
      { host: 'youtube', status: 'skipped', why: 'no live page from this address' },
    ]
    expect(pageable(outs, { kick: 'failure' })).toEqual({ page: false, red: [], repeats: [] })
    expect(reasonOf(outs)).toBe('kick ok; twitch ok; youtube not checked: no live page from this address')
  })
})

describe('reading the legs', () => {
  test('a leg is read from its artifact; a missing or broken one is "missing"', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hs-canary-test-'))
    try {
      mkdirSync(join(dir, 'canary-kick'))
      writeFileSync(join(dir, 'canary-kick', 'canary.json'), JSON.stringify({ hosts: [red('kick')] }))
      mkdirSync(join(dir, 'canary-twitch'))
      writeFileSync(join(dir, 'canary-twitch', 'canary.json'), '{not json')
      expect(readLeg(dir, 'kick').status).toBe('fail')
      expect(readLeg(dir, 'twitch').status).toBe('missing')
      expect(readLeg(dir, 'youtube').status).toBe('missing')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("the previous run's jobs, by host", () => {
    expect(
      prevByHost([
        { name: 'canary (kick)', conclusion: 'failure' },
        { name: 'canary (twitch)', conclusion: 'success' },
        { name: 'report', conclusion: 'failure' },
        { name: 'canary (youtube)', conclusion: null },
      ]),
    ).toEqual({ kick: 'failure', twitch: 'success' })
  })
})

describe('a skeleton that grew old', () => {
  const at = (d) => Date.parse(`${d}T12:00:00Z`)
  const taken = { kick: '2026-12-18', twitch: '2026-12-18', youtube: '2026-12-18' }

  test('inside 21 days says nothing', () => {
    expect(staleCrossed(taken, at('2027-01-08'), at('2027-01-07'))).toEqual([])
  })
  test('the first run after the day it crosses pages, once', () => {
    expect(staleCrossed(taken, at('2027-01-09'), at('2027-01-08'))).toEqual([
      { host: 'kick', days: 22 },
      { host: 'twitch', days: 22 },
      { host: 'youtube', days: 22 },
    ])
    // the run after that one: already old at the run before, so the same record does not ring again
    expect(staleCrossed(taken, at('2027-01-09'), at('2027-01-09'))).toEqual([])
    expect(staleCrossed(taken, at('2027-02-20'), at('2027-02-19'))).toEqual([])
  })
  test('a refreshed host is quiet, an old one still crosses on its own day', () => {
    const t = { ...taken, kick: '2027-01-05' }
    expect(staleCrossed(t, at('2027-01-09'), at('2027-01-08')).map((x) => x.host)).toEqual(['twitch', 'youtube'])
  })
  test('no run before (lookup failed, first run) is never a page', () => {
    expect(staleCrossed(taken, at('2027-03-01'), null)).toEqual([])
  })
  test('the words name the host, the age and the one command', () => {
    expect(staleReason([{ host: 'kick', days: 22 }])).toBe(
      'kick skeleton is 22 days old: run bun scripts/canary/snapshot.ts',
    )
    expect(
      staleReason([
        { host: 'kick', days: 22 },
        { host: 'twitch', days: 22 },
      ]),
    ).toContain('kick skeleton is 22 days old, twitch skeleton is 22 days old')
  })
  test('the committed skeletons are read by host', () => {
    const t = takenOf(join(import.meta.dir, 'fixtures', 'host'))
    expect(Object.keys(t).sort()).toEqual(['kick', 'twitch', 'youtube'])
    for (const d of Object.values(t)) expect(d).toMatch(/^\d{4}-\d\d-\d\d$/)
  })
  test('the replay suite carries no date', () => {
    const src = readFileSync(join(import.meta.dir, 'host-skeleton-replays.test.js'), 'utf8')
    expect(src).not.toMatch(/Date\.now|new Date/)
  })
})

describe("youtube's captcha wall on the runner (01-02 10:12Z: youtube panel never mounted 2/2, both looks on google.com/sorry)", () => {
  test('on CI, every look walled: youtube is not checked, said out loud, and does not page', () => {
    const o = walledOut('youtube', [true, true], true)
    expect(o).toEqual({ host: 'youtube', status: 'skipped', why: expect.stringContaining('google.com/sorry') })
    expect(pageable([ok('kick'), ok('twitch'), o], {}).page).toBe(false)
    expect(walledOut('youtube', [true], true)?.status).toBe('skipped')
  })

  test('a look that got past the wall counts, a desk counts, and kick or twitch never is excused', () => {
    expect(walledOut('youtube', [true, false], true)).toBeNull()
    expect(walledOut('youtube', [false, true], true)).toBeNull()
    expect(walledOut('youtube', [], true)).toBeNull()
    expect(walledOut('youtube', [true, true], false)).toBeNull()
    expect(walledOut('kick', [true, true], true)).toBeNull()
    expect(walledOut('twitch', [true, true], true)).toBeNull()
  })
})
