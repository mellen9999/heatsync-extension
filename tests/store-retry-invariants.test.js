/**
 * publish.js, the hourly retry script and its systemd units name the same things in three files:
 * the code a store answers while it still reviews the last version, the summary line that says a
 * leg landed, and the timer publish.js arms. A rename in one file would leave the retry crying
 * failure every hour (the chrome-only run once read "firefox: not attempted" as its own failure).
 */
import { describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EDGE_LOCKED } from '../scripts/lib/edge-addons.js'

const ROOT = join(import.meta.dir, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')
const PUBLISH = read('scripts/publish.js')
const RETRY = read('scripts/store-retry-publish.sh')
const SERVICE = read('scripts/systemd/heatsync-store-retry@.service')

const retryLocks = Object.fromEntries([...RETRY.matchAll(/^\s+(\w+)\) LOCKED='(\w+)'/gm)].map((m) => [m[1], m[2]]))
const summaryLabels = Object.fromEntries(
  [...PUBLISH.matchAll(/line\('(\w+ *)', results\.(\w+)\)/g)].map((m) => [m[2], m[1]]),
)

describe('store retry', () => {
  test('the retry waits on the codes publish.js arms it for', () => {
    expect(retryLocks).toEqual({ chrome: 'ITEM_NOT_UPDATABLE', edge: EDGE_LOCKED })
    expect(PUBLISH).toContain("STORE_LOCKED = { chrome: 'ITEM_NOT_UPDATABLE', edge: EDGE_LOCKED }")
  })

  test("the retry's success check matches the summary line publish.js prints", () => {
    for (const store of Object.keys(retryLocks)) {
      const line = `  ${summaryLabels[store]}: published — pending review (hours-to-days)`
      expect(new RegExp(`^  ${store} *: published`).test(line)).toBe(true)
      const same = `  ${summaryLabels[store]}: already holds this version — nothing new to submit`
      expect(new RegExp(`^  ${store} *: already holds this version`).test(same)).toBe(true)
    }
    expect(PUBLISH).toContain("if (r.status === 'published') return console.log(`  ${label}: published —")
    expect(PUBLISH).toContain("if (r.status === 'same') return console.log(`  ${label}: already holds this version")
  })

  test('the retry runs the version publish.js armed it for, and not at the moment it is armed', () => {
    // main may not hold the release commit yet when publish.js arms the timer
    expect(PUBLISH).toContain('`store-retry-${store}.version`')
    expect(RETRY).toContain('ARMED="$(dirname "$LOG")/store-retry-$STORE.version"')
    expect(PUBLISH).toContain("join(homedir(), '.local', 'state', 'heatsync')")
    expect(RETRY).toContain('LOG=/home/mellen/.local/state/heatsync/store-retry.log')
    // a boot-relative trigger already in the past fires the instant the timer is enabled
    const timer = read('scripts/systemd/heatsync-store-retry@.timer')
    expect(timer).not.toMatch(/OnBootSec|OnStartupSec/)
    expect(timer).toContain('OnActiveSec=1h')
  })

  test('publish.js arms the timer the units define, and the service runs the script that exists', () => {
    expect(PUBLISH).toContain('const timer = `heatsync-store-retry@${store}.timer`')
    expect(RETRY).toContain('TIMER="heatsync-store-retry@$STORE.timer"')
    expect(SERVICE).toContain('ExecStart=%h/projects/heatsync-extension/scripts/store-retry-publish.sh %i')
    expect(statSync(join(ROOT, 'scripts/store-retry-publish.sh')).mode & 0o111).toBeTruthy()
  })
})

describe('store retry failure log', () => {
  test('a failure with no summary line still logs why', () => {
    expect(RETRY).toContain(`[ -n "$why" ] || why=$(grep -v '^[[:space:]]*$' <<<"$out" | tail -3`)
    expect(RETRY).toContain('say "FAILED: $1"')
  })
})

describe('store retry ships the released artifact', () => {
  // the retry once rebuilt the tag and re-ran the whole suite days later: the changelog and the
  // site checkout's shared files had moved, so it failed 15 hours running on a good release
  test('the retry uploads the release asset and never builds or tests', () => {
    expect(RETRY).toContain('gh release download "$TAG"')
    expect(RETRY).toContain('sha256sum -c')
    expect(RETRY).toContain('--zip "$ZIP"')
    expect(RETRY).not.toMatch(/worktree add|bun install|build\.js/)
  })

  test('publish.js --zip skips the bump, the build and the suite', () => {
    const main = PUBLISH.slice(PUBLISH.indexOf('  let ver\n'), PUBLISH.indexOf('  const legs = {'))
    const zipBranch = main.slice(main.indexOf('if (opts.zip) {'), main.indexOf('} else {'))
    expect(zipBranch).not.toMatch(/runBuild|bumpVersion|verifyCheckVersions/)
    expect(main.slice(main.indexOf('} else {'))).toMatch(/runBuild[\s\S]*verifyCheckVersions/)
    expect(PUBLISH).toContain("if (opts.zip && (!['chrome', 'edge'].includes(opts.only) || !opts.version))")
  })

  test('a failure pings the owner through the alert rail, not just the log', () => {
    expect(RETRY).toContain('sync-bin/alert')
    expect(RETRY).toContain('fail "(rc=$rc) ${why:-no output}"')
  })
})

describe('store retry runs the newest version', () => {
  // a timer started by hand wrote no version, so the retry kept pushing a spent 1.7.203 for three
  // hours after 1.7.206 shipped: every run the store said "needs to be higher than 1.7.205"
  const pick = RETRY.split('\n').find((l) => l.startsWith('VERSION="${2:-'))
  const run = (armed, main, arg = '') => {
    const dir = mkdtempSync(join(tmpdir(), 'hs-retry-'))
    const file = join(dir, 'armed')
    if (armed != null) writeFileSync(file, `${armed}\n`)
    const script = `set -- x ${arg}\nARMED='${file}'\nMAIN_VERSION='${main}'\n${pick}\necho "$VERSION"`
    try {
      return execFileSync('bash', ['-c', script], { encoding: 'utf8' }).trim()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  test('an armed version older than main gives way to main', () => {
    expect(run('1.7.203', '1.7.206')).toBe('1.7.206')
  })
  test('an armed version main does not hold yet is the one run', () => {
    expect(run('1.7.207', '1.7.206')).toBe('1.7.207')
    expect(run('1.7.10', '1.7.9')).toBe('1.7.10')
  })
  test('no armed version runs main; a version given by hand wins', () => {
    expect(run(null, '1.7.206')).toBe('1.7.206')
    expect(run('junk', '1.7.206')).toBe('1.7.206')
    expect(run('1.7.207', '1.7.206', '1.7.205')).toBe('1.7.205')
  })
  test('a version the store took is spent: the file goes with the timer', () => {
    const doneNow = RETRY.slice(RETRY.indexOf('done_now() {'), RETRY.indexOf('\n}\n', RETRY.indexOf('done_now() {')))
    expect(doneNow).toContain('rm -f "$ARMED"')
  })
  test('publish.js arms the retry for any failed chrome or edge leg, not only a locked one', () => {
    expect(PUBLISH).toContain('if (willPublish && STORE_LOCKED[store]) {')
    expect(PUBLISH).toContain('armRetry(store, ver, locked)')
  })
})
