/**
 * The nightly live-site suite's rule: a finding counts only when the SAME check fails again on
 * a second run of its scenario (scripts/e2e/confirm.ts, confirm-run.ts). The decision is pure;
 * the loop around it is run here with fake scenarios and a fake clock.
 */
import { describe, expect, test } from 'bun:test'
import { decide, keyOf, norm } from '../scripts/e2e/confirm.ts'
import { runConfirmed } from '../scripts/e2e/confirm-run.ts'

const f = (what, check) => ({ scenario: 's99 fake', what, ...(check ? { check } : {}) })

describe('what makes two findings the same check', () => {
  test('the name, never the reason', () => {
    const a = f('kick: chat flows: the newest row never changed (12s)', 'kick: chat flows')
    const b = f('kick: chat flows: no row at all (40s)', 'kick: chat flows')
    expect(keyOf(a)).toBe(keyOf(b))
  })

  test('numbers and quoted picks are masked, words are not', () => {
    expect(norm('page 2: 14 rows of "PUNCHOUT"')).toBe(norm('page 2: 9 rows of "7Cinema"'))
    expect(norm('kick: chat flows')).not.toBe(norm('twitch: chat flows'))
  })

  test('a finding with no name of its own is named by its whole text', () => {
    expect(keyOf(f('twitch: the panel never mounted'))).toBe('twitch: the panel never mounted')
  })
})

describe('decide', () => {
  const first = [f('a: x (3s)', 'a'), f('b: y', 'b')]

  test('failed again = counted', () => {
    const v = decide(first, { ran: true, findings: [f('a: x (9s)', 'a'), f('b: y', 'b')], passed: [] })
    expect(v.counted.map((x) => x.check)).toEqual(['a', 'b'])
    expect(v.flaked).toEqual([])
  })

  test('held on the rerun = flaked once, not counted', () => {
    const v = decide(first, { ran: true, findings: [f('b: y', 'b')], passed: ['a'] })
    expect(v.counted.map((x) => x.check)).toEqual(['b'])
    expect(v.flaked.map((x) => x.check)).toEqual(['a'])
  })

  test('a check the rerun never reached is counted, not forgiven', () => {
    const v = decide(first, { ran: true, findings: [], passed: ['a'] })
    expect(v.flaked.map((x) => x.check)).toEqual(['a'])
    expect(v.counted.map((x) => x.check)).toEqual(['b'])
    expect(v.unproven.map((x) => x.check)).toEqual(['b'])
  })

  test('a rerun that crashed, timed out or never started counts everything', () => {
    const v = decide(first, { ran: false, why: 'it crashed' })
    expect(v.counted).toHaveLength(2)
    expect(v.flaked).toEqual([])
  })

  test('a check that held first and failed on the rerun is said, not counted', () => {
    const v = decide([f('a: x', 'a')], { ran: true, findings: [f('a: x', 'a'), f('c: z', 'c')], passed: [] })
    expect(v.counted.map((x) => x.check)).toEqual(['a'])
    expect(v.fresh.map((x) => x.check)).toEqual(['c'])
  })
})

/** a scenario that does whatever `script` says on its n-th run; findings and passes go where lib.ts's go */
function world() {
  const findings = []
  const passKeys = []
  const passes = []
  const log = []
  const summary = []
  let t = 0
  const deps = {
    findings,
    passKeys,
    passes,
    skips: [],
    log: (l) => log.push(l),
    summary: (l) => summary.push(l),
    now: () => t,
    ceilingAt: 120 * 60_000,
  }
  const calls = {}
  const scenario = (id, script) => [
    id,
    async () => {
      calls[id] = (calls[id] || 0) + 1
      t += 60_000
      await script(calls[id], {
        bad: (check, reason) => findings.push({ scenario: id, what: `${check}: ${reason}`, check }),
        ok: (check) => {
          passes.push(`${id}: ${check}`)
          passKeys.push(norm(check))
        },
      })
    },
  ]
  return { deps, scenario, calls, log, summary, findings, passes, setTime: (v) => (t = v) }
}

describe('runConfirmed', () => {
  test('a green shard runs everything once and says nothing', async () => {
    const w = world()
    const out = await runConfirmed([w.scenario('s1', (_n, h) => h.ok('x'))], w.deps)
    expect(w.calls.s1).toBe(1)
    expect(out.reran).toEqual([])
    expect(w.findings).toEqual([])
    expect(w.summary).toEqual([])
  })

  test('failed once, held on the rerun: not counted, said in the log and the summary', async () => {
    const w = world()
    const out = await runConfirmed(
      [
        w.scenario('s1', (n, h) => {
          if (n === 1) h.bad('x', 'sat still 18s')
          else h.ok('x')
        }),
        w.scenario('s2', (_n, h) => h.ok('y')),
      ],
      w.deps,
    )
    expect(w.calls).toEqual({ s1: 2, s2: 1 }) // only the scenario with a finding runs again, once
    expect(w.findings).toEqual([])
    expect(out.flaked).toHaveLength(1)
    expect(w.log.some((l) => l.includes('flaked once (not counted): [s1] x: sat still 18s'))).toBe(true)
    expect(w.summary.some((l) => l.includes('flaked once (not counted): [s1] x: sat still 18s'))).toBe(true)
    expect(w.passes).toEqual(['s2: y'])
  })

  test('failed twice on the same check: counted, whatever the reason said', async () => {
    const w = world()
    await runConfirmed([w.scenario('s1', (n, h) => h.bad('x', n === 1 ? '18s' : '40s'))], w.deps)
    expect(w.calls.s1).toBe(2)
    expect(w.findings).toHaveLength(1)
    expect(w.findings[0].what).toBe('x: 18s')
  })

  test('one rerun, never a loop', async () => {
    const w = world()
    await runConfirmed([w.scenario('s1', (_n, h) => h.bad('x', 'always'))], w.deps)
    expect(w.calls.s1).toBe(2)
  })

  test('a rerun that crashes counts the first finding', async () => {
    const w = world()
    await runConfirmed(
      [
        w.scenario('s1', (n, h) => {
          if (n === 1) h.bad('x', 'broke')
          else throw new Error('page crashed')
        }),
      ],
      w.deps,
    )
    expect(w.findings.map((x) => x.what)).toEqual(['x: broke'])
  })

  test('a rerun that skips the check (no live stream this time) counts it', async () => {
    const w = world()
    await runConfirmed(
      [
        w.scenario('s1', (n, h) => {
          if (n === 1) h.bad('x', 'broke')
          // the second time the site had no stream: nothing is checked, nothing failed
        }),
      ],
      w.deps,
    )
    expect(w.findings.map((x) => x.what)).toEqual(['x: broke'])
    expect(w.log.some((l) => l.includes('counted, the rerun never reached it'))).toBe(true)
  })

  test('a first-run crash that does not repeat is a flake; one that repeats is counted', async () => {
    const w = world()
    await runConfirmed(
      [
        w.scenario('s1', (n) => {
          if (n === 1) throw new Error('boom')
        }),
        w.scenario('s2', () => {
          throw new Error('boom')
        }),
      ],
      w.deps,
    )
    expect(w.findings.map((x) => x.scenario)).toEqual(['s2'])
  })

  test("a crash that carries the driver's call log keeps every line of it", async () => {
    const w = world()
    const log = `click: Timeout 5000ms exceeded.\nCall log:\n${'  - retrying click action\n'.repeat(40)}  - <div data-part="backdrop"></div> intercepts pointer events`
    await runConfirmed(
      [
        w.scenario('s1', () => {
          throw new Error(log)
        }),
      ],
      w.deps,
    )
    expect(w.findings[0].what).toContain('intercepts pointer events')
    expect(w.log.some((l) => l.includes('intercepts pointer events'))).toBe(true)
  })

  test('no time left for the rerun: counted, loud', async () => {
    const w = world()
    w.deps.ceilingAt = 3 * 60_000
    await runConfirmed(
      [
        w.scenario('s1', (n, h) => {
          if (n === 1) h.bad('x', 'broke')
          else h.ok('x')
        }),
      ],
      w.deps,
    )
    expect(w.calls.s1).toBe(1)
    expect(w.findings).toHaveLength(1)
    expect(w.log.some((l) => l.includes('no time left'))).toBe(true)
  })

  test('the rerun judges, it does not add to the passes', async () => {
    const w = world()
    await runConfirmed(
      [
        w.scenario('s1', (n, h) => {
          h.ok('always')
          if (n === 1) h.bad('x', 'broke')
          else h.ok('x')
        }),
      ],
      w.deps,
    )
    expect(w.passes).toEqual(['s1: always'])
  })
})
