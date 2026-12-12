/**
 * What a red means in the nightly live-site suite: a check counts only if it fails twice.
 *
 * A shard runs its scenarios once. The scenarios that had findings are run ONCE more (a fresh
 * browser profile, the same runner), and a finding counts only when the SAME check fails again.
 * A check that failed the first time and held the second time "flaked once": it is printed and
 * written to the job summary, never counted, never silent.
 *
 * Pure on purpose (no browser, no files): the decision is unit-tested in tests/e2e-confirm.test.js.
 *
 * "The same check" is the check's own name, never its reason (a reason carries counts, seconds and
 * names that differ from run to run). A check is named by the scenario's helper (`badAs`/`ok`
 * with the same name); a bare `bad(what)` is named by its whole text with the numbers masked.
 * A check the rerun never reached (crash, early exit, a skipped site) is NOT proof that it held:
 * it counts. Only a check seen passing on the rerun is forgiven.
 */

export type Finding = { scenario: string; what: string; check?: string; detail?: unknown }

/**
 * a check's identity: its name with the numbers masked ("12 rows", "9 rows") and what sits in
 * double quotes masked (a channel, an emote or a chatter picked live), so the same check named
 * in two runs is one check
 */
export const norm = (s: string): string =>
  s.replace(/"[^"]*"/g, '""').replace(/-?\d+(\.\d+)?/g, '#').replace(/\s+/g, ' ').trim()

export const keyOf = (f: { what: string; check?: string }): string => norm(f.check ?? f.what)

/** what the second run of a scenario left behind */
export type Rerun =
  | { ran: true; findings: Finding[]; passed: string[] } // passed: the keys of the checks that held
  | { ran: false; why: string } // it crashed, timed out, or there was no time left to start it

export type Verdict = {
  counted: Finding[] // red: failed twice, or the rerun could not show it held
  flaked: Finding[] // failed once, held on the rerun: said out loud, not counted
  fresh: Finding[] // held the first time, failed on the rerun: said out loud, not counted
  unproven: Finding[] // the part of `counted` the rerun never reached (for the log's wording)
}

export function decide(first: Finding[], rerun: Rerun): Verdict {
  if (!rerun.ran) return { counted: [...first], flaked: [], fresh: [], unproven: [...first] }
  const again = new Set(rerun.findings.map(keyOf))
  const held = new Set(rerun.passed)
  const counted: Finding[] = []
  const flaked: Finding[] = []
  const unproven: Finding[] = []
  for (const f of first) {
    const k = keyOf(f)
    if (again.has(k)) counted.push(f)
    else if (held.has(k)) flaked.push(f)
    else {
      counted.push(f)
      unproven.push(f)
    }
  }
  const was = new Set(first.map(keyOf))
  const fresh = rerun.findings.filter((f) => !was.has(keyOf(f)))
  return { counted, flaked, fresh, unproven }
}
