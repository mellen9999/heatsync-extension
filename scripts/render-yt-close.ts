/**
 * The close x on a youtube video fits inside the box that shows it: the player's own bar (card parked, filled) and the
 * dock's bar (a clip or tiktok that has no control protocol). Real chromium against the BUILT extension (twitch is
 * never contacted: local fixture + local wss mock), at the overlay's normal size and at a narrow and a short window.
 * For each x it measures the box against its own edge and every ancestor that clips (overflow other than visible),
 * and against the window; any pixel outside is a failure. Also: square, white bg + black text on hover.
 *
 *   bun run build.js chrome --minify --no-test && bun scripts/render-yt-close.ts
 *
 * HS_YTCLOSE_TOUCH=1 runs it under a coarse pointer (a finger: the x is 40px there).
 * HS_YTCLOSE_BEFORE=1 puts the old 24px floor and the content-box size back, prints what it cuts off and never fails (proves
 * the check sees the bug).
 */
import { rmSync } from 'node:fs'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const html =
  '<!doctype html><html><head><title>fixture</title></head><body style="margin:0"><div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div></body></html>'
const failures: string[] = []
const before = !!process.env.HS_YTCLOSE_BEFORE
const touch = !!process.env.HS_YTCLOSE_TOUCH
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond && !before) failures.push(msg)
}

// what the x sticks out of: its own box vs the window and each ancestor that clips, in px (positive = cut off)
const clipped = (p: any, sel: string) =>
  p.evaluate((sel: string) => {
    const x = document.querySelector(sel) as HTMLElement | null
    if (!x) return null
    const b = x.getBoundingClientRect()
    const out: { who: string; top: number; bottom: number; left: number; right: number }[] = []
    const cut = (who: string, r: { top: number; bottom: number; left: number; right: number }) =>
      out.push({ who, top: Math.max(0, r.top - b.top), bottom: Math.max(0, b.bottom - r.bottom), left: Math.max(0, r.left - b.left), right: Math.max(0, b.right - r.right) })
    cut('window', { top: 0, left: 0, bottom: innerHeight, right: innerWidth })
    // the panel is position:fixed, so the page's own body/html clip nothing of it: walk up to the panel and stop
    for (let el = x.parentElement; el; el = el.parentElement) {
      const s = getComputedStyle(el)
      if (s.overflowX === 'visible' && s.overflowY === 'visible') {
        if (el.id === 'hs-mc-overlay') break
        continue
      }
      // what clips is the padding box (inside the border, inside the scrollbar)
      const r = el.getBoundingClientRect()
      const top = r.top + el.clientTop
      const left = r.left + el.clientLeft
      cut(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}`, { top, left, bottom: top + el.clientHeight, right: left + el.clientWidth })
      if (el.id === 'hs-mc-overlay') break
    }
    const cs = getComputedStyle(x)
    return { bar: Math.round(x.parentElement!.getBoundingClientRect().height * 10) / 10, box: { w: b.width, h: b.height }, cuts: out.filter((c) => c.top > 0.5 || c.bottom > 0.5 || c.left > 0.5 || c.right > 0.5), radius: cs.borderRadius, shown: cs.display !== 'none' && b.width > 0 && b.height > 0 }
  }, sel)

const irc = startMockIrc()
if (!irc) {
  console.log('SKIPPED: openssl missing, no cert for the mock irc server')
  process.exit(0)
}
const prof = mkTmp('hs-ext-ytclose-')
const c = await launchWithExtension(prof, [
  '--window-size=1500,1100',
  `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
  '--ignore-certificate-errors',
  ...(touch ? ['--blink-settings=primaryPointerType=2,availablePointerTypes=2'] : []),
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
])
const errors: string[] = []
try {
  await c.route('https://heatsync.org/**', (r: any) => r.abort())
  for (const h of ['https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**', 'https://cdn.7tv.app/**', 'https://www.youtube.com/embed/**', 'https://i.ytimg.com/**', 'https://img.youtube.com/**'])
    await c.route(h, (r: any) => r.abort())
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
    // @ts-ignore: extension page
    await chrome.storage.local.set({
      heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
      user_info: { username: 'probeuser' },
      global_emotes: [],
    })
  })
  await store.close()

  const say = (n: number, text: string) =>
    irc.push(
      `@badge-info=;badges=;color=#FF4500;display-name=Alice;emotes=;id=yc${n};mod=0;room-id=1;subscriber=0;tmi-sent-ts=${Date.now()};turbo=0;user-id=5;user-type= :alice!alice@alice.tmi.twitch.tv PRIVMSG #probechan :${text}\r\n`,
    )

  // window sizes: the overlay's normal size, a narrow panel (~320 wide), a short window
  for (const [name, w, h] of [['normal', 1500, 900], ['narrow 320', 360, 900], ['short', 1500, 420], ['narrow+short', 360, 420]] as [string, number, number][]) {
    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(String(e).slice(0, 300)))
    await p.setViewportSize({ width: w, height: h })
    await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-messages', { timeout: 30_000 })
    check(await p.evaluate(() => matchMedia('(pointer: coarse)').matches) === touch, `${name}: the pointer is ${touch ? 'coarse (a finger)' : 'fine (a mouse)'}`)
    if (before)
      await p.addStyleTag({
        content: `#hs-mc-embed-player{box-sizing:content-box!important}.hs-mc-transport .hs-x,.hs-mc-player-dock-bar .hs-x{min-height:${touch ? 40 : 24}px!important;height:auto!important}.hs-mc-transport,#hs-mc-player-dock .hs-mc-player-dock-bar{height:18px!important;min-height:0!important}`,
      })
    await p.waitForTimeout(2500)
    say(1, 'watch https://youtu.be/dQw4w9WgXcQ')
    const card = await p.waitForSelector('#hs-mc-messages .hs-mc-playable', { timeout: 20_000 }).catch(() => null)
    check(!!card, `${name}: a youtube link in chat drew a card to press`)
    if (!card) {
      await p.close()
      continue
    }
    // the player on its card: parked (small), then filled (the chat area)
    await p.evaluate(() => (document.querySelector('#hs-mc-messages .hs-mc-playable') as HTMLElement).click())
    const up = await p.waitForSelector('#hs-mc-embed-player .hs-mc-transport-close', { timeout: 10_000 }).catch(() => null)
    check(!!up, `${name}: pressing the card puts a player up with a close x`)
    if (up) {
      for (const fill of [true, false]) {
        await p.evaluate((fill: boolean) => document.getElementById('hs-mc-embed-player')!.classList.toggle('hs-fill', fill), fill)
        await p.waitForTimeout(200)
        const m = await clipped(p, '#hs-mc-embed-player .hs-mc-transport-close')
        if (process.env.HS_YTCLOSE_RECTS)
          console.log(
            '  rects',
            JSON.stringify(
              await p.evaluate(() => {
                const r = (el: Element | null) => {
                  const b = el?.getBoundingClientRect()
                  return b ? [b.top, b.bottom].map((n) => Math.round(n * 10) / 10) : null
                }
                const ms = document.getElementById('hs-mc-messages')!
                return { messages: r(ms), pad: [ms.clientTop, ms.clientHeight, ms.offsetHeight], player: r(document.getElementById('hs-mc-embed-player')), bar: r(document.querySelector('#hs-mc-embed-player .hs-mc-transport')), x: r(document.querySelector('#hs-mc-embed-player .hs-mc-transport-close')) }
              }),
            ),
          )
        const label = `${name}, player ${fill ? 'filled' : 'parked'}`
        if (!m || !m.shown) check(false, `${label}: the x is on screen`)
        else {
          check(m.cuts.length === 0, `${label}: the x (${m.box.w}x${m.box.h} in a ${m.bar}px bar) sits fully inside its box${m.cuts.length ? ' ' + JSON.stringify(m.cuts) : ''}`)
          check(m.radius === '0px', `${label}: square`)
        }
      }
      // hover: white bg, black text
      await p.evaluate(() => document.getElementById('hs-mc-embed-player')!.classList.add('hs-fill'))
      await p.waitForTimeout(200)
      const el = await p.$('#hs-mc-embed-player .hs-mc-transport-close')
      const bb = el && (await el.boundingBox())
      if (bb) {
        await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2)
        await p.waitForTimeout(100)
        const col = await p.evaluate(() => {
          const s = getComputedStyle(document.querySelector('#hs-mc-embed-player .hs-mc-transport-close')!)
          return { bg: s.backgroundColor, fg: s.color }
        })
        check(col.bg === 'rgb(255, 255, 255)' && col.fg === 'rgb(0, 0, 0)', `${name}: x on hover is white on black text (${JSON.stringify(col)})`)
        await p.mouse.move(2, 2)
      }
      await p.evaluate(() => (document.querySelector('#hs-mc-embed-player .hs-mc-transport-close') as HTMLElement).click())
      check(!(await p.$('#hs-mc-embed-player')), `${name}: the x ends the player`)
    }
    // the dock: what a clip opens, a bar with a title, an out link and the x
    // a card for a link that has no control protocol (a twitch clip, streamable, giphy), so it opens in the dock: the
    // page's own press handler does the rest. The card is made here because the real one needs heatsync's link-preview
    // answer, which this rig blocks. The first link that the page opens a dock for is the one measured.
    let dock: any = null
    for (const link of ['https://clips.twitch.tv/RenderCloseClipSlugAbc', 'https://www.twitch.tv/probechan/clip/RenderCloseClipSlugAbc', 'https://streamable.com/rendr1', 'https://giphy.com/gifs/render-closeabc123']) {
      await p.evaluate((link: string) => {
        const a = document.createElement('a')
        a.className = 'hs-mc-media hs-mc-playable'
        a.href = link
        a.dataset.resolveUrl = link
        a.textContent = 'clip'
        document.getElementById('hs-mc-messages')!.appendChild(a)
        a.click()
      }, link)
      dock = await p.waitForSelector('#hs-mc-player-dock .hs-mc-player-close', { timeout: 3_000 }).catch(() => null)
      if (dock) break
    }
    if (!dock) check(false, `${name}: no link opened the dock, so the dock's x is not checked`)
    else {
      const m = await clipped(p, '#hs-mc-player-dock .hs-mc-player-close')
      if (!m || !m.shown) check(false, `${name}, dock: the x is on screen`)
      else {
        check(m.cuts.length === 0, `${name}, dock: the x (${m.box.w}x${m.box.h} in a ${m.bar}px bar) sits fully inside its box${m.cuts.length ? ' ' + JSON.stringify(m.cuts) : ''}`)
        check(m.radius === '0px', `${name}, dock: square`)
      }
      await p.evaluate(() => (document.querySelector('#hs-mc-player-dock .hs-mc-player-close') as HTMLElement).click())
      check(!(await p.$('#hs-mc-player-dock')), `${name}, dock: the x closes it`)
    }
    await p.close()
  }
  // informational: the page's own startup throws "a.init is not a function" in this rig, before and after the change
  console.log(`  page errors: ${errors.length ? [...new Set(errors)].join(' | ') : 'none'}`)
} finally {
  try {
    await Promise.race([c.close(), new Promise((r) => setTimeout(r, 8000))])
  } catch (_) {}
  irc.stop()
  rmSync(prof, { recursive: true, force: true })
}
if (failures.length) {
  console.error(`\n✗ ${failures.length} youtube close check(s) failed`)
  process.exit(1)
}
console.log('\n✓ youtube close checks done')
process.exit(0)
