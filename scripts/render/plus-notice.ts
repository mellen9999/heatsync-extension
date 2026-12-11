// dev only: the plus notice in the built chrome ext, end to end against a fake heatsync.org. A `notification:new` frame
// of kind plus becomes a warn toast on the open chat tab, its button opens heatsync.org/plus in a new tab, the server is
// told it was shown (mark-read, type plus), the toolbar count does not move, and a reader who was away gets the same
// toast from the unread payload. Shots in /tmp/claude-1000/plus.
// (bun run build.js chrome --no-test first; bun scripts/render/plus-notice.ts)
import { mkdirSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, closeContext, fail, fixtureHtml, ok } from './lib'

const OUT = process.env.OUT || '/tmp/claude-1000/plus'
mkdirSync(OUT, { recursive: true })
const prof = mkTmp('hs-ext-plus-')
const c = await launchWithExtension(prof, ['--window-size=1900,1000'], { viewport: { width: 1700, height: 900 } })
try {
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
  }
  const json = (r: any, status: number, body: unknown) =>
    r.fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) })
  const marked: any[] = []
  const opened: string[] = []
  // what GET /api/notifications answers: a reader who was away gets the unread plus notice here
  let waiting: { code: string; until: string | null } | null = null
  await c.route('https://heatsync.org/**', (r: any) => {
    const u = new URL(r.request().url())
    if (u.pathname === '/plus') {
      opened.push(u.pathname)
      return r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>plus</title>plus' })
    }
    return r.abort()
  })
  await c.route('https://heatsync.org/api/**', (r: any) => {
    const req = r.request()
    const path = new URL(req.url()).pathname
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors })
    if (path === '/api/notifications/mark-read') {
      marked.push(req.postDataJSON())
      waiting = null
      return json(r, 200, { success: true })
    }
    if (path === '/api/notifications') return json(r, 200, { count: 0, notifications: [], plus_notice: waiting })
    return json(r, 404, {})
  })
  await c.route(PLATFORMS[0].glob, (r: any) =>
    r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }),
  )
  await c.addCookies([{ name: 'auth', value: 'harnesstoken0000', domain: 'heatsync.org', path: '/', secure: true }])
  let sw = c.serviceWorkers()[0]
  if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const seed = await c.newPage()
  await seed.goto(`chrome-extension://${id}/popup.html`)
  await seed.evaluate(async () => {
    // @ts-ignore extension page
    await chrome.storage.local.set({
      auth_token: 'harnesstoken0000',
      hs_tour_seen: true,
      heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
    })
  })
  await seed.close()
  const p = await c.newPage()
  const pageErrors: string[] = []
  p.on('pageerror', (e: unknown) => pageErrors.push(String(e).slice(0, 300)))
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('.hs-mc-tab[data-tab="settings"]', { timeout: 25_000 })
  await p.waitForTimeout(1500)

  const waitFor = async (what: string, check: () => boolean | Promise<boolean>, ms = 15_000) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (await check()) return
      await new Promise((r) => setTimeout(r, 100))
    }
    fail(`timed out waiting for ${what}`)
  }
  const toasts = () =>
    p.evaluate(() =>
      [...document.querySelectorAll('.hs-notif')]
        .filter((n) => n.querySelector('.hs-notif-toast-warn'))
        .map((n) => ({
          text: (n.querySelector('.hs-notif-toast-text') as HTMLElement).innerText.trim(),
          button: [...n.querySelectorAll('button')].map((b) => b.innerText.trim()),
        })),
    )
  const unread = () => sw.evaluate('unreadNotifCount')
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

  // ── the live frame: the three notices ────────────────────────────────────
  const until = new Date(Date.now() + 4 * 86400_000).toISOString()
  const frame = (code: string, u: string | null) => ({
    type: 'notification:new',
    kind: 'plus',
    code,
    until: u,
    content: 'server words',
    url: '/plus',
    created_at: new Date().toISOString(),
  })
  const before = await unread()
  await sw.evaluate((f: unknown) => (globalThis as any).handleWSMessage(f), frame('payment_failed', null))
  await waitFor('the payment toast', () => toasts().then((t) => t.length === 1))
  let t = await toasts()
  if (!/payment|pay/i.test(t[0].text)) fail(`payment_failed toast reads ${JSON.stringify(t[0].text)}`)
  if (!t[0].button.some((b) => b.includes('heatsync.org/plus'))) fail(`no plus button: ${JSON.stringify(t[0].button)}`)
  ok(`payment failed: ${JSON.stringify(t[0].text)} with ${JSON.stringify(t[0].button)}`)
  await p.screenshot({ path: `${OUT}/payment-failed.png` })
  await waitFor('mark-read', () => marked.length === 1)
  if (marked[0]?.type !== 'plus') fail(`mark-read body ${JSON.stringify(marked[0])}`)
  ok('the server was told it was shown: mark-read {type: plus}')
  if ((await unread()) !== before) fail(`the toolbar count moved: ${before} → ${await unread()}`)
  ok(`the toolbar count did not move (${before})`)

  // the button opens the plus page in a new tab
  const popup = c.waitForEvent('page', { timeout: 10_000 })
  await p.evaluate(() => {
    const b = [...document.querySelectorAll('.hs-notif button')].find((x) => (x as HTMLElement).innerText.includes('heatsync.org/plus'))
    ;(b as HTMLElement).click()
  })
  const tab = await popup
  await tab.waitForLoadState('domcontentloaded')
  if (new URL(tab.url()).pathname !== '/plus' || new URL(tab.url()).origin !== 'https://heatsync.org') {
    fail(`the button opened ${tab.url()}`)
  }
  ok(`the button opened ${tab.url()}`)
  await tab.close()

  // the other two carry the date, in the reader's format
  await sw.evaluate((f: unknown) => (globalThis as any).handleWSMessage(f), frame('ending', until))
  await waitFor('the ending toast', () => toasts().then((x) => x.some((y) => y.text.includes(date(until)))))
  ok(`ending names ${date(until)}`)
  await sw.evaluate((f: unknown) => (globalThis as any).handleWSMessage(f), frame('ended', until))
  await waitFor('the ended toast', () => toasts().then((x) => x.length >= 2))
  t = await toasts()
  ok(`ended: ${JSON.stringify(t.map((x) => x.text))}`)
  await p.screenshot({ path: `${OUT}/stacked.png` })

  // a frame with a code we do not know says nothing, and still is not a count
  const seen = (await toasts()).map((x) => x.text)
  await sw.evaluate((f: unknown) => (globalThis as any).handleWSMessage(f), frame('renewed', until))
  await p.waitForTimeout(600)
  const seenAfter = (await toasts()).map((x) => x.text)
  if (seenAfter.some((x) => !seen.includes(x))) fail(`an unknown plus code made a toast: ${JSON.stringify(seenAfter)}`)
  if ((await unread()) !== before) fail('an unknown plus code moved the toolbar count')
  ok('an unknown plus code makes no toast and no count')

  // ── away: the unread payload carries it, the same toast ─────────────────
  await p.reload({ waitUntil: 'domcontentloaded' })
  await p.waitForSelector('.hs-mc-tab[data-tab="settings"]', { timeout: 25_000 })
  await p.waitForTimeout(1500)
  marked.length = 0
  const ended = new Date(Date.now() - 86400_000).toISOString()
  waiting = { code: 'ended', until: ended }
  await sw.evaluate(() => (globalThis as any).hydrateUnreadNotifCount())
  await waitFor('the away toast', () => toasts().then((x) => x.some((y) => y.text.includes(date(ended)))))
  ok(`away: the unread payload became the toast naming ${date(ended)}`)
  await waitFor('the away mark-read', () => marked.length === 1)
  await p.screenshot({ path: `${OUT}/away.png` })

  // no chat tab open: nothing to show it on, so it stays unread (not marked) for the site or the next connect
  await p.close()
  marked.length = 0
  waiting = { code: 'payment_failed', until: null }
  await sw.evaluate(() => (globalThis as any).hydrateUnreadNotifCount())
  await new Promise((r) => setTimeout(r, 1200))
  if (marked.length) fail('a notice nobody saw was marked read')
  ok('no tab open: the notice stays unread, not marked read')
  if (pageErrors.length) fail(`page errors: ${JSON.stringify(pageErrors)}`)
  console.log(`\nshots: ${OUT}/*.png`)
} finally {
  await closeContext(c, 'plus', prof)
}
process.exit(0)
