/**
 * The emote picker under hard scrolling, in a real browser, against the BUILT extension, on twitch's host page.
 *
 *   bun run test:picker-scroll   (builds dist/chrome in THIS checkout, then runs this)
 *   HS_PICKER_SECONDS=45 HS_PICKER_COUNT=4000 bun scripts/render-picker-scroll.ts   (the long soak)
 *   HS_PICKER_CPU=3 bun scripts/render-picker-scroll.ts   (a slow runner's phase)
 *
 * A big set: the room's 7tv + bttv + ffz, your globals, your own set, favorites and recents. The picker is opened and
 * scrolled up and down by wheel and by scrollTop jumps. Each step reads, after the list has had a moment to settle:
 *   - the list still moves under the wheel (a wheel over it changes scrollTop unless it sits at an end)
 *   - the viewport is never blank: no unfilled placeholder inside it, and tiles with pictures
 *   - the pictures in the DOM stay bounded (a picker that keeps every tile it ever drew grows with the scroll)
 * and for the whole run: long tasks, heap, node count, and chrome.storage writes per second (a loop would show here).
 * Pass/fail lines are the contract; the numbers print so a change can be compared.
 */
import { execSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const SECONDS = Number(process.env.HS_PICKER_SECONDS || 20)
const COUNT = Number(process.env.HS_PICKER_COUNT || 3600)
// pictures that behave like the real ones: 7tv's are animated webp (decoded while on screen), the rest are png in
// six widths (a wide emote reflows its row when it lands, which is what moves a lazy list under the reader)
const ANIM = Buffer.from(
  'UklGRtQBAABXRUJQVlA4WAoAAAACAAAAPwAAPwAAQU5JTQYAAAD/////AABBTk1GLgAAAAAAAAAAAD8AAD8AAFAAAAJWUDhMFQAAAC8/wA8ABxDtj/4HgITw/70W0f/UDwBBTk1GLgAAAAAAAAAAAD8AAD8AAFAAAABWUDhMFgAAAC8/wA8AB9DU9kf/A0BC+P9ei+h/6gdBTk1GLgAAAAAAAAAAAD8AAD8AAFAAAABWUDhMFgAAAC8/wA8AB9D+9kf/A0BC+P9ei+h/6gdBTk1GLgAAAAAAAAAAAD8AAD8AAFAAAABWUDhMFQAAAC8/wA8AB1D/iP4HgITw/70W0f/UDwBBTk1GLgAAAAAAAAAAAD8AAD8AAFAAAABWUDhMFgAAAC8/wA8AB9D/6H//A0BC+P9ei+h/6gdBTk1GLgAAAAAAAAAAAD8AAD8AAFAAAABWUDhMFQAAAC8/wA8ABxBR//4HgITw/70W0f/UDwBBTk1GLgAAAAAAAAAAAD8AAD8AAFAAAABWUDhMFgAAAC8/wA8ABxBN7X//A0BC+P9ei+h/6gdBTk1GLgAAAAAAAAAAAD8AAD8AAFAAAABWUDhMFgAAAC8/wA8ABxD1b2r/A0BC+P9ei+h/6gc=',
  'base64',
)
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (b: Buffer) => {
  let c = 0xffffffff
  for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
/** a w x 32 grey png */
const png = (w: number) => {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(32, 4)
  ihdr[8] = 8
  ihdr[9] = 0
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w, 0x90)])
  const raw = Buffer.concat(Array.from({ length: 32 }, () => row))
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const ANIM_FILE = process.env.HS_PICKER_ANIM ? readFileSync(process.env.HS_PICKER_ANIM) : ANIM
const PNGS = [32, 40, 48, 64, 80, 96].map(png)
const pictureFor = (url: string) => {
  if (url.includes('cdn.7tv.app')) return { contentType: 'image/webp', body: ANIM_FILE }
  let h = 0
  for (const ch of url) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return { contentType: 'image/png', body: PNGS[h % PNGS.length] }
}
const body = '<div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div>'
const html = `<!doctype html><html><head><title>fixture</title></head><body style="margin:0">${body}</body></html>`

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
const prof = mkTmp('hs-ext-picker-scroll-')
const c = await launchWithExtension(prof, [
  '--window-size=1500,900',
  `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}, MAP heatsync.org 127.0.0.1:9`,
  '--ignore-certificate-errors',
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  '--enable-precise-memory-info',
], process.env.HS_PICKER_DPR ? { viewport: { width: 1500, height: 800 }, deviceScaleFactor: Number(process.env.HS_PICKER_DPR) } : {})
const errors: string[] = []
// resident memory of every process of this browser (the profile path is on its command lines), in MB
const rssMB = () => {
  try {
    const out = execSync(`ps -eo rss,args | grep -F -- '${prof}' | grep -v grep | awk '{s+=$1} END {print s}'`).toString().trim()
    return Math.round(Number(out || 0) / 1024)
  } catch (_) {
    return 0
  }
}
try {
  await c.route('https://heatsync.org/**', (r: any) => r.abort())
  for (const h of ['https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**'])
    await c.route(h, (r: any) => r.abort())
  for (const h of ['https://cdn.7tv.app/**', 'https://cdn.betterttv.net/**', 'https://cdn.frankerfacez.com/**', 'https://cdn.heatsync.org/**'])
    await c.route(h, (r: any) => r.fulfill({ status: 200, ...pictureFor(r.request().url()) }))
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

  // the set: three providers in the room, globals, your own, favorites
  const mk = (src: string, host: string, n: number, off: number) =>
    Array.from({ length: n }, (_, i) => ({
      name: `${src}${i + off}`,
      url: `https://${host}/emote/${src}${i + off}/2x.webp`,
      source: src,
      hash: `${src}hash${i + off}`,
    }))
  const room = [...mk('7tv', 'cdn.7tv.app', Math.round(COUNT * 0.45), 0), ...mk('bttv', 'cdn.betterttv.net', Math.round(COUNT * 0.25), 0), ...mk('ffz', 'cdn.frankerfacez.com', Math.round(COUNT * 0.15), 0)]
  const globals = mk('7tv', 'cdn.7tv.app', Math.round(COUNT * 0.1), 100_000)
  const own = mk('heatsync', 'cdn.heatsync.org', Math.round(COUNT * 0.05), 0)
  const favs = own.slice(0, 40).map((e) => ({ name: e.name, url: e.url, provider: 'hs' }))
  await store.evaluate(
    async ([g, inv, fv]: [unknown[], unknown[], unknown[]]) => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
        auth_token: 'harnesstoken0000',
        user_info: { id: 7, username: 'probeuser' },
        global_emotes: g,
        emote_inventory: inv,
        emote_favorites: fv,
        emote_favorites_owner: '7',
      })
    },
    [globals, own, favs] as [unknown[], unknown[], unknown[]],
  )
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
  const recents = [...room.slice(0, 20), ...own.slice(0, 10)].map((e) => `${e.name}\n${e.url.replace(/^https:\/\//, '').split('/').slice(0, 1)}/${e.hash}`)
  await p.addInitScript((r: string[]) => localStorage.setItem('hs-mc-recent-emotes', JSON.stringify(r)), recents)
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
  await p.waitForTimeout(2500)
  await seedRoom(true)
  await p.waitForTimeout(2000)

  // chrome.storage writes, counted from the extension's own page: a ping-pong between tabs shows here
  await store.evaluate(() => {
    // @ts-ignore
    window.__w = 0
    // @ts-ignore — extension page
    chrome.storage.onChanged.addListener(() => {
      // @ts-ignore
      window.__w++
    })
  })

  // long tasks, in the host page
  await p.evaluate(() => {
    const w = window as any
    w.__lt = []
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) w.__lt.push(Math.round(e.duration))
    }).observe({ type: 'longtask', buffered: false })
    // frame gaps: a decode or raster stall shows as a late frame, not as a long task
    w.__gaps = []
    let last = performance.now()
    const tick = (t: number) => {
      w.__gaps.push(Math.round(t - last))
      last = t
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })

  const PICKER = '#hs-mc-emote-picker'
  const GRID = '#hs-mc-emote-grid'
  await p.click('#hs-mc-emote-btn', { timeout: 8000 })
  await p.waitForSelector(`${PICKER}.visible`, { timeout: 10_000 })
  await p.waitForTimeout(1200)

  const probe = () =>
    p.evaluate((sel: string) => {
      const g = document.querySelector(sel) as HTMLElement
      const r = g.getBoundingClientRect()
      const inView = (e: Element) => {
        const b = e.getBoundingClientRect()
        return b.bottom > r.top && b.top < r.bottom
      }
      const tiles = [...g.querySelectorAll('.hs-mc-picker-emote-wrap')]
      const holes = [...g.querySelectorAll('.hs-mc-picker-chunk:not(.hs-mc-chunk-ready)')].filter(inView).length
      const mem = (performance as any).memory
      const first = tiles.find((t) => t.getBoundingClientRect().bottom > r.top + 30)
      // the tile itself: a name is not enough, a favorite and its twin in the set carry one (see anchorY)
      ;(window as any).__anchor = first || null
      return {
        top: g.scrollTop,
        max: g.scrollHeight - g.clientHeight,
        tilesInView: tiles.filter(inView).length,
        holes,
        tiles: tiles.length,
        imgs: g.querySelectorAll('img').length,
        nodes: document.getElementsByTagName('*').length,
        heapMB: mem ? Math.round(mem.usedJSHeapSize / 1048576) : 0,
        visible: !!document.querySelector('#hs-mc-emote-picker.visible'),
        height: g.clientHeight,
        anchor: first ? (first as HTMLElement).dataset.name || '' : '',
        anchorY: first ? Math.round(first.getBoundingClientRect().top - r.top) : 0,
      }
    }, GRID)

  // main-thread busy time (CDP), so idle cost can be read as a rate: what the page costs while nobody touches it
  const cdp = await c.newCDPSession(p)
  await cdp.send('Performance.enable')
  // HS_PICKER_CPU=3: the page's main thread slowed that many times, a starved runner's phase on a desk (the soak lands its steps elsewhere)
  if (process.env.HS_PICKER_CPU) await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.HS_PICKER_CPU) })
  const busy = async () => {
    const m = (await cdp.send('Performance.getMetrics')).metrics as { name: string; value: number }[]
    return m.find((x) => x.name === 'TaskDuration')?.value ?? 0
  }
  const idleRate = async (ms: number) => {
    const a = await busy()
    await p.waitForTimeout(ms)
    const b = await busy()
    return Math.round(((b - a) / (ms / 1000)) * 1000) // ms of main-thread work per second
  }
  // where the tile the last probe took as the reader's anchor stands now, in the grid; null once its chunk is given back.
  // By the tile, never by its name: a favorite and its twin in the set share one (nightly 12-29: heatsync11 stood in two
  // chunks 461px apart, and the name found the upper copy once its chunk was filled while the tile in hand had not moved)
  const anchorY = () =>
    p.evaluate((g: string) => {
      const t = (window as any).__anchor as HTMLElement | null
      return t?.isConnected ? Math.round(t.getBoundingClientRect().top - (document.querySelector(g) as HTMLElement).getBoundingClientRect().top) : null
    }, GRID)
  const idle0 = await idleRate(3000)
  const rss0 = rssMB()
  let rssMax = rss0
  const first = await probe()
  console.log('start', JSON.stringify(first))
  check(first.tiles > 0 && first.max > 0, `the picker opens on a list that scrolls (tiles ${first.tiles}, travel ${first.max}px)`)

  const box = await p.$eval(GRID, (g: HTMLElement) => {
    const r = g.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })
  await p.mouse.move(box.x, box.y)

  let stuck = 0
  let blank = 0
  let steps = 0
  let maxImgs = 0
  let maxNodes = 0
  let maxDrift = 0
  const t0 = Date.now()
  const jumps = [0.0, 1.0, 0.5, 0.97, 0.03, 0.75, 0.25, 1.0, 0.0]
  const writes0 = await store.evaluate(() => (window as any).__w)
  const lastLong: number[] = []
  let ji = 0
  while (Date.now() - t0 < SECONDS * 1000) {
    steps++
    const mode = steps % 3
    const before = await probe()
    if (mode === 0) {
      // a hard wheel burst down then up
      for (let k = 0; k < 10; k++) await p.mouse.wheel(0, 900)
      await p.waitForTimeout(60)
      for (let k = 0; k < 10; k++) await p.mouse.wheel(0, -900)
    } else if (mode === 1) {
      const f = jumps[ji++ % jumps.length]
      await p.$eval(GRID, (g: HTMLElement, f: number) => (g.scrollTop = (g.scrollHeight - g.clientHeight) * f), f)
    } else {
      // one wheel notch, then the list must have moved (unless it sits at an end)
      const mid = before.top > 0 && before.top < before.max
      await p.mouse.wheel(0, 120)
      await p.waitForTimeout(250)
      const after = await probe()
      if (mid && after.top === before.top && after.max - after.top > 200) stuck++
    }
    await p.waitForTimeout(450)
    const now = await probe()
    if (now.anchor) {
      // what the reader is looking at must not move on its own once the list has settled (a chunk handed back above them)
      await p.waitForTimeout(500)
      const y = await anchorY()
      if (y !== null) {
        const d = Math.abs(y - now.anchorY)
        if (d > 48) console.log(`drift ${d}px at step ${steps} (mode ${mode}, ${now.anchor}, y ${now.anchorY} -> ${y}, top ${now.top}, max ${now.max})`)
        maxDrift = Math.max(maxDrift, d)
      }
    }
    maxImgs = Math.max(maxImgs, now.imgs)
    maxNodes = Math.max(maxNodes, now.nodes)
    rssMax = Math.max(rssMax, rssMB())
    if (now.holes > 0 || now.tilesInView === 0) blank++
    if (!now.visible) {
      check(false, `the picker stayed open (closed at step ${steps})`)
      break
    }
  }
  // two tiles of one name (a favorite and its twin in the set) are two tiles: the reader's anchor is the one in hand, so
  // the one above it filling in or going out never reads as a jump. The twin pair is put on screen on purpose here: in the
  // soak it is a matter of where a step lands (the nightly's 461px, in one run phase of ten)
  await p.$eval(GRID, (g: HTMLElement) => (g.scrollTop = 0))
  await p.waitForTimeout(1200)
  const twin = await p.evaluate((g: string) => {
    const grid = document.querySelector(g) as HTMLElement
    const seen = new Map<string, HTMLElement>()
    for (const t of grid.querySelectorAll('.hs-mc-picker-emote-wrap') as unknown as HTMLElement[]) {
      const n = t.dataset.name || ''
      const a = seen.get(n)
      if (a) return { name: n, gap: Math.round(t.getBoundingClientRect().top - a.getBoundingClientRect().top), second: Math.round(t.getBoundingClientRect().top - grid.getBoundingClientRect().top + grid.scrollTop) }
      seen.set(n, t)
    }
    return null
  }, GRID)
  check(twin !== null, `two tiles share a name in the filled list${twin ? ` (${twin.name}, ${twin.gap}px apart)` : ''}`)
  if (twin) {
    await p.$eval(GRID, (g: HTMLElement, y: number) => (g.scrollTop = y - 31), twin.second) // the second copy is the first tile under the top edge
    await p.waitForTimeout(900)
    const at = await probe()
    await p.waitForTimeout(900)
    const y = await anchorY()
    check(at.anchor === twin.name, `the reader's anchor is the second of the two (${at.anchor})`)
    check(y !== null && Math.abs(y - at.anchorY) <= 48, `a tile with a twin holds its place (${at.anchorY} -> ${y})`)
  }
  // settle, then the last read
  await p.waitForTimeout(1500)
  const last = await probe()
  const idle1 = await idleRate(4000)
  const seconds = (Date.now() - t0) / 1000
  const writes = (await store.evaluate(() => (window as any).__w)) - writes0
  const long: number[] = await p.evaluate(() => (window as any).__lt)
  const gaps: number[] = await p.evaluate(() => (window as any).__gaps)
  const gapMax = Math.max(0, ...gaps)
  const gapsOver100 = gaps.filter((g) => g > 100).length
  const longMax = long.length ? Math.max(...long) : 0
  const longSum = long.reduce((a, b) => a + b, 0)
  void lastLong
  console.log(
    `soak ${seconds.toFixed(0)}s steps ${steps} frames ${gaps.length} max-gap ${gapMax}ms over-100ms ${gapsOver100} longtasks ${long.length} (max ${longMax}ms, sum ${longSum}ms) storage-writes ${writes} (${(writes / seconds).toFixed(2)}/s) imgs max ${maxImgs} nodes max ${maxNodes} heap ${first.heapMB}->${last.heapMB}MB rss ${rss0}->${rssMax}MB idle main-thread ${idle0}->${idle1}ms/s drift ${maxDrift}px blank-steps ${blank} stuck-wheels ${stuck}`,
  )
  check(stuck === 0, `a wheel over the list always moves it (stuck ${stuck} times)`)
  check(blank === 0, `the viewport is never an unfilled hole after a jump (blank ${blank} of ${steps} steps)`)
  check(writes / seconds < 2, `scrolling writes no storage in a loop (${writes} writes in ${seconds.toFixed(0)}s)`)
  check(gapsOver100 <= Math.ceil(steps / 4), `frames keep coming while it scrolls: ${gapsOver100} frames over 100ms in ${gaps.length} (max ${gapMax}ms)`)
  check(longMax < 250, `no long task over 250ms (max ${longMax}ms)`)
  check(maxImgs <= 700, `the pictures held stay bounded while scrolling (max ${maxImgs} imgs of ${COUNT})`)
  check(maxDrift <= 48, `a settled list does not move under the reader (largest drift ${maxDrift}px)`)
  check(errors.length === 0, `no page errors (${errors.join(' | ')})`)

  // the list still answers after all of it
  await p.$eval(GRID, (g: HTMLElement) => (g.scrollTop = 0))
  await p.waitForTimeout(500)
  await p.mouse.wheel(0, 600)
  await p.waitForTimeout(400)
  const end = await probe()
  check(end.top > 0 && end.tilesInView > 0, `after the soak a wheel still moves the list and draws tiles (top ${end.top}, in view ${end.tilesInView})`)

  // the other ways a reader moves through it, each ending on the same question: does the list still answer
  const answers = async (what: string) => {
    await p.$eval(GRID, (g: HTMLElement) => (g.scrollTop = 0))
    await p.waitForTimeout(400)
    const a = await probe()
    await p.mouse.move(box.x, box.y)
    await p.mouse.wheel(0, 500)
    await p.waitForTimeout(500)
    const b = await probe()
    check(b.top > a.top && b.tilesInView > 0 && b.holes === 0, `${what}: the list still moves under a wheel and draws (top ${a.top} -> ${b.top}, in view ${b.tilesInView}, holes ${b.holes})`)
  }
  // keyboard: the cursor held down a long way and back, End, Home
  await p.focus('#hs-mc-emote-search')
  let sel0 = ''
  for (let k = 0; k < 300; k++) {
    await p.keyboard.press('ArrowDown')
    if (k === 0) sel0 = await p.$eval('#hs-mc-emote-search', (i: HTMLElement) => i.getAttribute('aria-activedescendant') || '')
  }
  // the list follows the cursor from a resize observer, a frame after the chunks it filled land: a slow frame (a busy runner)
  // can run past a fixed pause. The reading is the settled one: taken again until the cursor is in view, for up to 3s, and
  // a cursor that never comes back into view still fails
  const readCursor = () =>
    p.evaluate((g: string) => {
      const grid = document.querySelector(g) as HTMLElement
      const id = (document.querySelector('#hs-mc-emote-search') as HTMLElement).getAttribute('aria-activedescendant') || ''
      const t = id ? document.getElementById(id) : null
      const gr = grid.getBoundingClientRect()
      const r = t?.getBoundingClientRect()
      return { id, top: grid.scrollTop, inView: !!r && r.bottom > gr.top && r.top < gr.bottom }
    }, GRID)
  await p.waitForTimeout(300)
  let kd = await readCursor()
  let late = 0
  for (; !kd.inView && late < 3000; late += 100) {
    await p.waitForTimeout(100)
    kd = await readCursor()
  }
  if (late) console.log(`  (the cursor came back into view ${late}ms late)`)
  check(!!kd.id && kd.id !== sel0 && kd.inView && kd.top > 0, `keyboard: 300 arrow-downs carry the cursor on and keep it in view (top ${kd.top}, in view ${kd.inView})`)
  for (let k = 0; k < 300; k++) await p.keyboard.press('ArrowUp')
  await p.keyboard.press('End')
  await p.waitForTimeout(500)
  const ke = await probe()
  check(ke.tilesInView > 0 && ke.holes === 0 && ke.top > ke.max * 0.5, `keyboard: End lands at the bottom and draws (top ${ke.top} of ${ke.max}, in view ${ke.tilesInView}, holes ${ke.holes})`)
  await p.keyboard.press('Home')
  await p.waitForTimeout(400)
  await answers('after the keyboard')
  // a wheel right after the cursor was used must not be pulled back to the cursor's tile
  await p.focus('#hs-mc-emote-search')
  for (let k = 0; k < 40; k++) await p.keyboard.press('ArrowDown')
  await p.mouse.move(box.x, box.y)
  const w0 = await probe()
  for (let k = 0; k < 8; k++) await p.mouse.wheel(0, 700)
  await p.waitForTimeout(900)
  const w1 = await probe()
  check(w1.top > w0.top + 3000, `a wheel after the keyboard is not pulled back to the cursor (top ${w0.top} -> ${w1.top})`)
  // typing a word and clearing it again, then scrolling
  await p.fill('#hs-mc-emote-search', '7tv1')
  await p.waitForTimeout(600)
  await p.fill('#hs-mc-emote-search', '')
  await p.waitForTimeout(800)
  await answers('after a search typed and cleared')
  // close and open the picker over and over mid-scroll
  for (let k = 0; k < 12; k++) {
    await p.$eval(GRID, (g: HTMLElement, f: number) => (g.scrollTop = (g.scrollHeight - g.clientHeight) * f), (k % 5) / 4)
    await p.click('#hs-mc-emote-btn', { timeout: 5000 })
    await p.waitForTimeout(120)
    await p.click('#hs-mc-emote-btn', { timeout: 5000 })
    await p.waitForSelector(`${PICKER}.visible`, { timeout: 5000 })
  }
  await p.waitForTimeout(600)
  await answers('after twelve closes and opens')
  // the other tabs and back
  for (const tab of ['emoji', 'gifs', 'emotes', 'emoji', 'emotes']) {
    await p.click(`.hs-mc-picker-tab[data-tab="${tab}"]`, { timeout: 5000 }).catch(() => {})
    await p.waitForTimeout(250)
  }
  await answers('after switching tabs')
} finally {
  await c.close().catch(() => {})
  irc.stop()
  rmSync(prof, { recursive: true, force: true })
}
if (failures.length) {
  console.log(`\n${failures.length} check(s) failed`)
  process.exit(1)
}
console.log('\nall checks passed')
process.exit(0)
