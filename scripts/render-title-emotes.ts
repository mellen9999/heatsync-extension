/**
 * A went-live row draws its title with the streamer's own emotes, in a real Chromium against the BUILT extension
 * (twitch is never contacted: lines come over a local wss mock, every emote list is answered locally).
 *
 *   bun run build.js chrome --minify --no-test && bun scripts/render-title-emotes.ts
 *
 *   the checks are scripts/render/title-emotes.ts, shared with the firefox run
 */
import { rmSync } from 'node:fs'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'
import { titleEmoteChecks, titleMentionChecks } from './render/title-emotes'
import { titleSets } from './render/title-emotes-sets'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const html =
  '<!doctype html><html><head><title>fixture</title></head><body style="margin:0"><div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div></body></html>'

const CH = 'probechan'
const STREAMERS: [string, string] = ['streamerx', 'streamery']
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
const prof = mkTmp('hs-ext-titleemote-')
const c = await launchWithExtension(prof, [
  '--window-size=1500,900',
  `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
  '--ignore-certificate-errors',
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
])
try {
  const cors = { 'access-control-allow-origin': '*' }
  await c.route('https://heatsync.org/**', (r: any) => r.abort())
  for (const h of ['https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**'])
    await c.route(h, (r: any) => r.abort())
  // each room's twitch list, the route a joined room's set is read from
  await c.route('https://heatsync.org/api/emotes/twitch/channel/*', (r: any) => {
    const ch = new URL(r.request().url()).pathname.split('/').pop() || ''
    r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ emotes: titleSets(ch, CH) }) })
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
  await ep.evaluate(async (a: string) => {
    // @ts-ignore — extension page
    await chrome.storage.local.set({
      heatsync_multichat: { channels: [{ id: a, twitch: a, kick: '', youtube: '' }] },
      user_info: { username: 'probeuser' },
    })
  }, CH)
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

  let n = 0
  const driver: Parameters<typeof titleMentionChecks>[0] = {
    evaluate: (fn, arg) => p.evaluate(fn as any, arg),
    wait: (ms) => p.waitForTimeout(ms),
    goLive: (ch, title, game) =>
      toTab(
        { type: 'follow_stream_event', eventType: 'stream:online', channel: ch, platform: 'twitch', game, title, fresh: true },
        CH,
      ),
    line: (text) => {
      n++
      irc.push(
        `@badges=;color=#00FF00;display-name=Chatter;id=m${n};room-id=1;tmi-sent-ts=${Date.now()};user-id=100 :chatter!chatter@chatter.tmi.twitch.tv PRIVMSG #${CH} :${text}\r\n`,
      )
    },
    check,
    home: CH,
    streamers: STREAMERS,
    goSwitch: (ch: string, game: string, prevGame: string) =>
      toTab({ type: 'follow_stream_event', eventType: 'stream:update', channel: ch, platform: 'twitch', game, prevGame, fresh: true }, CH),
  }
  await titleEmoteChecks(driver)
  await titleMentionChecks(driver)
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
  console.error(`\n✗ ${failures.length} title emote check(s) failed`)
  process.exit(1)
}
console.log('\n✓ title emote checks passed')
process.exit(0)
