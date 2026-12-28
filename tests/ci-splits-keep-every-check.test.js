// ci.yml was one 34-minute job; it is now parallel jobs on shared build artifacts, and the slow real-browser
// suites (render x4, emotes, action counts) run in nightly-heap.yml (tests/nightly-keeps-the-moved-checks.test.js
// holds them there). Splitting a job is how a check gets dropped without anyone deciding to: every command a push
// still runs must stay a step somewhere, and the one gate (`build-and-test`) must wait on every job that carries one.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ci = Bun.YAML.parse(readFileSync(join(import.meta.dir, '..', '.github', 'workflows', 'ci.yml'), 'utf8'))
const steps = (job) => ci.jobs[job].steps ?? []
const runs = (job) =>
  steps(job)
    .map((s) => s.run ?? '')
    .join('\n')

// command -> the job that runs it
const MUST_RUN = [
  ['bun run build.js --minify --no-test', 'build-chrome'],
  ['git diff --exit-code --stat -- chrome/', 'build-chrome'],
  ['bun run build.js firefox --minify --no-test', 'build-firefox'],
  // --no-test also skips the post-build file check, so it is a step of its own
  ['bun test tests/build.test.js', 'build-chrome'],
  ['git diff --exit-code --stat -- chrome/', 'build-firefox'],
  ['bun scripts/check-bundle-budget.ts', 'bundle-budget'],
  ['bun test --coverage --coverage-reporter=lcov', 'test'],
  ['bun scripts/coverage-floor.ts', 'test'],
  ['bunx @biomejs/biome check src/ tests/ build.js', 'static'],
  ['bunx @biomejs/biome check tests/ --error-on-warnings', 'static'],
  ['bun run typecheck', 'static'],
  ['node scripts/check-checkjs-ratchet.mjs', 'static'],
  ['bun tests/check-versions.js', 'static'],
  ['node scripts/type-signal.mjs', 'smoke'],
  ['bun scripts/smoke-extension.ts', 'smoke'],
  ['bun scripts/smoke-firefox.ts', 'smoke'],
]

describe('ci.yml keeps every check the serial job ran', () => {
  for (const [cmd, job] of MUST_RUN) {
    test(`${job} runs \`${cmd}\``, () => {
      expect(
        runs(job)
          .split('\n')
          .map((l) => l.trim()),
      ).toContain(cmd)
    })
  }

  test('nothing that fails a check is softened', () => {
    expect(readFileSync(join(import.meta.dir, '..', '.github', 'workflows', 'ci.yml'), 'utf8')).not.toMatch(
      /continue-on-error|\|\| true/,
    )
  })

  test('the unit suite runs once per push: in its own job, not inside a build', () => {
    for (const job of ['build-chrome', 'build-firefox']) {
      for (const step of steps(job).filter((x) => /build\.js/.test(x.run ?? '')))
        expect(step.run, job).toContain('--no-test')
    }
    const suiteRuns = Object.keys(ci.jobs).filter((j) => /(^|\n)\s*bun test --coverage/.test(runs(j)))
    expect(suiteRuns).toEqual(['test'])
  })

  test('the post-build file check still runs, on both builds, with its gate set', () => {
    const step = steps('build-chrome').find((x) => x.run === 'bun test tests/build.test.js')
    expect(step.env.HS_VERIFY_DIST).toBe('1')
    expect(steps('build-chrome').findIndex((x) => x === step)).toBeGreaterThan(
      steps('build-chrome').findIndex((x) => x.run === 'bun run build.js --minify --no-test'),
    )
  })

  test('the slow real-browser suites are not in ci: the nightly has them', () => {
    for (const job of ['render', 'emotes', 'latency']) expect(ci.jobs[job], job).toBeUndefined()
  })

  test('every job that reads a build downloads it, and needs the job that made it', () => {
    const wants = {
      'bundle-budget': ['build-chrome', 'build-firefox'],
      smoke: ['build-chrome', 'build-firefox'],
    }
    for (const [job, builds] of Object.entries(wants)) {
      expect([ci.jobs[job].needs].flat().sort(), job).toEqual(builds.sort())
      const downloaded = steps(job)
        .filter((s) => String(s.uses).startsWith('actions/download-artifact@'))
        .map((s) => s.with.name)
      expect(downloaded.sort(), job).toEqual(builds.map((b) => b.replace('build-', 'dist-')).sort())
    }
  })

  test('build-and-test is the gate: it waits on every job that carries a check, whatever they did', () => {
    const carriers = Object.keys(ci.jobs).filter(
      (j) => !['build-and-test', 'supply-chain', 'notify-failure'].includes(j),
    )
    expect([ci.jobs['build-and-test'].needs].flat().sort()).toEqual(carriers.sort())
    expect(ci.jobs['build-and-test'].if).toContain('always()')
    expect(
      steps('build-and-test')
        .map((s) => s.run)
        .join('\n'),
    ).toContain('= success')
  })
})
