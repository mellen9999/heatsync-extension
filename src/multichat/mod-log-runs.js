// Mod-log runs — timeouts and bans in a row fold into one line, "▸ 5 people timed out", that opens to
// every original line. The rule is the desktop app's (src/model/runs.rs) and heatsync.org's
// (client/chat/mod-log-runs.js), written once here as data:
//   - only a person's timeout or ban joins a run (a delete, an unban, an untimeout is not one)
//   - anything else between two of them ends the run
//   - a run is one room: a different channel or platform ends it
//   - two events are a run, one alone stays its own line; no time window
//   - the same person twice is one person, the two lines still fold
//   - nothing is dropped: a run keeps every entry it came from, in order (no cap, a mod sees all)
// Pure: no DOM, no translator. The tab turns a run into its header with modLogRunHeader.
// The source `export`s for tests; the build strips exports to bundle-globals (like mod-log.js).

const MOD_LOG_RUN_ACTIONS = new Set(['timeout', 'ban'])

/** @returns {{ type: 'run', entries: any[], people: number, bans: number }} */
function _modLogRun(entries) {
  const names = new Set()
  let bans = 0
  entries.forEach((e, i) => {
    // a name-less entry cannot be told from another: each counts as a person
    names.add(e.target ? String(e.target).toLowerCase() : `#${i}`)
    if (e.action === 'ban') bans++
  })
  return { type: 'run', entries, people: names.size, bans }
}

/**
 * entries oldest first → items, same order: { type: 'line', entry } | { type: 'run', entries, people, bans }
 * @returns {({ type: 'line', entry: any } | ReturnType<typeof _modLogRun>)[]}
 */
function foldModLogRuns(entries) {
  /** @type {ReturnType<typeof foldModLogRuns>} */
  const out = []
  let group = []
  const flush = () => {
    if (group.length > 1) out.push(_modLogRun(group))
    else if (group.length === 1) out.push({ type: 'line', entry: group[0] })
    group = []
  }
  for (const e of entries) {
    if (!MOD_LOG_RUN_ACTIONS.has(e.action || '')) {
      flush()
      out.push({ type: 'line', entry: e })
      continue
    }
    const last = group[group.length - 1]
    if (
      last &&
      ((last.channel || '') !== (e.channel || '') || (last.platform || 'twitch') !== (e.platform || 'twitch'))
    )
      flush()
    group.push(e)
  }
  flush()
  return out
}

/** the header's catalog key and count: timeouts only, bans only (as many bans as people), or both */
function modLogRunHeader(run) {
  const kind = run.bans === 0 ? 'timed_out' : run.bans >= run.people ? 'banned' : 'timed_out_or_banned'
  return { key: `mc_modlog_run_${run.people === 1 ? 'one' : 'many'}_${kind}`, n: String(run.people) }
}

export { foldModLogRuns, modLogRunHeader }
