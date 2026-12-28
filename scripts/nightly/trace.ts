/**
 * A red night, traced. For each check that failed (never the live-site shards, whose sites move):
 *   1. run it again on this night's commit: held this time = a flake, nobody to blame
 *   2. run it on the last green night's commit: red there too = the world moved, not a commit here
 *   3. green then and red now = a real red: find the commit, a few probes at a time, and say which
 * The answer goes to the job's summary page and the log. Read-only: it only runs the checks.
 *
 *   REPO RUN_ID HEAD_SHA LAST_GREEN(maybe empty) GH_TOKEN  bun scripts/nightly/trace.ts
 */
import { appendFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { bisect, type Probe } from './bisect.ts'
import { gh, WORKFLOW } from './gh.ts'
import { type Plan, planFor, READING_WORDS, readingOf, scriptsIn, type Workflow } from './replay.ts'
import { rangeMarkdown } from './range.ts'

const PROBE_CAP = 6
/** the job's own ceiling is 180 min; stop starting new work at this many */
const BUDGET_MIN = 160
const started = Date.now()
const outOfTime = () => (Date.now() - started) / 60000 > BUDGET_MIN

const repo = process.env.REPO ?? ''
const runId = process.env.RUN_ID ?? ''
const head = process.env.HEAD_SHA ?? ''
const green = process.env.LAST_GREEN || null
const cwd = process.cwd()
const summary = process.env.GITHUB_STEP_SUMMARY

const md: string[] = []
const say = (line = '') => {
  md.push(line)
  console.log(line)
}

type Ran = { status: 'pass' | 'fail' | 'setup'; tail: string }

/** one command through bash, output streamed, the last of it kept */
async function sh(cmd: string, dir: string, env: Record<string, string>, timeoutMin: number): Promise<{ code: number; tail: string }> {
  const p = Bun.spawn(['bash', '-e', '-o', 'pipefail', '-c', cmd], {
    cwd: dir,
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: timeoutMin * 60_000,
  })
  let tail = ''
  const pump = async (s: ReadableStream<Uint8Array>) => {
    for await (const chunk of s) {
      const text = new TextDecoder().decode(chunk)
      process.stdout.write(text)
      tail = (tail + text).slice(-3000)
    }
  }
  await Promise.all([pump(p.stdout), pump(p.stderr)])
  return { code: await p.exited, tail }
}

/** the plan's setup, then its check, in `dir` */
async function replayAt(dir: string, plan: Plan): Promise<Ran> {
  const envFile = join(mkdtempSync(join(tmpdir(), 'trace-env-')), 'env')
  const env: Record<string, string> = { GITHUB_ENV: envFile }
  writeFileSync(envFile, '')
  const merge = () => {
    for (const l of readFileSync(envFile, 'utf8').split('\n')) {
      const i = l.indexOf('=')
      if (i > 0) env[l.slice(0, i)] = l.slice(i + 1)
    }
  }
  for (const s of plan.setup) {
    console.log(`::group::${dir === cwd ? 'this commit' : 'older commit'}: ${s.name}`)
    const r = await sh(s.run, dir, { ...env, ...s.env }, s.timeoutMin)
    console.log('::endgroup::')
    if (r.code !== 0) return { status: 'setup', tail: r.tail }
    merge()
  }
  console.log(`::group::${dir === cwd ? 'this commit' : 'older commit'}: ${plan.check.name}`)
  const r = await sh(plan.check.run, dir, { ...env, ...plan.check.env }, plan.check.timeoutMin)
  console.log('::endgroup::')
  return { status: r.code === 0 ? 'pass' : 'fail', tail: r.tail }
}

async function git(dir: string, ...args: string[]): Promise<string> {
  const p = Bun.spawn(['git', '-C', dir, ...args], { stdout: 'pipe', stderr: 'pipe' })
  const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited])
  if (code !== 0) throw new Error(`git ${args.join(' ')} failed (${code})`)
  return out
}

/** one old-commit checkout, moved between probes (node_modules and dist stay, each probe installs and builds again) */
let older: string | null = null
async function checkout(sha: string): Promise<string> {
  if (!older) {
    older = join(dirname(cwd), 'nightly-trace-older')
    await git(cwd, 'worktree', 'add', '--detach', older, sha)
  } else await git(older, 'checkout', '--force', '--detach', sha)
  return older
}

const short = (s: string) => s.slice(0, 9)
const run = (r: Ran | 'none' | 'missing') => (typeof r === 'string' ? r : r.status === 'pass' ? 'green' : r.status === 'fail' ? 'red' : 'would not build')

async function traceOne(job: string, step: string, plan: Plan) {
  say(`#### ${job}: ${step}`)
  const again = await replayAt(cwd, plan)
  if (again.status === 'setup') {
    say('- the setup (install, browser, build) broke on this commit, so the check could not run again: look at the job log.')
    return
  }
  say(`- run again on this night's commit (${short(head)}): ${run(again)}`)
  if (again.status === 'pass') return say(`- ${READING_WORDS.flake}`)

  let then: 'pass' | 'fail' | 'missing' | 'none' = 'none'
  if (green) {
    const dir = await checkout(green)
    if (scriptsIn(plan.check.run).some((s) => !existsSync(join(dir, s)))) then = 'missing'
    else {
      const r = await replayAt(dir, plan)
      then = r.status === 'setup' ? 'none' : r.status
    }
    say(`- run on the last green night's commit (${short(green)}): ${then === 'pass' ? 'green' : then === 'fail' ? 'red' : then === 'missing' ? 'check not there yet' : 'would not build'}`)
  }
  const reading = readingOf('fail', then)
  say(`- ${READING_WORDS[reading]}`)
  if (reading !== 'confirmed' || !green) return

  const commits = (await git(cwd, 'rev-list', '--first-parent', '--reverse', `${green}..${head}`)).trim().split('\n').filter(Boolean)
  const found = await bisect(
    commits,
    async (sha): Promise<Probe> => {
      if (outOfTime()) return 'skip'
      const dir = await checkout(sha)
      if (scriptsIn(plan.check.run).some((s) => !existsSync(join(dir, s)))) return 'good'
      const r = await replayAt(dir, plan)
      return r.status === 'setup' ? 'skip' : r.status === 'pass' ? 'good' : 'bad'
    },
    PROBE_CAP,
  )
  say(`- ${found.probes.length} probe${found.probes.length === 1 ? '' : 's'}: ${found.probes.map((p) => `${short(p.sha)} ${p.answer}`).join(', ') || 'none needed'}`)
  const subject = async (sha: string) => (await git(cwd, 'log', '-1', '--format=%h %an: %s', sha)).trim()
  if (found.first) say(`- **first bad commit: ${await subject(found.first)}**`)
  else {
    say(`- narrowed to ${found.suspects.length} commits (the cap is ${PROBE_CAP} probes or a stretch would not build):`)
    for (const s of found.suspects.slice(0, 12)) say(`  - ${await subject(s)}`)
  }
}

type Job = { name: string; conclusion: string; steps?: { name: string; conclusion: string }[] }
const SKIP_NOTE: Record<string, string> = {
  'e2e-live': 'live sites move between runs, so an old commit would answer with noise: read the range above and the job log (it already ran each finding twice)',
}
const NOT_CHECKS = new Set(['range', 'trace', 'standing', 'notify-failure'])

async function main() {
  say(`## red night trace: run ${runId}`)
  say()
  const r = await rangeMarkdown(green, head)
  say(r.md)
  const raw = await gh(['api', '--paginate', `repos/${repo}/actions/runs/${runId}/jobs?per_page=100`, '--jq', '.jobs[]'])
  const jobs = raw.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Job)
  const wf = Bun.YAML.parse(readFileSync(join(cwd, '.github', 'workflows', WORKFLOW), 'utf8')) as Workflow
  const seen = new Set<string>()
  say('### the checks that failed')
  say()
  for (const j of jobs.filter((x) => x.conclusion === 'failure' && !NOT_CHECKS.has(x.name))) {
    const step = j.steps?.find((s) => s.conclusion === 'failure')
    const key = `${j.name}/${step?.name}`
    if (seen.has(key)) continue
    seen.add(key)
    const skip = Object.entries(SKIP_NOTE).find(([k]) => j.name.startsWith(k))
    if (skip) {
      say(`#### ${j.name}${step ? `: ${step.name}` : ''}\n- not run again: ${skip[1]}`)
      continue
    }
    if (!step) {
      say(`#### ${j.name}\n- no failing step recorded (the job was cut off or never started): see its log`)
      continue
    }
    const plan = planFor(wf, j.name, step.name, process.env.RUNNER_TEMP ?? tmpdir())
    if ('why' in plan) {
      say(`#### ${j.name}: ${step.name}\n- not run again: ${plan.why}`)
      continue
    }
    if (outOfTime()) {
      say(`#### ${j.name}: ${step.name}\n- not run again: the trace ran out of its time`)
      continue
    }
    try {
      await traceOne(j.name, step.name, plan)
    } catch (e) {
      say(`- the trace itself broke on this one: ${(e as Error).message}`)
    }
  }
  if (!seen.size) say('no failed check to trace (a job was cancelled or timed out): see the run.')
  if (summary) appendFileSync(summary, `${md.join('\n')}\n`)
}

await main()
