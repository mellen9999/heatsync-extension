/**
 * A zero-width (overlay) emote is drawn over its base at the size the chat's emote is, not the size of the file it
 * was fetched as: "dogo lift0" (lift0 is a 96x32 zero-width 7tv emote) drew huge on a hidpi screen, where the
 * chat asks for a bigger file and an overlay used to take its box from the file's own pixels. Real chromium, the
 * built extension, the mock twitch IRC, a stubbed recent-messages answer carrying the line's emote refs and the
 * 7tv files served as generated pictures of the real sizes (lift0 is 96x32 at 1x, its upload copy 384x128).
 */
import { deflateSync } from 'node:zlib'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const failures: string[] = []
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) failures.push(msg)
}
// a solid picture of w x h, as PNG bytes (the extension decodes by content, whatever the url says)
function png(w: number, h: number) {
  const crc = (b: Buffer) => {
    let c = ~0
    for (const x of b) {
      c ^= x
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
    return ~c >>> 0
  }
  const chunk = (t: string, d: Buffer) => {
    const head = Buffer.alloc(4)
    head.writeUInt32BE(d.length)
    const td = Buffer.concat([Buffer.from(t), d])
    const tail = Buffer.alloc(4)
    tail.writeUInt32BE(crc(td))
    return Buffer.concat([head, td, tail])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr.set([8, 6, 0, 0, 0], 8)
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 4, 200)])
  const raw = Buffer.concat(Array.from({ length: h }, () => row))
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const DOGO = '01G2909NC00008VANM5HZ985HF'
const LIFT0 = '01HCK9MB20000050G13E3Q76GM'
const body = '<div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div>'
const html = `<!doctype html><html><head><title>fixture</title></head><body style="margin:0">${body}</body></html>`
const irc = startMockIrc()
if (!irc) {
  console.log('SKIPPED — openssl missing, no cert for the mock irc server')
  process.exit(0)
}

type Case = { name: string; dpr: number; lift: Record<string, unknown> }
const HS_URL = 'https://cdn.heatsync.org/uploads/liftzerohash.webp'
const CASES: Case[] = [
  { name: '7tv ref, 1x screen', dpr: 1, lift: { p: '7tv', id: LIFT0, z: true } },
  { name: '7tv ref, 2x screen', dpr: 2, lift: { p: '7tv', id: LIFT0, z: true } },
  // a heatsync upload is one 128px file (the 4x) and the ref names no smaller copy: the file is all there is
  { name: 'heatsync upload ref (128px file), 1x screen', dpr: 1, lift: { p: 'hs', id: 'liftzerohash', url: HS_URL, z: true } },
]

async function run({ dpr, lift }: Case) {
  const prof = mkTmp('hs-ext-overlay-')
  const c = await launchWithExtension(prof, [
    '--window-size=1500,900',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc!.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ], { viewport: { width: 1500, height: 800 }, deviceScaleFactor: dpr })
  try {
    for (const h of ['https://heatsync.org/**', 'https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**'])
      await c.route(h, (r: any) => r.abort())
    const refs = { dogo: { p: '7tv', id: DOGO }, lift0: lift }
    await c.route('https://heatsync.org/api/recent-messages/**', (r: any) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          messages: [`@display-name=Histo;color=#FF69B4;user-id=777;id=h1;tmi-sent-ts=${Date.now() - 300_000} :histo!c@c.tmi.twitch.tv PRIVMSG #probechan :dogo lift0`],
          emote_refs: { h1: refs },
        }),
      }),
    )
    const served: string[] = []
    await c.route('https://cdn.7tv.app/emote/**', (r: any) => {
      const m = new URL(r.request().url()).pathname.match(/\/emote\/([A-Z0-9]+)\/(\dx)\.webp$/)
      if (!m) return r.abort()
      const n = Number(m[2][0])
      served.push(`${m[1] === DOGO ? 'dogo' : 'lift0'} ${m[2]}`)
      r.fulfill({ status: 200, contentType: 'image/png', body: m[1] === DOGO ? png(32 * n, 32 * n) : png(96 * n, 32 * n) })
    })
    await c.route('https://cdn.heatsync.org/uploads/**', (r: any) => {
      served.push('heatsync upload')
      r.fulfill({ status: 200, contentType: 'image/png', body: png(384, 128) })
    })
    await c.route('https://www.twitch.tv/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: html }))
    await c.addCookies([
      { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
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
    const p = await c.newPage()
    await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
    await new Promise((r) => setTimeout(r, 5000))
    const probe = () =>
      p.evaluate(() => {
        const row = [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')].find((r) => r.querySelector('img.hs-mc-emote'))
        if (!row) return null
        const box = (im: Element) => {
          const r = im.getBoundingClientRect()
          return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, src: (im.getAttribute('src') || '').slice(-40), cls: im.className }
        }
        return { imgs: [...row.querySelectorAll('img')].map(box), html: row.querySelector('.hs-mc-text')?.innerHTML.slice(0, 900) }
      })
    const got = await probe()
    return { got, served }
  } finally {
    await c.close().catch(() => {})
  }
}
try {
  for (const cs of CASES) {
    const dpr = cs.name
    const { got, served } = await run(cs)
    console.log(`${dpr}:`, JSON.stringify(got?.imgs), 'served', served.join(','))
    check(!!got, `${dpr}: the emote line is on screen`)
    const imgs = got?.imgs.filter((i: any) => /emote/.test(i.cls)) || []
    const base = imgs.find((i: any) => !/overlay/.test(i.cls))
    const over = imgs.find((i: any) => /overlay/.test(i.cls))
    check(!!base && !!over, `${dpr}: a base and an overlay are drawn`)
    // 96x32 at 1x: 3 wide to 1 tall, so a 32px box is 96 wide (+4 of padding), whichever file it came from
    if (base && over) check(Math.abs(over.w - 100) <= 2, `${dpr}: and keeps its width, 3 to 1 (${over.w})`)
    if (base && over) check(over.h <= base.h * 1.5, `${dpr}: the overlay is no taller than the chat's emote (${over.h} vs ${base.h})`)
  }
} finally {
  irc.stop()
}
if (failures.length) {
  console.log(`\n${failures.length} failed`)
  process.exit(1)
}
console.log('\nall passed')
