/** the github cli, for the nightly's own scripts: one place that runs it and one that picks the last green night */

export const WORKFLOW = 'nightly-heap.yml'
/** the 21:17Z fire is a heartbeat: two cheap jobs, it vouches for nothing else (see nightly-heap.yml) */
export const HEARTBEAT_CRON = '17 21 * * *'

export async function gh(args: string[]): Promise<string> {
  const p = Bun.spawn(['gh', ...args], { stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  if (code !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')} failed (${code}): ${err.trim().split('\n')[0]}`)
  return out
}

export type Night = { databaseId: number; headSha: string; displayTitle: string; createdAt: string; conclusion?: string }

/** a night that ran the whole set: a heartbeat green says nothing about render, emotes or the live sites */
export const isFullNight = (r: Pick<Night, 'displayTitle'>) => !r.displayTitle.includes('(heartbeat)')

/** the newest finished night on main, of the whole set, with this conclusion (newest first) */
export async function newestNight(repo: string, status: 'success' | 'failure', skipRunId = 0): Promise<Night | null> {
  const out = await gh([
    'run', 'list', '-R', repo, '--workflow', WORKFLOW, '--branch', 'main', '--status', status,
    '--json', 'databaseId,headSha,displayTitle,createdAt', '-L', '40',
  ])
  const runs = (JSON.parse(out) as Night[]).filter((r) => isFullNight(r) && r.databaseId !== skipRunId)
  return runs[0] ?? null
}
