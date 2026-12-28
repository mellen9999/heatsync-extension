/**
 * The release gate: a store upload needs main's ci green on the release commit AND a nightly run
 * on that same commit, green. Pure: scripts/publish.js reads the runs from github and asks here.
 *
 * A heartbeat night (the 21:17Z fire: contracts + supply-chain only) vouches for nothing else, so
 * it never counts. A hand-dispatched night does: that is how a release asks for its own.
 */

export const REPO = 'mellen9999/heatsync-extension'
export const CI_WORKFLOW = 'ci.yml'
export const NIGHTLY_WORKFLOW = 'nightly-heap.yml'

const done = (r) => r.status === 'completed'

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
  const n = legOf(nights)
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

  return { ok: lines.every((l) => l.ok), lines }
}
