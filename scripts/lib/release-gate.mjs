/**
 * The release gate: a store upload needs main's ci green on the release commit AND a nightly run
 * on that same commit, green. Pure: scripts/publish.js reads the runs from github and asks here.
 *
 * A heartbeat night (the 21:17Z fire: contracts + supply-chain only) vouches for nothing else, so
 * it never counts. A hand-dispatched night does: that is how a release asks for its own.
 *
 * A shard that found no busy kick room to read on is SKIPPED, not red (scripts/e2e/busy-room.ts): its
 * job is green and says so in a step named SKIP_STEP, with the reason in an annotation. A skipped
 * shard is not a green shard: it holds the release, for its own line, with the reason printed. The
 * night's other shards stay green; a later night on the same commit with no skips opens the gate.
 *
 * A shard on trial (nightly-heap.yml: `trial: true` + `trial_until`) may be red without failing the night.
 * Until its end date a red trial shard is a printed warning here, never a silent pass; after the date it is
 * required, and a red one holds the release like any other.
 */

export const REPO = 'mellen9999/heatsync-extension'
export const CI_WORKFLOW = 'ci.yml'
export const NIGHTLY_WORKFLOW = 'nightly-heap.yml'

const done = (r) => r.status === 'completed'

/** the step the nightly's e2e-live jobs run when a scenario was skipped (nightly-heap.yml) */
export const SKIP_STEP = 'shard skipped'
/** the title of the annotation that carries the reason (scripts/e2e/run.ts) */
export const SKIP_TITLE = 'e2e skipped'

/** the e2e-live shards on trial, from the nightly workflow's matrix: shard -> last day of the trial (YYYY-MM-DD) */
export function trialShards(yaml) {
  const out = {}
  for (const part of String(yaml).split(/^\s*- shard: /m).slice(1)) {
    const until = /^\s*trial_until: '?(\d{4}-\d{2}-\d{2})/m.exec(part)?.[1]
    if (until) out[/^\w+/.exec(part)[0]] = until
  }
  return out
}

/** the trial shards whose job was red on a night (`gh run view --json jobs`); `required` once `today` (YYYY-MM-DD) is past the end date */
export function trialReds(jobs, trials, today) {
  const out = []
  for (const j of jobs) {
    const shard = /^e2e-live \((.+)\)$/.exec(String(j.name))?.[1]
    if (!shard || !(shard in trials) || !['failure', 'timed_out', 'cancelled'].includes(j.conclusion)) continue
    out.push({ shard, until: trials[shard], required: today > trials[shard], url: j.url || '' })
  }
  return out
}

/**
 * The shards a night skipped, from its jobs (`gh run view --json jobs`) and each job's annotations
 * (`notes`: job id -> [{ title, message }]). A reason that cannot be read still names the shard.
 * @returns {{ shard: string, reason: string }[]}
 */
export function shardSkips(jobs, notes = {}) {
  const out = []
  for (const j of jobs) {
    const shard = /^e2e-live \((.+)\)$/.exec(String(j.name))?.[1]
    if (!shard) continue
    if (!(j.steps || []).some((s) => s.name === SKIP_STEP && s.conclusion === 'success')) continue
    const said = (notes[j.databaseId] || []).filter((n) => n.title === SKIP_TITLE).map((n) => String(n.message))
    out.push({ shard, reason: said.join(' | ') || "(its annotation could not be read: see the job's summary page)" })
  }
  return out
}

/** one leg: green, still going, red, or never run */
function legOf(runs) {
  const win = runs.find((r) => done(r) && r.conclusion === 'success')
  if (win) return { state: 'green', run: win }
  const live = runs.find((r) => !done(r))
  if (live) return { state: 'running', run: live }
  const red = runs[0]
  if (red) return { state: 'red', run: red }
  return { state: 'none', run: null }
}

/**
 * @param {{ sha: string, ci: object[], nightly: object[] }} input  runs as `gh run list --json
 *   databaseId,status,conclusion,event,headBranch,headSha,displayTitle,url` gives them, newest first
 * @returns {{ ok: boolean, lines: { ok: boolean, text: string }[] }}
 */
export function judgeGate({ sha, ci, nightly }) {
  const at = sha.slice(0, 9)
  const lines = []

  const ciRuns = ci.filter((r) => r.headSha === sha && r.event === 'push' && r.headBranch === 'main')
  const c = legOf(ciRuns)
  lines.push({
    ok: c.state === 'green',
    text:
      c.state === 'green'
        ? `main ci is green on ${at}`
        : c.state === 'running'
          ? `main ci is still running on ${at}: wait for it (gh run watch ${c.run.databaseId} -R ${REPO})`
          : c.state === 'red'
            ? `main ci is red on ${at}: ${c.run.url}. fix it on main and start again from the new commit`
            : `main ci has no run on ${at}: is this commit pushed to main? (git push origin HEAD:main)`,
  })

  const nights = nightly.filter(
    (r) => r.headSha === sha && (r.event === 'workflow_dispatch' || r.event === 'schedule') && !String(r.displayTitle).includes('(heartbeat)'),
  )
  // a green night with no skipped shard wins; among green nights that skipped, the one that skipped least
  const greens = nights.filter((r) => done(r) && r.conclusion === 'success')
  const skipsOf = (r) => r.skipped || []
  const redsOf = (r) => r.trialReds || []
  const holds = (r) => skipsOf(r).length + redsOf(r).filter((t) => t.required).length
  const best = [...greens].sort((a, b) => holds(a) - holds(b) || redsOf(a).length - redsOf(b).length)[0]
  const n = best ? { state: 'green', run: best } : legOf(nights)
  lines.push({
    ok: n.state === 'green',
    text:
      n.state === 'green'
        ? `the nightly is green on ${at}`
        : n.state === 'running'
          ? `the nightly is still running on ${at}: wait for it (gh run watch ${n.run.databaseId} -R ${REPO})`
          : n.state === 'red'
            ? `the nightly is red on ${at}: ${n.run.url}. its job summary names what failed and the commit. fix, then dispatch it again on the new commit`
            : `no nightly has run on ${at}. start one, then wait for it to go green:\n       gh workflow run ${NIGHTLY_WORKFLOW} --ref main -R ${REPO}\n       (main must still be at ${at}. if it moved, push a branch at ${at} and use --ref <that branch>)`,
  })

  if (n.state === 'green') {
    for (const t of redsOf(n.run)) {
      lines.push(
        t.required
          ? {
              ok: false,
              text: `the nightly's ${t.shard} shard is red on ${at}, and its trial ended ${t.until}, so it is required now: ${t.url}. fix it, then dispatch the nightly again on the new commit`,
            }
          : {
              ok: true,
              warn: true,
              text: `warning: the nightly's ${t.shard} shard is red on ${at} (${t.url}). it is on trial until ${t.until} and does not hold this release; after that date it will`,
            },
      )
    }
    for (const k of skipsOf(n.run)) {
      lines.push({
        ok: false,
        text:
          `the nightly's ${k.shard} shard was skipped on ${at}, so it is not green: ${k.reason}\n` +
          `       dispatch the nightly again when kick has busy rooms: gh workflow run ${NIGHTLY_WORKFLOW} --ref main -R ${REPO}`,
      })
    }
  }

  return { ok: lines.every((l) => l.ok), lines }
}
