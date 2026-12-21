/**
 * The nightly's page says what broke (scripts/e2e/page-words.ts). On 12-17 the log held "panel not on
 * screen" four times in s7 and "panel gone while set" ninety times in s13, and the page said only
 * "nightly-heap FAILED". Reports here are shaped like that night's.
 */
import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { failedJobsOf, REASON_MAX, shapeOf, slim, wordsOf } from '../scripts/e2e/page-words.ts'

const S7 = 's7 host themes, sizes, zoom'
const S13 = 's13 every setting flipped on each site'
const f = (scenario, what, check) => ({ scenario, what, ...(check ? { check } : {}) })

/** the sites shard of 12-17: kick's panel off screen at every size, twitch and youtube fine */
const sites = {
  findings: ['1280x720', '1600x900', '1920x1080', '2560x1440'].map((s) =>
    f(S7, `kick ${s} light: panel not on screen`, `kick ${s} light`),
  ),
  passes: ['twitch', 'youtube'].flatMap((h) =>
    ['1280x720', '1600x900', '1920x1080', '2560x1440'].map(
      (s) => `${S7}: ${h} ${s} light: panel on screen, clear of the video, every text run readable (40 checked)`,
    ),
  ),
}
/** the settings shard: every flip on kick says the panel is gone; the same flips on twitch hold */
const settings = {
  findings: Array.from({ length: 90 }, (_, i) =>
    f(S13, `kick fontSize=${i}: panel gone while set; set back: panel gone`, `kick fontSize=${i}`),
  ),
  passes: Array.from({ length: 30 }, (_, i) => `${S13}: twitch fontSize=${i}: held`),
}

describe('what a finding is, in words', () => {
  test('the size of a panel that is not usable is said as a size', () => {
    expect(shapeOf('kick 1280x720 light: panel 340x0 off screen')).toBe('panel 340x0 off screen')
    expect(shapeOf('x: panel too small to use (340x0)')).toBe('panel 340x0 too small')
    expect(shapeOf('kick 1280x720 light: panel not on screen')).toBe('panel off screen')
  })

  test('the other shapes the nightly sees', () => {
    expect(shapeOf('kick fontSize=10: panel gone while set; set back: panel gone')).toBe('panel gone')
    expect(shapeOf('kick browse: reached in-page reads as a channel page or squeezes the panel')).toBe(
      'browse page squeezes the panel',
    )
    expect(shapeOf('ff kick: browse reached in-page reads as a channel page, shows the panel or reserves a column')).toBe(
      'browse page shows the panel',
    )
    expect(shapeOf('round 0: kick browse reached in-page shows the panel, reserves a column, or reads as a channel')).toBe(
      'browse page shows the panel',
    )
    expect(shapeOf('s16 kick x: threw: click: Timeout 10000ms exceeded')).toBe('click timeout')
    expect(shapeOf('kick: the panel is not up on a live page')).toBe('panel not up')
    expect(shapeOf('kick: crashed in "host hotkeys"')).toBe('crashed')
    expect(shapeOf('something nobody named')).toBe('other')
  })
})

describe('the page, 12-17', () => {
  test('kick in full, with N of N, and the hosts that are fine', () => {
    const r = wordsOf([sites, settings], ['e2e-live'])
    expect(r).toBe('kick: panel gone 90/90 (s13), panel off screen 4/4 (s7); twitch + youtube ok')
    expect(r.length).toBeLessThanOrEqual(REASON_MAX)
  })

  test('a host with several shapes in a scenario counts each against the checks that ran there', () => {
    const r = wordsOf([
      {
        findings: [
          f('s16-kick channels', 'kick a: threw: click: Timeout 5000ms exceeded'),
          f('s16-kick channels', 'kick b: panel gone'),
        ],
        passes: ['s16-kick channels: kick c: held', 's16-kick channels: kick d: held'],
      },
    ])
    expect(r).toBe('kick: click timeout 1/4 (s16-kick), panel gone 1/4 (s16-kick)')
  })

  test('a different job red alongside is named first', () => {
    expect(wordsOf([sites], ['heap-quick', 'e2e-live'])).toBe(
      'heap-quick red; kick: panel off screen 4/4 (s7); twitch + youtube ok',
    )
  })

  test('only a job that is not e2e-live red: its name, no invented findings', () => {
    expect(wordsOf([], ['contracts'])).toBe('contracts red')
  })

  test('e2e-live red with no report left says that', () => {
    expect(wordsOf([], ['e2e-live'])).toBe('e2e-live red, no finding in any report')
  })

  test('more than three shapes on a host: the biggest three, then how many more', () => {
    const many = {
      findings: ['panel gone', 'panel not on screen', 'threw: click: Timeout', 'scenario crashed', 'contrast low'].map(
        (t, i) => f(`s${i + 1} x`, `kick ${t}`),
      ),
      passes: [],
    }
    expect(wordsOf([many])).toMatch(/\+2 more$/)
  })

  test('never longer than the intake takes', () => {
    const wide = {
      findings: Array.from({ length: 40 }, (_, i) =>
        f(`s${i} x`, `${['kick', 'twitch', 'youtube'][i % 3]} panel ${i}x0 off screen`),
      ),
      passes: [],
    }
    expect(wordsOf([wide], ['heap-quick', 'contracts', 'supply-chain', 'e2e-live']).length).toBeLessThanOrEqual(
      REASON_MAX,
    )
  })
})

describe('the needs context', () => {
  test('failed and cancelled jobs, nothing else', () => {
    expect(
      failedJobsOf({
        'heap-quick': { result: 'success' },
        contracts: { result: 'failure' },
        'e2e-live': { result: 'cancelled' },
        'supply-chain': { result: 'skipped' },
      }),
    ).toEqual(['contracts', 'e2e-live'])
  })
})

describe('the command', () => {
  test("reads each shard's report, leaves the trial shard out, writes the reason", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hs-words-'))
    try {
      for (const [shard, rep] of [
        ['sites', sites],
        ['reader', { findings: [f('s20 x', 'kick: no channel was busy enough')], passes: [] }],
      ]) {
        mkdirSync(join(dir, `e2e-report-${shard}`))
        writeFileSync(join(dir, `e2e-report-${shard}`, 'report.json'), JSON.stringify(rep))
      }
      mkdirSync(join(dir, 'e2e-report-broken'))
      writeFileSync(join(dir, 'e2e-report-broken', 'report.json'), '{nope')
      const p = Bun.spawnSync([
        'bun',
        join(import.meta.dir, '..', 'scripts', 'e2e', 'page-words.ts'),
        dir,
        '--needs',
        JSON.stringify({ 'e2e-live': { result: 'failure' } }),
      ])
      expect(p.stdout.toString().trim()).toBe('kick: panel off screen 4/4 (s7); twitch + youtube ok')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the nightly workflow', () => {
  const yml = readFileSync(join(import.meta.dir, '..', '.github', 'workflows', 'nightly-heap.yml'), 'utf8')
  const notify = yml.slice(yml.indexOf('  notify-failure:'))

  test("every e2e shard keeps its report, whatever the shard's end", () => {
    expect(yml).toMatch(
      /- name: upload the slim report\n {8}if: \$\{\{ !cancelled\(\) \}\}\n {8}uses: actions\/upload-artifact@[0-9a-f]{40}/,
    )
    expect(yml).toContain('name: e2e-report-${{ matrix.shard }}')
    // the full report never leaves the runner: only the slim one is uploaded
    expect(yml).toContain('path: ${{ runner.temp }}/e2e/report-slim.json')
    expect(yml).not.toMatch(/path: \$\{\{ runner\.temp \}\}\/e2e\/report\.json/)
    expect(yml).toMatch(/page-words\.ts --slim/)
  })

  test('the page carries a reason, built from the reports and the jobs that failed', () => {
    expect(notify).toContain('pattern: e2e-report-*')
    expect(notify).toContain('NEEDS: ${{ toJSON(needs) }}')
    expect(notify).toContain('--arg reason "$REASON"')
    expect(notify).toContain('reason: $reason')
  })

  test('the words are only ever handed to the shell by the environment', () => {
    expect(notify).toContain('REASON: ${{ steps.words.outputs.reason }}')
    expect(notify.replace('REASON: ${{ steps.words.outputs.reason }}', '')).not.toContain('steps.words.outputs')
  })

  test('the alert goes even when building the words fails', () => {
    const before = notify.slice(0, notify.indexOf('- name: spool alert'))
    for (const step of before.split(/\n {6}- /).slice(1)) expect(step).toContain('continue-on-error: true')
  })
})

describe('what the nightly uploads', () => {
  const SECRET = 'someviewer: buy my coins https://example.test/u?token=abc123'
  const dirty = {
    findings: [
      f(S7, `kick 1600x900 light: panel not on screen (row said "${SECRET}")`, `kick 1600x900 light ${SECRET}`),
      f(
        's31 signed-out release gate on the real hosts',
        `twitch: the walk finished without a crash — TimeoutError: click: Timeout 5000ms exceeded. ${SECRET}`,
      ),
    ],
    passes: [
      `${S7}: twitch 1600x900 light: panel on screen — row "${SECRET}"`,
      `s2 a thing: nothing about a host ${SECRET}`,
    ],
  }

  test('the slim report holds no check text, only which scenario, which host, what shape', () => {
    const out = JSON.stringify(slim(dirty))
    expect(out).not.toContain('someviewer')
    expect(out).not.toContain('example.test')
    expect(out).not.toContain('abc123')
    expect(slim(dirty).findings[0]).toEqual({ scenario: 's7', host: 'kick', shape: 'panel off screen' })
    expect(slim(dirty).findings[1].shape).toBe('click timeout')
  })

  test('the page says the same thing from the slim report as from the full one', () => {
    for (const r of [sites, settings, dirty]) expect(wordsOf([slim(r)], ['e2e-live'])).toBe(wordsOf([r], ['e2e-live']))
    expect(wordsOf([slim(sites), slim(settings)])).toBe(wordsOf([sites, settings]))
  })
})
