/**
 * The card behind a channel tab, in a real Chromium against the BUILT extension (twitch is never contacted: chat comes
 * over a local wss mock, gql and heatsync's live lookup are answered locally).
 *
 *   bun run build.js chrome --minify --no-test && bun scripts/render-tab-card.ts
 *
 *   a. a pointer that only passes over a tab asks nothing and shows nothing (the dwell is 350ms)
 *   b. resting on it brings the card up: the twitch leg's preview picture, title, category, viewers and uptime; the
 *      kick leg that is not live is one dim offline line naming it
 *   c. one ask per leg for the hover (twitch's page, heatsync's lookup for kick): a second hover inside a minute asks nothing
 *   d. a click on the tab sends the card away and it stays away until the pointer has left the tab
 *   e. the card is the shared card's: square, one white border
 */
import { rmSync } from 'node:fs'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const html =
  '<!doctype html><html><head><title>fixture</title></head><body style="margin:0"><div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div></body></html>'
const CH = 'probechan'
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
const prof = mkTmp('hs-ext-tabcard-')
const c = await launchWithExtension(prof, [
  '--window-size=1500,900',
  `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
  '--ignore-certificate-errors',
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
])
const asked = { gql: 0, live: 0 }
try {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
  await c.route('https://heatsync.org/**', (r: any) => r.abort())
  for (const h of ['https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**'])
    await c.route(h, (r: any) => r.abort())
  await c.route('https://static-cdn.jtvnw.net/**', (r: any) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
  await c.route('https://www.twitch.tv/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: html }))
  await c.route('https://gql.twitch.tv/**', (r: any) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': '*' } })
    const q = String(r.request().postData() || '')
    if (!q.includes('broadcastSettings { title }')) return r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: '{"data":{}}' })
    asked.gql++
    const started = new Date(Date.now() - (2 * 3600 + 5 * 60) * 1000).toISOString()
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: cors,
      body: JSON.stringify({ data: { user: { displayName: 'ProbeChan', stream: { type: 'live', viewersCount: 1234, createdAt: started, game: { name: 'Chess' } }, broadcastSettings: { title: 'ranked blitz grind' } } } }),
    })
  })
  await c.route('https://heatsync.org/api/live/info*', (r: any) => {
    asked.live++
    r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ isLive: false, exists: true, displayName: 'KickChan', title: 'last night', gameName: 'Just Chatting' }) })
  })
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
      heatsync_multichat: { channels: [{ id: a, twitch: a, kick: 'kickchan', youtube: '' }] },
      user_info: { username: 'probeuser' },
    })
  }, CH)

  const p = await c.newPage()
  const errs: string[] = []
  p.on('pageerror', (e: unknown) => errs.push(String(e).slice(0, 300)))
  await p.goto(`https://www.twitch.tv/${CH}`, { waitUntil: 'load' })
  await p.waitForSelector(`#hs-mc-tabbar .hs-mc-tab[data-tab="${CH}"], .hs-mc-tab[data-tab="${CH}"]`, { timeout: 30_000 })
  await p.waitForTimeout(3000)
  const TAB = `.hs-mc-tab[data-tab="${CH}"]`
  const card = () =>
    p.evaluate(() => {
      const el = document.querySelector('#hs-user-tooltip.visible .hs-tabcard') as HTMLElement | null
      if (!el) return null
      const cs = getComputedStyle(el)
      return {
        text: el.innerText,
        img: (el.querySelector('img') as HTMLImageElement | null)?.src || '',
        radius: cs.borderTopLeftRadius,
        border: cs.borderTopWidth + ' ' + cs.borderTopColor,
      }
    })

  // a. passing over a tab: nothing
  await p.hover(TAB)
  await p.waitForTimeout(120)
  await p.mouse.move(700, 600)
  await p.waitForTimeout(600)
  check((await card()) === null && asked.gql === 0 && asked.live === 0, `a. a pass over the tab shows nothing and asks nothing (gql ${asked.gql}, live ${asked.live})`)

  // b. resting on it
  await p.hover(TAB)
  let seen: Awaited<ReturnType<typeof card>> = null
  for (let i = 0; i < 40 && !seen; i++) {
    await p.waitForTimeout(150)
    seen = await card()
  }
  check(!!seen, 'b. resting on the tab brings the card up')
  console.log(`  ${JSON.stringify(seen)}`)
  check(/ranked blitz grind/.test(seen?.text || '') && /Chess/.test(seen?.text || ''), 'b. the twitch leg: title and category')
  check(/1234 watching|1\.2k watching/.test(seen?.text || '') && /2h05m|2h04m|2h06m/.test(seen?.text || ''), 'b. viewers and uptime')
  check(/live_user_probechan-320x180\.jpg/.test(seen?.img || ''), `b. twitch's own preview picture (${seen?.img})`)
  check(/kickchan/i.test(seen?.text || '') && /offline/.test(seen?.text || ''), 'b. the kick leg that is not live is one offline line naming it')
  check(seen?.radius === '0px' && /^1px /.test(seen?.border || ''), `e. square, one border (${seen?.radius}, ${seen?.border})`)

  // c. leave, come back inside a minute: nothing new asked
  const before = { ...asked }
  await p.mouse.move(700, 600)
  await p.waitForTimeout(400)
  await p.hover(TAB)
  for (let i = 0; i < 20 && !(await card()); i++) await p.waitForTimeout(150)
  check(!!(await card()), 'c. the card comes up again')
  check(asked.gql === before.gql && asked.live === before.live && asked.gql === 1 && asked.live === 1, `c. one ask per leg for the whole stay (gql ${asked.gql}, live ${asked.live})`)

  // d. a click sends it away until the pointer has left
  await p.mouse.down()
  await p.mouse.up()
  await p.waitForTimeout(500)
  check((await card()) === null, 'd. a click sends the card away')
  await p.mouse.move(0, 0)
  await p.waitForTimeout(100)
  await p.hover(TAB)
  for (let i = 0; i < 20 && !(await card()); i++) await p.waitForTimeout(150)
  check(!!(await card()), 'd. after the pointer left and came back it shows again')
  check(!errs.length, `no page errors ${JSON.stringify(errs.slice(0, 2))}`)
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT })
} finally {
  try {
    await Promise.race([c.close(), new Promise((r) => setTimeout(r, 8000))])
  } catch (_) {}
  irc.stop()
  rmSync(prof, { recursive: true, force: true })
}
if (failures.length) {
  console.error(`\n✗ ${failures.length} tab card check(s) failed`)
  process.exit(1)
}
console.log('\n✓ tab card checks passed')
process.exit(0)
