/**
 * Tab onto an emote whose picture is still downloading, in the panel composer, from a real keyboard: the chip
 * shows the emote's name (never an empty box, never the browser's broken-image glyph) until the picture lands,
 * then the picture replaces it. ("a lot of searched emotes are blank when tabbing thru because they take so long
 * to load".) The 7tv cdn here answers after 1.5s, and the host page resets img the way kick's does, so this
 * also holds the chip's look against a page that styles every img. render-tab-cycle.ts is the fast-cdn twin.
 */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
const E7 = (n: string) => `https://cdn.7tv.app/emote/${n}/1x.avif`
const NAMES7 = Array.from({ length: 7 }, (_, i) => `SlowFrog${i + 1}`)
// every picture is its own width, so what painted says which step it is for; earlier steps answer LATER (8 - n)
const widthOf = (name: string) => 20 + 6 * Number(name.replace('SlowFrog', ''))
const svgOf = (name: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${widthOf(name)}" height="32"><rect width="100%" height="100%" fill="#8888ff"/></svg>`
const body = '<div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div>'
const html = `<!doctype html><html><head><title>fixture</title><style>img{display:block;max-width:100%;height:auto;background:none;min-width:0}</style></head><body style="margin:0">${body}</body></html>`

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
const prof = mkTmp('hs-ext-tabslow-')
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
  // the room warm asks for the room's own pictures as soon as its list lands, seconds before any Tab: a SlowFrog
  // answer is held until the first Tab, then counts its delay from there, so the walk is always onto a picture
  // still on its way however early the warm asked
  let tabbing: () => void = () => {}
  const tabbed = new Promise<void>((res) => {
    tabbing = res
  })
  await c.route('https://cdn.7tv.app/**', async (r: any) => {
    const n = r.request().url().match(/SlowFrog(\d+)/)?.[1]
    if (n) await tabbed
    await new Promise((res) => setTimeout(res, n ? (8 - Number(n)) * 400 : 1500))
    await r.fulfill(n ? { status: 200, contentType: 'image/svg+xml', body: svgOf(`SlowFrog${n}`) } : { status: 200, contentType: 'image/png', body: PNG })
  })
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
    await chrome.storage.local.set({
      heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
      user_info: { username: 'probeuser' },
    })
  })
  await seed.close()
  const emotes = NAMES7.map((n) => ({ name: n, url: E7(n), source: '7tv', hash: n }))
  const p = await c.newPage()
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
  await p.waitForTimeout(2500)
  await sw.evaluate(async (list: unknown[]) => {
    // @ts-ignore — service worker globals
    channelEmotesMap['twitch/probechan'] = list
    // @ts-ignore
    channelEmotesFetchedAt['twitch/probechan'] = Date.now()
    // @ts-ignore
    await bgPersistChannelEmotes('twitch/probechan')
    // @ts-ignore
    broadcastToTabs({ type: 'channel_emotes_update', channelOwner: 'probechan', platform: 'twitch', emotes: list })
  }, emotes)
  await p.waitForTimeout(1500)

  // what is on screen in the box right now
  const look = () =>
    p.evaluate(() => {
      const img = document.querySelector<HTMLImageElement>('#hs-mc-input img.hs-cycling-emote')
      if (!img) return null
      return {
        name: img.dataset.emoteName || '',
        // complete with no pixels is a broken img: the browser draws its glyph. a file still on its way is not complete
        broken: img.complete && img.naturalWidth === 0,
        painted: img.complete && img.naturalWidth > 0,
        pending: img.dataset.pending !== undefined,
        stand: img.style.backgroundImage.startsWith('url("data:image/png'),
        width: Math.round(img.getBoundingClientRect().width),
        natural: img.naturalWidth,
        src: img.getAttribute('src') || '',
      }
    })
  await p.click('#hs-mc-input')
  await p.keyboard.type('SlowFr', { delay: 30 })
  const seen: string[] = []
  let allHeld = true
  // the in-place swap: one chip, seven Tabs in half a second, the earlier steps' pictures answering LATER than the last's.
  // At every look, a painted chip must hold the picture of the step it is ON (its width says which), never an earlier one's.
  const stale: string[] = []
  const judge = (s: Awaited<ReturnType<typeof look>>) => {
    if (s?.painted && s.natural !== widthOf(s.name)) stale.push(`${s.name}:${s.natural}`)
  }
  tabbing()
  for (let i = 0; i < 7; i++) {
    await p.keyboard.press('Tab')
    await p.waitForTimeout(60)
    const s = await look()
    judge(s)
    seen.push(`${s?.name}:${s?.painted ? 'pic' : s?.pending ? 'name' : 'EMPTY'}`)
    // inside picture-ready.js STAND_IN_AFTER_MS a step holds an emote square (no name yet: a picture a moment away
    // never flashes its name); past it, the name is drawn on a card
    if (!s || s.broken || s.width <= 8 || !(s.painted || (s.pending && (s.stand || s.width >= 20))) || !s.src.includes('cdn.7tv.app')) allHeld = false
    if (process.env.HS_SHOTS && i === 0) await p.locator('#hs-mc-input').screenshot({ path: `${process.env.HS_SHOTS}/tab-slow-waiting.png` })
  }
  // past the wait, the step still waiting on its picture shows its name on a card
  await p.waitForTimeout(220)
  const waited = await look()
  seen.push(`${waited?.name}:${waited?.painted ? 'pic' : waited?.pending ? (waited?.stand ? 'name' : 'square') : 'EMPTY'}`)
  if (!waited || !(waited.painted || (waited.pending && waited.stand))) allHeld = false
  const last = waited?.name
  check(allHeld, `panel: every Tab onto a slow picture shows a name or a picture, never a zero-width gap or a broken box (${seen.join(' | ')})`)
  check(seen.some((x) => x.endsWith(':name')), `panel: a name stood in at least once (${seen.join(' | ')})`)
  check(new Set(seen.map((x) => x.split(':')[0])).size === 7, `panel: seven Tabs were seven different steps on the one chip (${seen.join(' | ')})`)
  // every earlier step's picture lands while the chip is on the last step: watch until the last one's own is in
  let done = await look()
  for (let t = 0; t < 120 && !(done?.painted && done.name === last); t++) {
    await p.waitForTimeout(100)
    done = await look()
    judge(done)
  }
  check(stale.length === 0, `panel: a late picture for an earlier step never paints over the current step (${stale.join(' ') || 'none seen'})`)
  check(!!done && done.painted && !done.pending && !done.stand && done.name === last && done.natural === widthOf(last ?? ''), `panel: the chip ends on the last step's name and its own picture (${JSON.stringify(done)})`)
  // and it stays there: the slowest earlier picture (3.2s) has landed by now and must not replace it
  await p.waitForTimeout(1500)
  const after = await look()
  check(after?.name === last && after.natural === widthOf(last ?? ''), `panel: nothing moves it afterwards (${JSON.stringify(after)})`)
  check(!!done && done.width > 8, 'panel: and the chip has its width')
  if (process.env.HS_SHOTS) await p.locator('#hs-mc-input').screenshot({ path: `${process.env.HS_SHOTS}/tab-slow-done.png` })
  await p.close()
} finally {
  await c.close().catch(() => {})
  irc.close?.()
  rmSync(prof, { recursive: true, force: true })
}
if (failures.length) {
  console.log(`\n${failures.length} failed`)
  process.exit(1)
}
console.log('\nall held')
process.exit(0)
