/**
 * A live kick room is read on only when it is busy (scripts/e2e/busy-room.ts), and a night with no
 * busy room is a loud SKIP the release gate reads back, never a silent pass. Nightly 12-28: s27's `ar`
 * leg found nothing to right-click in a room the list ranked sixth by viewers.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  BUSY_LINES,
  HOT_LINES,
  kickIdIn7tv,
  linesInWindow,
  NoBusyRoom,
  noBusyReason,
  PROBES,
  pickBusy,
  pickCool,
} from '../scripts/e2e/busy-room.ts'
import { runConfirmed } from '../scripts/e2e/confirm-run.ts'

const read = (f) => readFileSync(join(import.meta.dir, '..', f), 'utf8')
const NOW = Date.parse('2026-12-28T04:00:00Z')
const at = (s) => ({ ts: new Date(NOW - s * 1000).toISOString() })

describe('linesInWindow', () => {
  test('counts the lines of the last minute, not older ones', () => {
    expect(linesInWindow([at(1), at(59), at(61), at(600)], NOW)).toBe(2)
  })
  test('a line with no readable time is not counted', () => {
    expect(linesInWindow([{}, { ts: 'x' }, { ts: undefined }, at(5)], NOW)).toBe(1)
  })
})

describe('pickBusy', () => {
  const said = (m) => async (slug) => (slug in m ? m[slug] : null)

  test('the first busy rooms in list order, stopped at n, quiet ones passed over', async () => {
    const asked = []
    const ask = async (slug) => {
      asked.push(slug)
      return { a: 3, b: 90, c: BUSY_LINES, d: 200 }[slug] ?? null
    }
    const r = await pickBusy(['a', 'b', 'c', 'd'], 2, ask)
    expect(r.busy).toEqual(['b', 'c'])
    expect(asked).toEqual(['a', 'b', 'c']) // d was never asked
    expect(r.looked).toEqual([
      { slug: 'a', lines: 3 },
      { slug: 'b', lines: 90 },
      { slug: 'c', lines: BUSY_LINES },
    ])
  })

  test('a hot room waits behind the calmer busy ones, and takes a seat only when they run out', async () => {
    const m = { hot1: HOT_LINES, a: 40, hot2: HOT_LINES + 5, b: 120 }
    expect((await pickBusy(['hot1', 'a', 'hot2', 'b'], 2, said(m))).busy).toEqual(['a', 'b'])
    expect((await pickBusy(['hot1', 'a', 'hot2', 'b'], 3, said(m))).busy).toEqual(['a', 'b', 'hot1'])
    expect((await pickBusy(['hot1', 'hot2'], 1, said(m))).busy).toEqual(['hot1'])
    expect((await pickBusy(['hot1', 'a'], 2, said({ hot1: HOT_LINES, a: 3 }))).busy).toEqual(['hot1'])
  })

  test('a room that did not answer, or whose ask threw, is not busy', async () => {
    const r = await pickBusy(['x', 'y', 'z'], 1, async (s) => {
      if (s === 'y') throw new Error('boom')
      return s === 'z' ? 50 : null
    })
    expect(r.busy).toEqual(['z'])
    expect(r.looked.map((l) => l.lines)).toEqual([null, null, 50])
  })

  test('only the first PROBES candidates are asked', async () => {
    const names = Array.from({ length: PROBES + 10 }, (_, i) => `r${i}`)
    const r = await pickBusy(names, 1, said({}))
    expect(r.looked).toHaveLength(PROBES)
    expect(r.busy).toEqual([])
  })
})

describe('pickCool', () => {
  const said = (m) => async (slug) => (slug in m ? m[slug] : null)

  test('a room under HOT_LINES in list order, a hot one passed over, stopped at n', async () => {
    const asked = []
    const ask = async (s) => {
      asked.push(s)
      return { hot: HOT_LINES, a: 3, b: 120 }[s] ?? null
    }
    expect(await pickCool(['hot', 'a', 'b'], 1, ask)).toEqual(['a'])
    expect(asked).toEqual(['hot', 'a'])
  })

  test('a quiet room counts: the check needs the page, not the flow', async () => {
    expect(await pickCool(['q'], 1, said({ q: 0 }))).toEqual(['q'])
  })

  test('hot and unanswered rooms fill the seats only when no cool one is left, so it is never short', async () => {
    expect(await pickCool(['hot', 'x'], 1, said({ hot: HOT_LINES + 1 }))).toEqual(['hot'])
    expect(await pickCool(['hot', 'a'], 2, said({ hot: HOT_LINES, a: 5 }))).toEqual(['a', 'hot'])
    const names = Array.from({ length: PROBES + 3 }, (_, i) => `r${i}`)
    expect(await pickCool(names, 1, said({}))).toEqual(['r0'])
  })
})

describe('the reason a night skips', () => {
  test('says what was wanted, what was found and what each room took', () => {
    const why = noBusyReason(3, 1, [
      { slug: 'a', lines: 4 },
      { slug: 'b', lines: null },
    ])
    expect(why).toContain('wanted 3')
    expect(why).toContain(`${BUSY_LINES}+ lines`)
    expect(why).toContain('found 1')
    expect(why).toContain('a 4, b no answer')
  })
  test('no live room at all is said in words', () => {
    expect(noBusyReason(1, 0, [])).toContain('no kick room was live to ask about')
  })
})

describe('a scenario with no busy room is skipped, loud', () => {
  const deps = () => {
    const d = { findings: [], passKeys: [], passes: [], skips: [], log: [], summary: [], ceilingAt: 1e12 }
    return { ...d, log: (l) => d.log.push(l), now: () => 0, _log: d.log, _d: d }
  }

  test('a skip is recorded with its reason, and is neither a finding nor a pass', async () => {
    const d = deps()
    const out = await runConfirmed(
      [
        [
          's27-kick',
          async () => {
            throw new NoBusyRoom('no busy kick room: wanted 1')
          },
        ],
        [
          's28',
          async () => {
            d.passes.push('s28: ok')
            d.passKeys.push('ok')
          },
        ],
      ],
      d,
    )
    expect(d.skips).toEqual([{ scenario: 's27-kick', reason: 'no busy kick room: wanted 1' }])
    expect(d.findings).toEqual([])
    expect(d.passes).toEqual(['s28: ok'])
    expect(out.reran).toEqual([]) // nothing to run again
    expect(d._log.some((l) => l.includes('SKIP [s27-kick] no busy kick room: wanted 1'))).toBe(true)
  })

  test('a scenario that fails once and then finds no busy room on its rerun keeps its first failure', async () => {
    const d = deps()
    let n = 0
    const out = await runConfirmed(
      [
        [
          's20',
          async () => {
            n++
            if (n === 1) d.findings.push({ scenario: 's20', what: 'x: y', check: 'x' })
            else throw new NoBusyRoom('no busy kick room: wanted 3')
          },
        ],
      ],
      d,
    )
    expect(d.findings).toHaveLength(1)
    expect(out.unproven).toHaveLength(1)
  })

  test('any other throw is still a crash finding, never a skip', async () => {
    const d = deps()
    await runConfirmed(
      [
        [
          's1',
          async () => {
            throw new Error('boom')
          },
        ],
      ],
      d,
    )
    expect(d.skips).toEqual([])
    expect(d.findings[0].what).toContain('scenario crashed')
  })
})

describe('the wiring', () => {
  test('the kick helper throws NoBusyRoom rather than reading a quiet room, and asks first-party recent lines', () => {
    const lib = read('scripts/e2e/lib.ts')
    expect(lib).toContain('throw new NoBusyRoom(noBusyReason(')
    expect(lib).toContain('https://heatsync.org/api/recent/kick/')
    expect(lib).toContain('pickBusy(candidates, n, kickLines)')
  })

  test('s28 reads its kick settings on a room that is not the busiest or hot', () => {
    expect(read('scripts/e2e/lib.ts')).toContain('pickCool(candidates, n, kickLines)')
    const s28 = read('scripts/e2e/s28-settings-rest.ts')
    expect(s28).toContain('await liveKickCool(1)')
    expect(s28).not.toContain("liveChannels('kick'")
  })

  test('the runner says a skip on the log, the summary, an annotation and a step output; the shard stays green', () => {
    const run = read('scripts/e2e/run.ts')
    expect(run).toContain('### SKIPPED, not green')
    expect(run).toContain('::warning title=e2e skipped::')
    expect(run).toContain('skipped=${skips.length}')
    expect(run).toContain('process.exit(findings.length ? 1 : 0)')
  })

  test('the nightly runs a step the gate reads by name, only when the runner counted a skip', () => {
    const y = read('.github/workflows/nightly-heap.yml')
    expect(y).toContain('id: scenarios')
    expect(y).toContain('- name: shard skipped')
    expect(y).toContain("steps.scenarios.outputs.skipped != '0'")
  })
})

describe('kickIdIn7tv: a kick room has a 7tv set only when 7tv holds its kick connection', () => {
  const users = [
    { connections: [{ platform: 'TWITCH', id: '1', username: 'bob' }] },
    { connections: [{ platform: 'KICK', id: '88989548', username: 'Bob' }] },
  ]
  test('the numeric kick id of the matching connection, name compared lowercase', () => {
    expect(kickIdIn7tv(users, 'bob')).toBe('88989548')
  })
  test('no kick connection, a twitch-only user, a slug id or no users at all is null', () => {
    expect(kickIdIn7tv([], 'bob')).toBeNull()
    expect(kickIdIn7tv(users, 'alice')).toBeNull()
    expect(kickIdIn7tv([{ connections: [{ platform: 'KICK', id: 'bob', username: 'bob' }] }], 'bob')).toBeNull()
    expect(kickIdIn7tv(null, 'bob')).toBeNull()
  })
})
