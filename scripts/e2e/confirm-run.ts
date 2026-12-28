/**
 * Runs a shard's scenarios, then runs the ones that had findings ONCE more, and keeps in
 * `findings` only what failed twice (the rule and its reasons: confirm.ts). Everything that
 * failed once and held is printed and written to the job summary, never dropped quietly.
 *
 * The state it works on (findings, pass keys, the clock) is handed in, so the loop is
 * unit-tested with fake scenarios (tests/e2e-confirm.test.js) and run for real by run.ts.
 */
import { scrub } from './chat-scrub'
import { isNoBusyRoom } from './busy-room'
import { type Finding, type Rerun, decide, norm } from './confirm'

export type Scenario = [id: string, run: () => Promise<unknown>]

export type Deps = {
  findings: Finding[] // shared with lib.ts: what the scenarios push into
  passKeys: string[] // shared with lib.ts: the checks that held
  passes: string[] // shared with lib.ts: the readable list of them
  skips: { scenario: string; reason: string }[] // shared with lib.ts: scenarios that found no room to read on
  log: (line: string) => void
  summary: (line: string) => void // the job summary page (a no-op off CI)
  now: () => number
  ceilingAt: number // the moment the whole run must be over by
}

export type Outcome = { flaked: Finding[]; fresh: Finding[]; unproven: Finding[]; reran: string[] }

const CRASH = 'scenario crashed'
// a rerun needs its first run's time again, plus some room for the browser to start and stop
const RERUN_ROOM = 1.25
const END_MARGIN_MS = 60_000

// A network interface coming or going on the machine (a container network, a vpn) fails every
// request in flight with ERR_NETWORK_CHANGED. That is the machine, not the page: the scenario
// is run once more, as it always was, before any of this.
const netChanged = (e: unknown) => /ERR_NETWORK_CHANGED|ERR_INTERNET_DISCONNECTED/.test(String((e as Error)?.message || e))

export async function runConfirmed(picked: Scenario[], d: Deps): Promise<Outcome> {
  /** one run of one scenario; a throw is a finding named "scenario crashed", and `crashed` says so */
  const once = async (id: string, run: () => Promise<unknown>): Promise<{ crashed: boolean; skipped?: boolean }> => {
    try {
      await run().catch(async (e: unknown) => {
        if (!netChanged(e)) throw e
        d.log(`    · ${id}: the machine's network changed mid-run, running it once more`)
        await run()
      })
      return { crashed: false }
    } catch (e) {
      // no busy room to read on (busy-room.ts): a loud SKIP, never a finding and never a pass. The room was
      // the problem; the release gate reads the skip back and holds the release for its own shard
      if (isNoBusyRoom(e)) {
        const reason = (e as Error).message
        d.skips.push({ scenario: id, reason })
        d.log(`  ⊘ SKIP [${id}] ${reason}`)
        return { crashed: false, skipped: true }
      }
      // a driver's call log keeps all its lines: the last ones say what took the click
      const said = String((e as Error)?.message || e)
      const why = said.includes('Call log:') ? said : said.slice(0, 300)
      d.findings.push({ scenario: id, what: `${CRASH}: ${why}`, check: CRASH })
      d.log(`  ✗ ${id} crashed: ${why}`)
      return { crashed: true }
    }
  }

  // the first pass: findings stay in d.findings, so a run cut short by the ceiling still reports them
  const firstOf = new Map<string, Finding[]>()
  const took = new Map<string, number>()
  for (const [id, run] of picked) {
    const at = d.now()
    const from = d.findings.length
    await once(id, run)
    took.set(id, d.now() - at)
    const mine = d.findings.slice(from)
    if (mine.length) firstOf.set(id, mine)
  }

  const out: Outcome = { flaked: [], fresh: [], unproven: [], reran: [] }
  const forgiven = new Set<Finding>()
  for (const [id, run] of picked) {
    const first = firstOf.get(id)
    if (!first) continue
    out.reran.push(id)
    let rerun: Rerun
    if (d.now() + (took.get(id) || 0) * RERUN_ROOM > d.ceilingAt - END_MARGIN_MS) {
      rerun = { ran: false, why: 'no time left to run it again' }
    } else {
      d.log(`\n══ ${id}: ${first.length} finding(s), running it once more on a fresh profile ══`)
      const f0 = d.findings.length
      const k0 = d.passKeys.length
      const p0 = d.passes.length
      const r = await once(id, run)
      const second = d.findings.splice(f0)
      const passed = d.passKeys.splice(k0)
      d.passes.length = p0 // the readable list is the first run's; the rerun only judges
      if (r.crashed) rerun = { ran: false, why: 'it crashed' }
      else if (r.skipped) rerun = { ran: false, why: 'no busy room to read on this time' }
      else {
        passed.push(norm(CRASH)) // it ran to its end: a first-run crash did not repeat
        rerun = { ran: true, findings: second, passed }
      }
    }
    const v = decide(first, rerun)
    for (const f of v.flaked) forgiven.add(f)
    out.flaked.push(...v.flaked)
    out.fresh.push(...v.fresh)
    out.unproven.push(...v.unproven)
    const why = rerun.ran ? 'the rerun never reached it' : `the rerun did not finish (${rerun.why})`
    for (const f of v.unproven) d.log(scrub(`  ✗ counted, ${why}: [${f.scenario}] ${f.what}`))
  }
  // what held on the rerun leaves the count
  for (let i = d.findings.length - 1; i >= 0; i--) if (forgiven.has(d.findings[i])) d.findings.splice(i, 1)

  for (const f of out.flaked) d.log(scrub(`  ~ flaked once (not counted): [${f.scenario}] ${f.what}`))
  for (const f of out.fresh) d.log(scrub(`  ~ failed only on the rerun (not counted): [${f.scenario}] ${f.what}`))
  if (out.flaked.length || out.fresh.length) {
    d.summary('### flaked, not counted')
    for (const f of out.flaked) d.summary(scrub(`- flaked once (not counted): [${f.scenario}] ${f.what}`))
    for (const f of out.fresh) d.summary(scrub(`- failed only on the rerun (not counted): [${f.scenario}] ${f.what}`))
  }
  return out
}
