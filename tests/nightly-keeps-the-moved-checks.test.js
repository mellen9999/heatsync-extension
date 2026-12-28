// the checks a push no longer runs live here instead, and a release waits for them (docs/RELEASING.md).
// moving a check is how it gets dropped without anyone deciding to: each must still be a step of the
// nightly, the heartbeat fire must not run the slow ones, and the red-night trace must be wired.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const nightly = Bun.YAML.parse(readFileSync(join(root, '.github', 'workflows', 'nightly-heap.yml'), 'utf8'))
const text = readFileSync(join(root, '.github', 'workflows', 'nightly-heap.yml'), 'utf8')
const steps = (job) => nightly.jobs[job].steps ?? []
const runs = (job) =>
  steps(job)
    .map((s) => s.run ?? '')
    .join('\n')
    .split('\n')
    .map((l) => l.trim())

const HEARTBEAT = '17 21 * * *'
const FULL_ONLY = ['heap-quick', 'browser-suites', 'render', 'emotes', 'latency-counts', 'e2e-live']
const ALWAYS = ['range', 'contracts', 'supply-chain']

describe('the nightly carries what moved out of ci', () => {
  test('render: four shards, each handed its own, on the chrome build', () => {
    expect(nightly.jobs.render.strategy.matrix.shard).toEqual([1, 2, 3, 4])
    expect(nightly.jobs.render.strategy['fail-fast']).toBe(false)
    expect(steps('render').find((s) => s.run === 'bun scripts/render-extension.ts').env.RENDER_SHARD).toBe(
      '${{ matrix.shard }}/4',
    )
    expect(runs('render')).toContain('bun run build.js chrome --minify --no-test')
  })

  test('emotes: every script ci used to run', () => {
    for (const s of [
      'render-emote-collisions',
      'render-emote-collisions-native',
      'render-emote-collisions-kick',
      'render-emote-favorites',
      'render-emote-big',
      'render-emote-stack-open',
      'render-emote-clock',
      'render-tab-cycle',
      'render-tab-cycle-kick',
      'render-tab-slow',
      'render-return-tail',
      'render-bare-names',
      'render-picker-scroll',
      'render-ctx-reload',
      'render-send-matrix',
    ]) {
      expect(runs('emotes'), s).toContain(`bun scripts/${s}.ts`)
    }
  })

  test('latency counts: the gate against scripts/latency-counts.json', () => {
    expect(runs('latency-counts')).toContain('bun scripts/latency-ext.ts --counts')
  })

  test('bun audit and gitleaks, every night', () => {
    expect(runs('supply-chain')).toContain('scripts/audit-high.sh')
    expect(steps('supply-chain').some((s) => String(s.uses).startsWith('gitleaks/gitleaks-action@'))).toBe(true)
  })

  test('none of it is softened', () => {
    for (const job of ['render', 'emotes', 'latency-counts']) {
      expect(JSON.stringify(nightly.jobs[job]), job).not.toMatch(/continue-on-error|\|\| true/)
    }
  })
})

describe('the heartbeat fire', () => {
  test('is a heartbeat: the slow jobs skip on it, contracts + supply-chain + range do not', () => {
    for (const j of FULL_ONLY) expect(nightly.jobs[j].if, j).toContain(HEARTBEAT)
    for (const j of ALWAYS) expect(nightly.jobs[j].if, j).toBeUndefined()
    // one entry per fire: github names the entry that fired a run, a joined '17 9,21' could not be told apart
    expect(nightly.on.schedule.map((c) => c.cron).sort()).toEqual(['17 21 * * *', '17 9 * * *'])
  })

  test('says so in its run name, so nothing takes it for a full night', () => {
    expect(nightly['run-name']).toContain('(heartbeat)')
    expect(nightly['run-name']).toContain(HEARTBEAT)
  })

  test('stays red while the newest full night is red', () => {
    expect(nightly.jobs.standing.if).toContain(HEARTBEAT)
    expect(runs('standing').join('\n')).toContain('exit 1')
  })
})

describe('the red-night trace', () => {
  test('runs after every check, whatever they did, only when one failed, and can read the runs', () => {
    const t = nightly.jobs.trace
    expect([t.needs].flat().sort()).toEqual([...FULL_ONLY, ...ALWAYS].sort())
    expect(t.if).toContain('always()')
    expect(t.if).toContain("'failure'")
    expect(t.permissions.actions).toBe('read')
    expect(runs('trace')).toContain('bun scripts/nightly/trace.ts')
    expect(t['timeout-minutes']).toBeLessThanOrEqual(180)
  })

  test('the range is written every night, never reds it, and hands the trace the last green sha', () => {
    const range = steps('range').find((s) => s.id === 'range')
    expect(range['continue-on-error']).toBe(true)
    expect(nightly.jobs.trace.steps.find((s) => s.run === 'bun scripts/nightly/trace.ts').env.LAST_GREEN).toContain(
      'needs.range.outputs.last_green',
    )
  })

  test('the page goes out at once: notify-failure does not wait for the trace', () => {
    expect([nightly.jobs['notify-failure'].needs].flat()).not.toContain('trace')
    expect(text).toContain('needs.range.outputs.words')
  })

  test('a failing step the trace cannot rerun is said, not skipped: setup steps keep their names', () => {
    for (const [key, job] of Object.entries(nightly.jobs)) {
      if (['range', 'trace', 'standing', 'notify-failure'].includes(key)) continue
      for (const s of job.steps ?? []) {
        if (s.name === 'install dependencies' || s.name === 'install chromium' || s.name === 'build') {
          expect(s.if, `${key}: "${s.name}" has an if, which the trace's replay skips`).toBeUndefined()
        }
      }
    }
  })
})
