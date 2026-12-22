// ci.yml was one 34-minute job; it is now parallel jobs on shared build artifacts. Splitting a job is how
// a check gets dropped without anyone deciding to: every command the serial job ran must still be a step
// somewhere, and the one gate (`build-and-test`) must wait on every job that carries one.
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
  ['bun run build.js --minify', 'build-chrome'],
  ['git diff --exit-code --stat -- chrome/', 'build-chrome'],
  ['bun run build.js firefox --minify', 'build-firefox'],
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
  ['bun scripts/render-extension.ts', 'render'],
  ...[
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
    'render-ctx-reload',
  ].map((s) => [`bun scripts/${s}.ts`, 'emotes']),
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

  test('the render suite is four shards, and the job hands each its own', () => {
    expect(ci.jobs.render.strategy.matrix.shard).toEqual([1, 2, 3, 4])
    expect(ci.jobs.render.strategy['fail-fast']).toBe(false)
    expect(steps('render').find((s) => s.run === 'bun scripts/render-extension.ts').env.RENDER_SHARD).toBe(
      '${{ matrix.shard }}/4',
    )
  })

  test('every job that reads a build downloads it, and needs the job that made it', () => {
    const wants = {
      'bundle-budget': ['build-chrome', 'build-firefox'],
      smoke: ['build-chrome', 'build-firefox'],
      render: ['build-chrome'],
      emotes: ['build-chrome'],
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
