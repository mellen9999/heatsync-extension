/**
 * a new chrome version replaces the one still in review: the locked upload answer cancels that
 * review (v2 cancelSubmission) and sends the new version once more. No publisher id, a failed
 * cancel or a failed resend all fall back to the hourly retry, loudly. Dry runs touch no network.
 */
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CWS_LOCKED, publishChrome } from '../scripts/lib/chrome-store.js'

const ITEM = 'itemid123'
const ZIP = join(mkdtempSync(join(tmpdir(), 'cwscancel-')), 'x.zip')
writeFileSync(ZIP, 'zip')
const CREDS = { CWS_CLIENT_ID: 'a', CWS_CLIENT_SECRET: 'b', CWS_REFRESH_TOKEN: 'c', CWS_PUBLISHER_ID: 'pub456' }
const json = (o, status = 200) => new Response(JSON.stringify(o), { status })
const LOCKED = { uploadState: 'FAILURE', itemError: [{ error_code: CWS_LOCKED, error_detail: 'in review' }] }

/** scripted store: `uploads` answers each upload in turn; cancel answers `cancel` */
function store({
  uploads,
  cancel = () => new Response('', { status: 200 }),
  publish = () => json({ status: ['OK'] }),
}) {
  const calls = []
  let up = 0
  const fetchImpl = async (url, init = {}) => {
    const u = String(url)
    calls.push(`${init.method || 'GET'} ${u}`)
    if (u.includes('oauth2')) return json({ access_token: 'tok' })
    if (u.includes('uploadType=media')) return json(uploads[Math.min(up++, uploads.length - 1)])
    if (u.includes(':cancelSubmission')) return cancel()
    if (u.endsWith('/publish')) return publish()
    throw new Error(`unexpected ${u}`)
  }
  return { calls, deps: { fetchImpl, waitMs: 0, log: () => {} } }
}
const run = (s, creds = CREDS) => publishChrome({ zipPath: ZIP, creds, itemId: ITEM, deps: s.deps })
const count = (calls, needle) => calls.filter((c) => c.includes(needle)).length

describe('chrome: a new version replaces the one in review', () => {
  test('a locked upload cancels once on the v2 path, then uploads + publishes again', async () => {
    const s = store({ uploads: [LOCKED, { uploadState: 'SUCCESS' }] })
    await run(s)
    const cancels = s.calls.filter((c) => c.includes(':cancelSubmission'))
    expect(cancels).toEqual([
      `POST https://chromewebstore.googleapis.com/v2/publishers/pub456/items/${ITEM}:cancelSubmission`,
    ])
    expect(count(s.calls, 'uploadType=media')).toBe(2)
    expect(s.calls.filter((c) => c.endsWith('/publish')).length).toBe(1)
    expect(s.calls.findIndex((c) => c.includes(':cancel'))).toBeLessThan(
      s.calls.findLastIndex((c) => c.includes('uploadType')),
    )
  })

  test('no publisher id: no cancel, the retry is armed', async () => {
    const s = store({ uploads: [LOCKED] })
    const { CWS_PUBLISHER_ID, ...noId } = CREDS
    const err = await run(s, noId).catch((e) => e)
    expect(count(s.calls, ':cancelSubmission')).toBe(0)
    expect(count(s.calls, 'uploadType=media')).toBe(1)
    expect(err.locked).toBe(true)
  })

  test('a failed cancel falls back to the retry without a second upload', async () => {
    const s = store({ uploads: [LOCKED], cancel: () => new Response('nope', { status: 403 }) })
    const err = await run(s).catch((e) => e)
    expect(count(s.calls, ':cancelSubmission')).toBe(1)
    expect(count(s.calls, 'uploadType=media')).toBe(1)
    expect(err.locked).toBe(true)
  })

  test('a resend that is still refused is tried once only, then the retry is armed', async () => {
    const s = store({ uploads: [LOCKED, LOCKED] })
    const err = await run(s).catch((e) => e)
    expect(count(s.calls, ':cancelSubmission')).toBe(1)
    expect(count(s.calls, 'uploadType=media')).toBe(2)
    expect(err.locked).toBe(true)
  })

  test('another upload failure is not a lock: no cancel, no retry', async () => {
    const s = store({
      uploads: [{ uploadState: 'FAILURE', itemError: [{ error_code: 'PKG_INVALID', error_detail: 'x' }] }],
    })
    const err = await run(s).catch((e) => e)
    expect(count(s.calls, ':cancelSubmission')).toBe(0)
    expect(err.locked).toBeUndefined()
  })
})

describe('publish.js dry run', () => {
  test('logs the cancel it would make and makes no store call', () => {
    const home = mkdtempSync(join(tmpdir(), 'cwshome-'))
    const dir = join(home, '.config', 'heatsync')
    Bun.spawnSync(['mkdir', '-p', dir])
    const env = join(dir, 'publish.env')
    writeFileSync(env, 'CWS_CLIENT_ID=a\nCWS_CLIENT_SECRET=b\nCWS_REFRESH_TOKEN=c\n', { mode: 0o600 })
    const p = Bun.spawnSync(['bun', 'scripts/publish.js', '--chrome-only', '--zip', ZIP, '--version', '9.9.9'], {
      cwd: join(import.meta.dir, '..'),
      env: { ...process.env, HOME: home, https_proxy: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9' },
    })
    const out = p.stdout.toString()
    expect(out).toContain('[dry-run] chrome:')
    expect(out).toContain('cancelSubmission')
    expect(out).not.toContain('refreshing access token')
    expect(p.exitCode).toBe(0)
  })
})
