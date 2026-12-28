/**
 * Replaying one red check of the nightly on another commit, from the workflow's own words.
 *
 * The nightly's steps are the one place a check's command lives, so the trace does not keep a second
 * list: it finds the failing step by job and step name in the workflow file, then runs that step's
 * `run:` (with the job's matrix filled in) after the same setup steps (install, chromium, build).
 * Pure functions here, so tests/nightly-replay.test.js reads them without a runner.
 */

export type ReplayStep = { name: string; run: string; env: Record<string, string>; timeoutMin: number }
export type Plan = { job: string; setup: ReplayStep[]; check: ReplayStep }
export type NoPlan = { why: string }

/** the steps a check needs before it can run: nothing in them judges the code */
export const SETUP_STEPS = new Set(['install dependencies', 'install chromium', 'build'])

type RawStep = { name?: string; run?: string; uses?: string; if?: unknown; env?: Record<string, unknown>; 'timeout-minutes'?: number }
type RawJob = { name?: string; strategy?: { matrix?: Record<string, unknown> }; steps?: RawStep[] }
export type Workflow = { jobs: Record<string, RawJob> }

const EXPR = /\$\{\{\s*([^}]*?)\s*\}\}/g

/** `${{ matrix.x }}` filled in; any other expression is not ours to answer (null) */
function fill(text: string, matrix: Record<string, unknown>, runnerTemp: string): string | null {
  let unknown = false
  const out = text.replace(EXPR, (_m, expr: string) => {
    const mm = /^matrix\.(\w+)$/.exec(expr)
    if (mm && mm[1] in matrix) return String(matrix[mm[1]])
    if (expr === 'runner.temp') return runnerTemp
    unknown = true
    return ''
  })
  return unknown ? null : out
}

/** every matrix combination of a job: the include list, or the cross product of plain lists, or one empty */
export function combos(job: RawJob): Record<string, unknown>[] {
  const m = job.strategy?.matrix
  if (!m) return [{}]
  if (Array.isArray(m.include)) return m.include as Record<string, unknown>[]
  const keys = Object.keys(m).filter((k) => Array.isArray(m[k]))
  return keys.reduce<Record<string, unknown>[]>(
    (acc, k) => acc.flatMap((a) => (m[k] as unknown[]).map((v) => ({ ...a, [k]: v }))),
    [{}],
  )
}

/** the name github shows for one instance of a job */
export function jobNameOf(key: string, job: RawJob, matrix: Record<string, unknown>): string {
  return fill(job.name ?? key, matrix, '') ?? key
}

export function planFor(wf: Workflow, jobName: string, stepName: string, runnerTemp = '/tmp'): Plan | NoPlan {
  for (const [key, job] of Object.entries(wf.jobs)) {
    for (const matrix of combos(job)) {
      if (jobNameOf(key, job, matrix) !== jobName) continue
      const steps = job.steps ?? []
      const at = steps.findIndex((s) => s.name === stepName)
      if (at === -1) return { why: `step "${stepName}" is not in the workflow any more` }
      const raw = steps[at]
      if (!raw.run) return { why: `"${stepName}" is an action, not a command: it cannot be run again here` }
      if (SETUP_STEPS.has(stepName)) return { why: `"${stepName}" is setup, not a check: the runner or the install broke, not the code` }
      const build = (s: RawStep): ReplayStep | null => {
        const run = fill(s.run ?? '', matrix, runnerTemp)
        if (run === null) return null
        const env: Record<string, string> = {}
        for (const [k, v] of Object.entries(s.env ?? {})) {
          const f = fill(String(v), matrix, runnerTemp)
          if (f === null) return null
          env[k] = f
        }
        return { name: s.name ?? '', run, env, timeoutMin: s['timeout-minutes'] ?? 30 }
      }
      const check = build(raw)
      if (!check) return { why: `"${stepName}" reads a secret or a context a replay does not have` }
      const setup = steps
        .slice(0, at)
        .filter((s) => s.run && SETUP_STEPS.has(s.name ?? '') && !s.if)
        .map(build)
      if (setup.some((s) => !s)) return { why: `a setup step of ${jobName} reads a context a replay does not have` }
      return { job: jobName, setup: setup as ReplayStep[], check }
    }
  }
  return { why: `no job called "${jobName}" in the workflow` }
}

/** the scripts a command names: if one is missing on an older commit, that check did not exist then */
export function scriptsIn(run: string): string[] {
  return [...new Set(run.match(/\bscripts\/[\w./-]+\.(?:ts|js|mjs|sh)\b/g) ?? [])]
}

export type Reading = 'flake' | 'no-fault' | 'confirmed' | 'new-check' | 'no-baseline'

/**
 * what two replays say. `head`: the same check run again on this night's commit. `green`: the same
 * on the last green night's commit (null when there was none, or the check did not exist there).
 */
export function readingOf(head: 'pass' | 'fail', green: 'pass' | 'fail' | 'missing' | 'none'): Reading {
  if (head === 'pass') return 'flake'
  if (green === 'none') return 'no-baseline'
  if (green === 'missing') return 'new-check'
  return green === 'fail' ? 'no-fault' : 'confirmed'
}

export const READING_WORDS: Record<Reading, string> = {
  flake: 'passed again on the same commit: a flake, no commit to blame',
  'no-fault': 'red on the last green night too: something outside this repo moved (an advisory, a site, a host), not a commit here',
  confirmed: 'green then, red now: a commit in the range did it',
  'new-check': 'the check did not exist on the last green night: nothing older to compare with',
  'no-baseline': 'no earlier green night to compare with',
}
