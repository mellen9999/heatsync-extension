/**
 * With zebra on, the lines of a tab are gray and plain in turn, whatever is mixed in (a reply, an emote-only line, your
 * own line, a /me line, the youtube not-live row) and however the list is drawn: in a real Chromium against the BUILT
 * extension (twitch is never contacted: lines come over a local wss mock, youtube's answer is handed to the tab the way
 * the service worker hands it).
 *
 *   bun run build.js chrome --minify --no-test && bun scripts/render-zebra-rows.ts
 *
 *   the checks are scripts/render/zebra-rows.ts, shared with the firefox run
 */
import { rmSync } from 'node:fs'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'
import { zebraRowChecks } from './render/zebra-rows'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const html =
  '<!doctype html><html><head><title>fixture</title></head><body style="margin:0"><div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div></body></html>'

const CH = 'probechan'
const CH2 = 'sidechan'
const CH3 = 'histchan'
const failures: string[] = []
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) failures.push(msg)
}

let backlog: string[] | null = null
const irc = startMockIrc()
if (!irc) {
  console.log('SKIPPED — openssl missing, no cert for the mock irc server')
  process.exit(0)
}
const prof = mkTmp('hs-ext-zebra-')
const c = await launchWithExtension(prof, [
  '--window-size=1500,900',
  `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
  '--ignore-certificate-errors',
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
])
try {
  await c.route('https://heatsync.org/**', (r: any) => r.abort())
  for (const h of ['https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**'])
    await c.route(h, (r: any) => r.abort())
  // the history a room has when a tab opens: heatsync's recent-messages answer, the room's lines up to now
  await c.route('https://heatsync.org/api/recent-messages/**', (r: any) => {
    const room = new URL(r.request().url()).pathname.split('/').filter(Boolean).pop()
    const messages = (backlog ?? []).filter((l) => l.includes(` #${room} :`)).map((l) => l.trimEnd())
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ messages }) })
  })
  await c.route('https://static-cdn.jtvnw.net/**', (r: any) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
  await c.route('https://www.twitch.tv/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: html }))
  await c.addCookies([
    { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
    { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
  ])
  let sw = c.serviceWorkers()[0]
  if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const ep = await c.newPage()
  await ep.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
  await ep.evaluate(async ([a, b, d3]: string[]) => {
    // @ts-ignore — extension page
    await chrome.storage.local.set({
      heatsync_multichat: {
        channels: [
          { id: a, twitch: a, kick: '', youtube: '@sidehandle' },
          { id: b, twitch: b, kick: '', youtube: '@otherhandle' },
          { id: d3, twitch: d3, kick: '', youtube: '@thirdhandle' },
        ],
      },
      user_info: { username: 'probeuser' },
    })
    // @ts-ignore — extension page: the stripe is off by default; the guard keeps the once-only migration from turning it off
    const cur = (await chrome.storage.sync.get('ui_settings')).ui_settings || {}
    // @ts-ignore
    await chrome.storage.sync.set({ ui_settings: { ...cur, zebra: true, zebraOff_v1: true } })
  }, [CH, CH2, CH3])
  const toTab = (m: unknown, ch: string) =>
    ep.evaluate(
      ({ m, ch }: { m: unknown; ch: string }) =>
        new Promise<number>((res) => {
          // @ts-ignore — extension page
          chrome.tabs.query({}, (tabs: any[]) => {
            const hit = tabs.filter((t) => (t.url || '').includes(`twitch.tv/${ch}`))
            for (const t of hit) {
              // @ts-ignore
              chrome.tabs.sendMessage(t.id, m, () => void chrome.runtime.lastError)
            }
            res(hit.length)
          })
        }),
      { m, ch },
    )

  const p = await c.newPage()
  const errs: string[] = []
  p.on('pageerror', (e: unknown) => errs.push(String(e).slice(0, 300)))
  await p.goto(`https://www.twitch.tv/${CH}`, { waitUntil: 'load' })
  await p.waitForSelector('#hs-mc-messages', { timeout: 30_000 })
  await p.waitForTimeout(3000)

  await zebraRowChecks({
    evaluate: (fn, arg) => p.evaluate(fn as any, arg),
    wait: (ms) => p.waitForTimeout(ms),
    irc: (raw) => irc.push(raw),
    ytStatus: (ch, status) => toTab({ type: 'youtube_status', channelId: ch, status }, ch),
    send: async (text) => {
      await p.focus('#hs-mc-input')
      await p.keyboard.type(text)
      await p.keyboard.press('Enter')
      await p.waitForTimeout(600)
    },
    backlog: (l) => {
      backlog = l
    },
    check,
    note: (m) => failures.push(m),
    channels: [CH, CH2, CH3],
    open: async (ch) => {
      await p.goto(`https://www.twitch.tv/${ch}`, { waitUntil: 'load' })
      await p.waitForSelector('#hs-mc-messages', { timeout: 30_000 })
      await p.waitForTimeout(3000)
    },
  })
  if (process.env.SHOT) await p.locator('#hs-mc-messages').screenshot({ path: process.env.SHOT })
  check(!errs.length, `no page errors ${JSON.stringify(errs.slice(0, 2))}`)
} finally {
  try {
    await Promise.race([c.close(), new Promise((r) => setTimeout(r, 8000))])
  } catch (_) {}
  irc.stop()
  rmSync(prof, { recursive: true, force: true })
}
if (failures.length) {
  console.error(`\n✗ ${failures.length} zebra row check(s) failed`)
  process.exit(1)
}
console.log('\n✓ zebra row checks passed')
process.exit(0)
