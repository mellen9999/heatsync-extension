/**
 * The add-on is reloaded under an open twitch tab (an update, a restart of the worker): the orphaned page
 * reloads itself so it can come back, but never over a typist. A line half written in the page's own
 * composer holds the reload for as long as the box holds it (and for 10s after a key); the same page with
 * nobody typing reloads in 1-5s. The stand-in composer is a contenteditable the host owns (twitch's own
 * editor is one), because the panel's own box is torn down with the orphan and cannot be the witness.
 * Chromium only: firefox tears an orphan's timers down with it and never reloads the page (measured).
 */
import { rmSync } from 'node:fs'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const body = '<div id="host-box" contenteditable="true" style="height:40px;border:1px solid"></div><div class="right-column right-column--beside" id="rcol"></div>'
const html = `<!doctype html><html><head><title>fixture</title></head><body>${body}</body></html>`

const failures: string[] = []
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) failures.push(msg)
}

const irc = startMockIrc()
if (!irc) {
  console.log('SKIPPED — openssl missing, no cert for the mock irc server')
  process.exit(0)
}

/** a fresh browser with the add-on and a seeded panel: the add-on is reloaded once per browser (a reloaded unpacked add-on in the same profile does not mount again) */
async function withBrowser(run: (c: any, open: () => Promise<any>, reload: () => Promise<void>) => Promise<void>) {
  const prof = mkTmp('hs-ext-ctxreload-')
  const c = await launchWithExtension(prof, [
    '--window-size=1500,900',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc!.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ])
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    for (const h of ['https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**'])
      await c.route(h, (r: any) => r.abort())
    await c.route('https://www.twitch.tv/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: html }))
    await c.addCookies([
      { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'auth', value: 'harnessauth0000', domain: 'heatsync.org', path: '/', secure: true, httpOnly: true },
    ])
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(async () => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({ heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] }, user_info: { username: 'probeuser' } })
    })
    await seed.close()
    /** a page with a marker the page's world only keeps while it is not reloaded */
    const open = async () => {
      const p = await c.newPage()
      await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
      await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
      await p.waitForTimeout(2500)
      await p.evaluate(() => {
        ;(window as any).__marker = 'same page'
      })
      return p
    }
    await run(c, open, () => sw.evaluate(() => (globalThis as any).chrome.runtime.reload()).catch(() => {}))
  } finally {
    await c.close().catch(() => {})
    rmSync(prof, { recursive: true, force: true })
  }
}
const marker = (p: any) => p.evaluate(() => (window as any).__marker ?? null).catch(() => 'gone')
/** seconds until the page is no longer the one that was marked, or 0 for "still the same page after `max`" */
async function untilReloaded(p: any, max: number) {
  for (let t = 1; t <= max; t++) {
    await p.waitForTimeout(1000)
    if ((await marker(p)) !== 'same page') return t
  }
  return 0
}

try {
  // 1. nobody typing: the page reloads itself (1-5s, after the orphan's own teardown)
  await withBrowser(async (_c, open, reload) => {
    const p = await open()
    await reload()
    const t = await untilReloaded(p, 14)
    check(t > 0, `nobody typing: the orphaned page reloads itself (after ${t}s)`)
  })

  // 2. a line in the host's own composer: no reload while it is there, one soon after it is gone
  await withBrowser(async (_c, open, reload) => {
    const p = await open()
    await p.click('#host-box')
    await p.keyboard.type('gg that was close', { delay: 20 })
    await reload()
    await p.waitForTimeout(16_000)
    check((await marker(p)) === 'same page', 'a line in the focused composer: the page is still the same 16s after the reload')
    check((await p.evaluate(() => document.getElementById('host-box')?.textContent)) === 'gg that was close', 'and the line is still there')
    await p.evaluate(() => {
      const b = document.getElementById('host-box')
      if (b) b.textContent = ''
    })
    const t = await untilReloaded(p, 14)
    check(t > 0, `the box emptied: the page reloads (after ${t}s: the last key is 10s old, then a 2s ask)`)
  })
} finally {
  irc.close?.()
}
if (failures.length) {
  console.log(`\n${failures.length} failed`)
  process.exit(1)
}
console.log('\nall held')
process.exit(0)
