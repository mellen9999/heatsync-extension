/**
 * The soak with nothing attached to the service worker: chromium started by hand (no playwright), every host
 * mapped to one local https server (the fake twitch irc socket, the page, the api, the pictures), the worker's
 * memory read off /proc. Tells growth the extension makes from growth devtools makes.
 *
 *   bun run build.js chrome --minify --no-test
 *   bun scripts/soak-ext-raw.ts --out <folder> [--minutes 8] [--rate 50] [--attach none|sw]
 *
 * Only the twitch lines go in (they arrive on the worker's own socket); --attach sw puts a devtools session with
 * Runtime, Network and Log on the worker, as playwright does, to see what that alone costs.
 */
import { readFileSync, mkdirSync, appendFileSync, writeFileSync, rmSync } from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { join } from 'node:path'
import { assertBuilt, CHROME_BIN, EXT_DIR, launchWithExtension } from './lib/chromium'
import { ircRespond } from './lib/mock-irc'
import { PNG } from './lib/latency-rig'
import { mkTmp } from './lib/tmp'
import { EMOTES, HS_NAMES, frames } from './soak-frames'
import { fixtureHtml, PLATFORMS } from './render/lib'

const arg = (n: string, d?: string) => {
  const i = process.argv.indexOf(`--${n}`)
  return i > -1 ? process.argv[i + 1] : d
}
const OUT = arg('out')
if (!OUT) throw new Error('usage: bun scripts/soak-ext-raw.ts --out <folder> [--minutes 8] [--rate 50] [--attach none|sw]')
const MINUTES = Number(arg('minutes', '8'))
const RATE = Number(arg('rate', '50'))
const ATTACH = arg('attach', 'none')
const PORT_DBG = ATTACH === 'sw' ? 9335 : 9334
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const GIF = Buffer.from('R0lGODlhAQABAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQJCgAAACwAAAAAAQABAAACAkQBACH5BAkKAAAALAAAAAABAAEAAAICRAEAOw==', 'base64')
const TABS = [
  { id: 'soaktwa', twitch: 'soaktwa' },
  { id: 'soaktwb', twitch: 'soaktwb' },
  { id: 'soakkka', kick: 'soakkka' },
  { id: 'soakyta', youtube: 'https://www.youtube.com/watch?v=vidsoakyta' },
  { id: 'soakmix', twitch: 'soakmix', kick: 'soakmix', youtube: 'https://www.youtube.com/watch?v=vidsoakmix' },
  { id: 'soakkkb', kick: 'soakkkb' },
]
const PAINTS = [
  { v: 1, base: { type: 'linear', angle: 90, stops: [{ color: '#ff8700', pos: 0 }, { color: '#d70000', pos: 100 }] }, effects: [{ id: 'pan', speed: 1 }], glow: null },
  JSON.parse(readFileSync(join(import.meta.dir, '..', 'tests', 'fixtures', 'hs-paint-diorama-solid-amber.json'), 'utf8')),
]
const globals = [
  ...EMOTES.map((e, i) => ({ id: e.id, name: e.name, url: `https://cdn.${e.provider === '7tv' ? '7tv.app' : e.provider === 'bttv' ? 'betterttv.net' : 'frankerfacez.com'}/emote/${e.id}${e.animated ? '-a' : ''}/1x.webp`, hash: e.id, provider: e.provider, zeroWidth: e.zw, os: i })),
  ...Array.from({ length: HS_NAMES }, (_, i) => ({ id: `hs${i}`, name: `Hs${String(i).padStart(3, '0')}x`, url: `https://cdn.heatsync.org/emote/Hs${String(i).padStart(3, '0')}x${i % 4 === 1 ? '-a' : ''}.webp`, hash: `hs${i}`, provider: 'heatsync', zeroWidth: false })),
]
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
const page0 = PLATFORMS.find((p) => p.name === 'twitch')!

assertBuilt()
mkdirSync(OUT, { recursive: true })
const certDir = mkTmp('hs-ext-raw-cert-')
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', join(certDir, 'key.pem'), '-out', join(certDir, 'cert.pem'), '-days', '1', '-nodes', '-subj', '/CN=soak'], { stdio: 'ignore' })
const sockets = new Set<any>()
let echoes = 0
const server = Bun.serve({
  port: 0,
  tls: { key: readFileSync(join(certDir, 'key.pem')), cert: readFileSync(join(certDir, 'cert.pem')) },
  fetch(req: Request, srv: any) {
    if (srv.upgrade(req)) return undefined as any
    const u = new URL(req.url)
    const host = (req.headers.get('host') || '').split(':')[0]
    if (host === 'heatsync.org') {
      if (u.pathname === '/api/emotes') return json({ emotes: globals })
      if (u.pathname.startsWith('/api/emotes/twitch/')) return json({ emotes: [] })
      if (u.pathname === '/api/emote-search') return json({ results: { '7tv': [], bttv: [], ffz: [] }, partial: false })
      if (u.pathname === '/api/paints') {
        const paints: Record<string, unknown> = {}
        for (const id of (u.searchParams.get('ids') || '').split(',').filter(Boolean)) paints[id] = /^\d+$/.test(id) && +id <= 40 ? PAINTS[+id % PAINTS.length] : null
        return json({ paints, colors: {}, plus: {}, badges: {} })
      }
      return new Response('no', { status: 404 })
    }
    if (/^(cdn\.|static-cdn|files\.)/.test(host)) {
      const animated = /-a[/.]/.test(req.url)
      return new Response(animated ? GIF : PNG, { headers: { 'content-type': animated ? 'image/gif' : 'image/png', 'cache-control': 'public, max-age=86400' } })
    }
    if (host.endsWith('twitch.tv')) return new Response(fixtureHtml(page0.body), { headers: { 'content-type': 'text/html' } })
    return new Response('no', { status: 404 })
  },
  websocket: {
    open: (ws: any) => void sockets.add(ws),
    close: (ws: any) => void sockets.delete(ws),
    message(ws: any, msg: any) {
      for (const line of String(msg).split('\r\n')) if (line) ircRespond(line, ws, sockets, () => ++echoes)
    },
  },
})

const profile = mkTmp('hs-ext-raw-')
// the saved tabs and the login cookies go into the profile with playwright, which is then closed: the run itself has none
{
  const seedCtx = await launchWithExtension(profile)
  let sw = seedCtx.serviceWorkers()[0]
  if (!sw) sw = await seedCtx.waitForEvent('serviceworker', { timeout: 20_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const seed = await seedCtx.newPage()
  await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
  await seed.evaluate(async (items: Record<string, unknown>) => {
    // @ts-ignore: extension page
    await chrome.storage.local.set(items)
  }, { heatsync_multichat: { channels: TABS }, user_info: { username: 'soakuser' } })
  const exp = Math.floor(Date.now() / 1000) + 86400
  await seedCtx.addCookies([
    { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true, expires: exp },
    { name: 'login', value: 'soakuser', domain: '.twitch.tv', path: '/', secure: true, expires: exp },
  ])
  await sleep(1500)
  await seedCtx.close()
  await sleep(1500)
}
const chrome = spawn(CHROME_BIN, [
  `--user-data-dir=${profile}`, `--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`, '--headless=new', '--no-sandbox',
  `--remote-debugging-port=${PORT_DBG}`, '--window-size=1500,900', '--ignore-certificate-errors', '--no-first-run', '--disable-background-networking',
  `--host-resolver-rules=MAP * 127.0.0.1:${server.port}, EXCLUDE localhost, EXCLUDE 127.0.0.1`,
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests', 'about:blank',
], { stdio: 'ignore', detached: true })

// a devtools client on the browser socket: page sessions only (the worker gets one only with --attach sw)
async function cdp() {
  let v: any
  for (let i = 0; i < 60 && !v; i++) v = await fetch(`http://127.0.0.1:${PORT_DBG}/json/version`).then((r) => r.json()).catch(() => null) ?? (await sleep(500), null)
  const ws = new WebSocket(v.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let id = 0
  const waiting = new Map<number, (r: any) => void>()
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data))
    if (m.id && waiting.has(m.id)) waiting.get(m.id)!(m)
  }
  return {
    ws,
    send: (method: string, params: any = {}, sessionId?: string) =>
      new Promise<any>((res) => {
        const me = ++id
        waiting.set(me, res)
        setTimeout(() => res({ id: me, error: `timeout ${method}` }), 20000)
        ws.send(JSON.stringify({ id: me, method, params, sessionId }))
      }).then((m) => m.result),
  }
}
const procs = (root: number) => {
  const rows = execFileSync('ps', ['-eo', 'pid=,ppid=,rss=,args='], { encoding: 'utf8', maxBuffer: 64e6 }).split('\n').filter(Boolean).map((l) => {
    const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/)!
    return { pid: +m[1], ppid: +m[2], rss: +m[3], args: m[4] }
  })
  const kids = new Map<number, number[]>()
  for (const r of rows) kids.set(r.ppid, [...(kids.get(r.ppid) ?? []), r.pid])
  const by = new Map(rows.map((r) => [r.pid, r]))
  const kb: Record<string, number> = { browser: 0, gpu: 0, ext: 0, web: 0, other: 0 }
  const walk = (p: number) => {
    const r = by.get(p)
    if (r) kb[r.args.includes('--type=gpu-process') ? 'gpu' : r.args.includes('--extension-process') ? 'ext' : r.args.includes('--type=renderer') ? 'web' : r.args.includes('--type=') ? 'other' : 'browser'] += r.rss
    for (const k of kids.get(p) ?? []) walk(k)
  }
  walk(root)
  return kb
}

try {
  const c = await cdp()
  let extId = ''
  for (let i = 0; i < 40 && !extId; i++) {
    const list = (await fetch(`http://127.0.0.1:${PORT_DBG}/json`).then((r) => r.json())) as { type: string; url: string }[]
    extId = list.find((t) => t.type === 'service_worker')?.url.match(/chrome-extension:\/\/([a-p]+)\//)?.[1] ?? ''
    if (!extId) await sleep(500)
  }
  if (!extId) throw new Error('the extension did not start')
  // the saved tabs, written once at the start through a short devtools call on the worker (detached again before
  // anything is measured; no domain is enabled)
  await c.send('Storage.setCookies', { cookies: [
    { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
    { name: 'login', value: 'soakuser', domain: '.twitch.tv', path: '/', secure: true },
  ] })
  console.log('cookies set')
  const tab = (await c.send('Target.createTarget', { url: page0.url })).targetId
  console.log('page target', tab)
  await sleep(8000)
  const rowsOnScreen = async () => {
    const s = (await c.send('Target.attachToTarget', { targetId: tab, flatten: true })).sessionId
    const r = await c.send('Runtime.evaluate', { expression: `[document.querySelectorAll('#hs-mc-messages .hs-mc-msg').length, document.querySelectorAll('#hs-mc-tabbar .hs-mc-tab').length, !!document.getElementById('hs-mc-input'), location.href, document.title, [...document.querySelectorAll('[id^=hs]')].map(e=>e.id).slice(0,8).join('+')].join('/')`, returnByValue: true }, s)
    await c.send('Target.detachFromTarget', { sessionId: s })
    return r?.result?.value
  }
  console.log(`rows after load: ${await rowsOnScreen()}, sockets: ${sockets.size}`)
  if (ATTACH === 'sw') {
    const list = (await fetch(`http://127.0.0.1:${PORT_DBG}/json`).then((r) => r.json())) as { id: string; type: string }[]
    const sw = list.find((t) => t.type === 'service_worker')!
    const s = (await c.send('Target.attachToTarget', { targetId: sw.id, flatten: true })).sessionId
    for (const d of ['Runtime', 'Network', 'Log']) await c.send(`${d}.enable`, {}, s)
    console.log('devtools attached to the worker: Runtime, Network, Log')
  }

  writeFileSync(join(OUT, 'minutes.csv'), 't_s,rss_ext_mb,rss_web_mb,rss_browser_mb,rss_gpu_mb,lines\n')
  const root = Number(execFileSync('pgrep', ['-o', '-f', '--', `user-data-dir=${profile}`], { encoding: 'utf8' }).trim())
  const src = frames(1)
  const began = Date.now()
  let fed = 0
  let nextSample = 0
  while (Date.now() - began < MINUTES * 60_000) {
    const due = Math.floor(((Date.now() - began) / 1000) * RATE)
    while (fed < due) {
      const f = src.next().value!
      fed++
      if (f.i) for (const s of sockets) s.send(`${f.i.replace('@T@', String(Date.now()))}\r\n`)
    }
    if (Date.now() - began >= nextSample) {
      const k = procs(root)
      appendFileSync(join(OUT, 'minutes.csv'), `${Math.round((Date.now() - began) / 1000)},${(k.ext / 1024).toFixed(0)},${(k.web / 1024).toFixed(0)},${(k.browser / 1024).toFixed(0)},${(k.gpu / 1024).toFixed(0)},${fed}\n`)
      nextSample += 30_000
    }
    await sleep(100)
  }
  console.log(`soak-ext-raw done: ${fed} lines, rows on screen ${await rowsOnScreen()}`)
} finally {
  try {
    process.kill(-chrome.pid!, 'SIGTERM')
  } catch {}
  server.stop(true)
  rmSync(certDir, { recursive: true, force: true })
}
