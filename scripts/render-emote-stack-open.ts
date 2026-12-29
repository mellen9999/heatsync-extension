/**
 * A right-click on a zero-width stack opens it IN PLACE, in a real browser, against the BUILT extension
 * (twitch is never contacted: raw lines come over a local wss mock, every picture is a local stand-in).
 *
 *   bun run build.js chrome --minify && bun scripts/render-emote-stack-open.ts [shotdir] [tag] [panelWidth] [popout]
 *
 * The open stack is the site's popout: the layers side by side in ONE row, on black, edged by a 1px white
 * line, square. It was a tall one-per-row column on a white fill: the stack's collapsed width is pinned
 * inline (hsSnapEmoteBox), the open box is a wrapping flex row, and a row held to the width of one layer
 * wraps after every layer. The fill was a grey that the palette pass turned white.
 * Cases: an emote base, a unicode emoji base (pepepls 🌇 raintime fog0), a stack in the middle of a line;
 * in a 336px panel (the width a docked panel has).
 */
import { mkdirSync } from 'node:fs'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const failures: string[] = []
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) failures.push(msg)
}
const out = process.argv[2] || `${process.env.HOME}/.cache/heatsync-day/1221`
const tag = process.argv[3] || 'new'
const width = Number(process.argv[4] || 1500)
const popout = process.argv[5] === 'popout' // the pop-out window: the same panel with body.hs-popout, filling the window
mkdirSync(out, { recursive: true })
const svg = (color: string, w = 28, h = 28) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${color}"/><circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 3}" fill="#fff" opacity=".6"/></svg>`,
  )
const E = (n: string) => `https://cdn.7tv.app/emote/${n}/2x.webp`
const html =
  '<!doctype html><html><head><title>fixture</title></head><body style="margin:0"><div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div></body></html>'
const irc = startMockIrc()
if (!irc) {
  console.log('SKIPPED — openssl missing, no cert for the mock irc server')
  process.exit(0)
}
const prof = mkTmp('hs-ext-stackopen-')
const c = await launchWithExtension(prof, [
  `--window-size=${width},900`,
  `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
  '--ignore-certificate-errors',
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
])
const errors: string[] = []
try {
  await c.route('https://heatsync.org/**', (r: any) => r.abort())
  for (const h of ['https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**'])
    await c.route(h, (r: any) => r.abort())
  const colors: Record<string, string> = { PEPE01: '#3a3', RAIN01: '#38f', FOG001: '#aaa' }
  await c.route('https://cdn.7tv.app/**', (r: any) => {
    const n = r.request().url().split('/')[4]
    const wide = n === 'RAIN01' || n === 'FOG001'
    return r.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: svg(colors[n] || '#f80', wide ? 56 : 28, wide ? 56 : 28),
      headers: { 'access-control-allow-origin': '*' },
    })
  })
  await c.route('https://www.twitch.tv/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: html }))
  await c.addCookies([
    { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
    { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
  ])
  let sw = c.serviceWorkers()[0]
  if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const store = await c.newPage()
  await store.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
  await store.evaluate(async () => {
    // @ts-ignore — extension page
    await chrome.storage.local.set({
      heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
      user_info: { username: 'probeuser' },
      global_emotes: [],
    })
  })
  const room = [
    { name: 'pepepls', url: E('PEPE01'), source: '7tv', hash: 'h1' },
    { name: 'raintime', url: E('RAIN01'), source: '7tv', hash: 'h2', zeroWidth: true },
    { name: 'fog0', url: E('FOG001'), source: '7tv', hash: 'h3', zeroWidth: true },
  ]
  const seedRoom = (tell: boolean) =>
    sw.evaluate(
      async ([emotes, tell]: [unknown[], boolean]) => {
        // @ts-ignore — service worker globals
        channelEmotesMap['twitch/probechan'] = emotes
        // @ts-ignore
        channelEmotesFetchedAt['twitch/probechan'] = Date.now()
        // @ts-ignore
        await bgPersistChannelEmotes('twitch/probechan')
        // @ts-ignore
        if (tell) broadcastToTabs({ type: 'channel_emotes_update', channelOwner: 'probechan', platform: 'twitch', emotes })
      },
      [room, tell] as [unknown[], boolean],
    )
  await seedRoom(false)
  const p = await c.newPage()
  p.on('pageerror', (e: unknown) => errors.push(String(e).slice(0, 300)))
  await p.setViewportSize({ width, height: 900 })
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('#hs-mc-messages', { timeout: 30_000 })
  if (popout) await p.evaluate(() => document.body.classList.add('hs-popout'))
  await p.waitForTimeout(3500)
  await seedRoom(true)
  await p.waitForTimeout(1500)
  let n = 0
  const say = (who: string, text: string) =>
    irc.push(
      `@badges=;color=#00FF00;display-name=${who};id=${who}-${++n};room-id=1;tmi-sent-ts=${Date.now()};user-id=${100 + n} :${who.toLowerCase()}!${who.toLowerCase()}@${who.toLowerCase()}.tmi.twitch.tv PRIVMSG #probechan :${text}\r\n`,
    )
  say('chat_b_1', 'feeling walk-ish')
  say('chat_i_1', 'pepepls raintime')
  say('devown', 'pepepls 🌇 raintime fog0')
  say('devown', 'single pepepls here')
  say('hamstornado', 'the line under it, with a stack first pepepls raintime fog0 and more text after it')
  say('nester', `pepepls ${'raintime '.repeat(7)}end`)
  say('last', 'bottom line')
  for (let w = 0; w < 20_000 && !(await p.$('#hs-mc-messages .hs-mc-msg[data-msg-id="last-7"]')); w += 400) await p.waitForTimeout(400)
  await p.waitForTimeout(2000)
  const clip = async (name: string) => {
    const msgs = (await p.$('#hs-mc-messages'))!
    await msgs.screenshot({ path: `${out}/stack-rclick-panel-${tag}-${name}.png` })
  }
  await clip('0before')
  const stacks = await p.$$('.hs-mc-emote-stack')
  check(stacks.length === 4, `four stacks drawn (${stacks.length})`)
  const names = ['emote base', 'emoji base', 'mid-line', 'eight layers']
  for (let i = 0; i < stacks.length; i++) {
    const bb = (await stacks[i].boundingBox())!
    await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2, { button: 'right' })
    // a loaded runner answers the event late: wait for the stack to open (the check below says if it never does)
    await stacks[i].evaluate((s: Element) => new Promise<void>((done) => {
      const end = Date.now() + 5000
      const look = () => (s.classList.contains('expanded') || Date.now() > end ? done() : setTimeout(look, 50))
      look()
    }))
    await p.waitForTimeout(600)
    const m = await stacks[i].evaluate((s: Element) => {
      const inner = s.querySelector('.hs-mc-emote-stack-emotes')!
      const wr = [...inner.children].map((k) => k.getBoundingClientRect())
      const after = getComputedStyle(inner, '::after')
      return {
        expanded: s.classList.contains('expanded'),
        h: s.getBoundingClientRect().height,
        tallest: Math.max(...wr.map((r) => r.height)),
        centres: wr.map((r) => r.top + r.height / 2),
        lefts: wr.map((r) => r.left),
        bg: after.backgroundColor,
        border: `${after.borderTopWidth} ${after.borderTopColor}`,
        radius: after.borderTopLeftRadius,
        left: s.getBoundingClientRect().left,
        right: s.getBoundingClientRect().right,
        box: inner.getBoundingClientRect().left - 7 - document.getElementById('hs-mc-messages')!.getBoundingClientRect().left,
        room: document.getElementById('hs-mc-messages')!.getBoundingClientRect().right,
      }
    })
    const spread = Math.max(...m.centres) - Math.min(...m.centres)
    check(m.expanded, `${names[i]}: right-click opens the stack`)
    check(m.box >= 0, `${names[i]}: the popout's line is inside the row, not cut at its edge (left ${m.box.toFixed(0)}px)`)
    if (i === 3) {
      // a nest wider than the panel wraps inside it, layers still left to right on each row
      check(m.right <= m.room + 1, `${names[i]}: the open nest stays inside the panel (right edge ${m.right.toFixed(0)}px of the panel's ${m.room.toFixed(0)}px)`)
      check(m.bg === 'rgb(0, 0, 0)' && m.border === '1px rgb(255, 255, 255)', `${names[i]}: on black, edged by a white line (${m.bg}, ${m.border})`)
      await clip(`1after-${i}`)
      continue
    }
    check(spread <= 1, `${names[i]}: the layers sit in one row (centres ${spread.toFixed(1)}px apart; a column is 30px+)`)
    check(
      m.lefts.every((x: number, j: number) => j === 0 || x > m.lefts[j - 1]),
      `${names[i]}: each layer is right of the one before`,
    )
    check(m.h < m.tallest * 1.5, `${names[i]}: the open stack is ${m.h}px tall, its tallest layer ${m.tallest}px (not a column)`)
    check(m.bg === 'rgb(0, 0, 0)', `${names[i]}: the open stack sits on black, not a white fill (${m.bg})`)
    check(m.border === '1px rgb(255, 255, 255)', `${names[i]}: edged by a 1px white line (${m.border})`)
    check(m.radius === '0px', `${names[i]}: square corners (${m.radius})`)
    await clip(`1after-${i}`)
  }
  check(errors.length === 0, `no page errors (${errors.join(' | ')})`)
} finally {
  try {
    await Promise.race([c.close(), new Promise((r) => setTimeout(r, 8000))])
  } catch (_) {}
  irc.stop()
}
if (failures.length) {
  console.error(`\n✗ ${failures.length} stack-open check(s) failed`)
  process.exit(1)
}
console.log('\n✓ stack-open checks passed')
process.exit(0)
