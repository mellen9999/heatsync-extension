// the red-night trace runs a failed check again from the nightly's own workflow: it must find every check there
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { combos, jobNameOf, planFor, readingOf, SETUP_STEPS, scriptsIn } from '../scripts/nightly/replay.ts'

const wf = Bun.YAML.parse(readFileSync(join(import.meta.dir, '..', '.github', 'workflows', 'nightly-heap.yml'), 'utf8'))

describe('planFor', () => {
  test('a render shard is its own command, its shard filled in, after the same setup', () => {
    const plan = planFor(wf, 'render 3/4', 'render (overlay geometry + behaviour in a real browser)')
    expect(plan.why).toBeUndefined()
    expect(plan.check.run).toBe('bun scripts/render-extension.ts')
    expect(plan.check.env.RENDER_SHARD).toBe('3/4')
    expect(plan.setup.map((s) => s.name)).toEqual(['install dependencies', 'install chromium', 'build'])
  })

  test('the setup steps are never the check', () => {
    expect(planFor(wf, 'render 1/4', 'build').why).toContain('setup')
  })

  test('an action step cannot be run again, and says so', () => {
    expect(planFor(wf, 'supply-chain', 'gitleaks').why).toContain('action')
  })

  test('a name that is not in the workflow says so rather than guessing', () => {
    expect(planFor(wf, 'no such job', 'x').why).toContain('no job')
    expect(planFor(wf, 'emotes', 'no such step').why).toContain('not in the workflow')
  })

  test('every check step of every job the trace can run is found by the name github would show', () => {
    const traced = Object.entries(wf.jobs).filter(
      ([k]) => !['range', 'trace', 'standing', 'notify-failure', 'e2e-live'].includes(k),
    )
    let n = 0
    for (const [key, job] of traced) {
      for (const matrix of combos(job)) {
        for (const s of job.steps ?? []) {
          if (!s.run || SETUP_STEPS.has(s.name)) continue
          const plan = planFor(wf, jobNameOf(key, job, matrix), s.name, '/tmp')
          expect(plan.why, `${key}: ${s.name}`).toBeUndefined()
          n++
        }
      }
    }
    expect(n).toBeGreaterThan(15)
  })
})

describe('readingOf', () => {
  test('held on the rerun is a flake', () => expect(readingOf('pass', 'pass')).toBe('flake'))
  test('red on both is the world moving', () => expect(readingOf('fail', 'fail')).toBe('no-fault'))
  test('green then, red now is a real red', () => expect(readingOf('fail', 'pass')).toBe('confirmed'))
  test('no older green, or no such check then, is said as that', () => {
    expect(readingOf('fail', 'none')).toBe('no-baseline')
    expect(readingOf('fail', 'missing')).toBe('new-check')
  })
})

describe('scriptsIn', () => {
  test('names the script files a command reads', () => {
    expect(scriptsIn('bun scripts/a.ts\nbun scripts/lib/b.mjs --x && bash scripts/c.sh')).toEqual([
      'scripts/a.ts',
      'scripts/lib/b.mjs',
      'scripts/c.sh',
    ])
  })
})
