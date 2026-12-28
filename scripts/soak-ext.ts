/**
 * The long-run soak of the overlay: a busy fake chat for most of an hour in the BUILT extension, headless
 * chromium. Nothing leaves the machine: heatsync.org answers from here, twitch's irc is a local socket, every
 * platform host is a fixture (the same rig the latency bench uses).
 *
 *   bun run build.js chrome --minify --no-test
 *   bun scripts/soak-ext.ts --out /tmp/soak-ext [--minutes 45] [--rate 50] [--seed 1]
 *
 * Six tabs, 50 lines/s in all (scripts/soak-frames.ts says the mix): twitch and kick and youtube rooms, one
 * merged tab. Twitch lines go in as raw irc on the mock socket; kick and youtube frames go into the service
 * worker's own socket reader (handleWSMessage), so they take the whole way to the page.
 *
 * Every 60s it writes a row of minutes.csv: the page's JS heap after a collection, the service worker's heap, the
 * resident size of every browser process by role, cpu of the whole tree, the page's frame gaps and main-thread
 * time. Every 5 minutes: 50 typed keys and a few Tabs, from the input event to the frame that shows them
 * (keys.csv), with the chat flowing the whole time.
 */
import { readFileSync, readdirSync, rmSync, mkdirSync, appendFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { assertBuilt, launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { chromiumDriver, arm, result, install, framesStart, framesStop } from './lib/latency-driver'
import { PNG } from './lib/latency-rig'
import { mkTmp } from './lib/tmp'
import { EMOTES, HS_NAMES, frames } from './soak-frames'
import { fixtureHtml, PLATFORMS } from './render/lib'

const arg = (name: string, dflt?: string) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 ? process.argv[i + 1] : dflt
}
const OUT = arg('out')
if (!OUT) throw new Error('usage: bun scripts/soak-ext.ts --out <folder> [--minutes 45] [--rate 50] [--seed 1]')
const MINUTES = Number(arg('minutes', '45'))
const RATE = Number(arg('rate', '50'))
const SEED = Number(arg('seed', '1'))
const SAMPLE_MS = Number(arg('sample-secs', '60')) * 1000
const KEYS_EVERY_MS = Number(arg('keys-secs', '300')) * 1000
// --only twitch | inject: feed just the socket lines, or just the lines handed to the worker (to tell the two apart)
const ONLY = arg('only', '')
const CENSUS = process.argv.includes('--census')
// --census: every minute, the size of each top-level map / set / list / object of the service worker (census.csv)
const CENSUS_NAMES = CENSUS
  ? [...new Set(readdirSync(join(import.meta.dir, '..', 'src', 'background')).flatMap((f) => [...readFileSync(join(import.meta.dir, '..', 'src', 'background', f), 'utf8').matchAll(/^(?:const|let) ([A-Za-z_$][\w$]*) = (?:new (?:Map|Set)\(|\[\]|\{\})/gm)].map((m) => m[1])))]
  : []
/** the service worker's own v8 heap (used bytes, before and after a collection), over the devtools socket */
async function swHeapCdp(): Promise<[number, number]> {
  const list = (await (await fetch('http://127.0.0.1:9333/json')).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[]
  const t = list.find((x) => x.type === 'service_worker' && x.url.startsWith('chrome-extension://'))
  if (!t) return [-1, -1]
  const ws = new WebSocket(t.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let id = 0
  const call = (method: string) =>
    new Promise<any>((res) => {
      const me = ++id
      const on = (e: MessageEvent) => {
        const m = JSON.parse(String(e.data))
        if (m.id === me) {
          ws.removeEventListener('message', on)
          res(m.result)
        }
      }
      ws.addEventListener('message', on)
      ws.send(JSON.stringify({ id: me, method }))
    })
  await call('Runtime.enable')
  const a = await call('Runtime.getHeapUsage')
  await call('HeapProfiler.collectGarbage')
  const b = await call('Runtime.getHeapUsage')
  ws.close()
  return [Math.round(a.usedSize / 1e5) / 10, Math.round(b.usedSize / 1e5) / 10]
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// a two-frame gif: what an animated emote is here
const GIF = Buffer.from('R0lGODlhAQABAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQJCgAAACwAAAAAAQABAAACAkQBACH5BAkKAAAALAAAAAABAAEAAAICRAEAOw==', 'base64')

const TABS = [
  { id: 'soaktwa', twitch: 'soaktwa' },
  { id: 'soaktwb', twitch: 'soaktwb' },
  { id: 'soakkka', kick: 'soakkka' },
  { id: 'soakyta', youtube: 'https://www.youtube.com/watch?v=vidsoakyta' },
  { id: 'soakmix', twitch: 'soakmix', kick: 'soakmix', youtube: 'https://www.youtube.com/watch?v=vidsoakmix' },
  { id: 'soakkkb', kick: 'soakkkb' },
]
// the youtube rooms' ids in the frames are the tab ids the panel keys them by
const YT_TAB: Record<string, string> = { UCsoakyta00000000000000a: 'soakyta', UCsoakmix000000000000000: 'soakmix' }

const PAINTS = [
  { v: 1, base: { type: 'linear', angle: 90, stops: [{ color: '#ff8700', pos: 0 }, { color: '#d70000', pos: 100 }] }, effects: [{ id: 'pan', speed: 1 }], glow: null },
  JSON.parse(readFileSync(join(import.meta.dir, '..', 'tests', 'fixtures', 'hs-paint-diorama-solid-amber.json'), 'utf8')),
]

/** every process of the browser, by role, as kilobytes resident, and cpu seconds spent: read off /proc */
function procs(root: number) {
  const out = execFileSync('ps', ['-eo', 'pid=,ppid=,rss=,cputimes=,args='], { encoding: 'utf8', maxBuffer: 64e6 })
  const rows = out.split('\n').filter(Boolean).map((l) => {
    const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/)!
    return { pid: +m[1], ppid: +m[2], rss: +m[3], cpu: +m[4], args: m[5] }
  })
  const kids = new Map<number, number[]>()
  for (const r of rows) kids.set(r.ppid, [...(kids.get(r.ppid) ?? []), r.pid])
  const byPid = new Map(rows.map((r) => [r.pid, r]))
  const tree: typeof rows = []
  const walk = (p: number) => {
    const r = byPid.get(p)
    if (r) tree.push(r)
    for (const k of kids.get(p) ?? []) walk(k)
  }
  walk(root)
  const role = (a: string) =>
    a.includes('--type=gpu-process') ? 'gpu' : a.includes('--extension-process') ? 'ext' : a.includes('--type=renderer') ? 'web' : a.includes('--type=') ? 'other' : 'browser'
  const kb: Record<string, number> = { browser: 0, gpu: 0, ext: 0, web: 0, other: 0 }
  for (const r of tree) kb[role(r.args)] += r.rss
  return { kb, cpu: tree.reduce((s, r) => s + r.cpu, 0) }
}

const pct = (v: number[], q: number) => {
  if (!v.length) return 0
  const s = [...v].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(s.length * q))]
}

mkdirSync(OUT, { recursive: true })
assertBuilt()
const irc = startMockIrc({ history: () => [] })
if (!irc) throw new Error("openssl is needed for the mock irc server's certificate")
const profile = mkTmp('hs-ext-soak-')
const ctx = await launchWithExtension(profile, [
  '--window-size=1500,900',
  `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
  '--ignore-certificate-errors',
  ...(CENSUS ? ['--remote-debugging-port=9333'] : []),
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
])
let code = 0
try {
  // ---- the world: every host a fixture
  for (const h of ['https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**']) await ctx.route(h, (r: any) => r.abort())
  await ctx.route('https://heatsync.org/**', (r: any) => r.abort())
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  const globals = [
    ...EMOTES.map((e, i) => ({ id: e.id, name: e.name, url: `https://cdn.${e.provider === '7tv' ? '7tv.app' : e.provider === 'bttv' ? 'betterttv.net' : 'frankerfacez.com'}/emote/${e.id}${e.animated ? '-a' : ''}/1x.webp`, hash: e.id, provider: e.provider, zeroWidth: e.zw, os: i })),
    ...Array.from({ length: HS_NAMES }, (_, i) => ({ id: `hs${i}`, name: `Hs${String(i).padStart(3, '0')}x`, url: `https://cdn.heatsync.org/emote/Hs${String(i).padStart(3, '0')}x${i % 4 === 1 ? '-a' : ''}.webp`, hash: `hs${i}`, provider: 'heatsync', zeroWidth: false })),
  ]
  await ctx.route((u: URL) => u.hostname === 'heatsync.org' && u.pathname === '/api/emotes', (r: any) => r.fulfill(json({ emotes: globals })))
  await ctx.route((u: URL) => u.hostname === 'heatsync.org' && u.pathname.startsWith('/api/emotes/twitch/'), (r: any) => r.fulfill(json({ emotes: [] })))
  await ctx.route((u: URL) => u.hostname === 'heatsync.org' && u.pathname === '/api/emote-search', (r: any) => r.fulfill(json({ results: { '7tv': [], bttv: [], ffz: [] }, partial: false })))
  // the painted chatters are twitch ids 1..40
  await ctx.route((u: URL) => u.hostname === 'heatsync.org' && u.pathname === '/api/paints', (r: any) => {
    const ids = (new URL(r.request().url()).searchParams.get('ids') || '').split(',').filter(Boolean)
    const paints: Record<string, unknown> = {}
    for (const id of ids) paints[id] = /^\d+$/.test(id) && +id <= 40 ? PAINTS[+id % PAINTS.length] : null
    return r.fulfill(json({ paints, colors: {}, plus: {}, badges: {} }))
  })
  const picture = (r: any) => {
    const animated = /-a[/.]/.test(r.request().url())
    return r.fulfill({ status: 200, contentType: animated ? 'image/gif' : 'image/png', headers: { 'cache-control': 'public, max-age=86400' }, body: animated ? GIF : PNG })
  }
  for (const h of ['https://cdn.7tv.app/**', 'https://cdn.betterttv.net/**', 'https://cdn.frankerfacez.com/**', 'https://cdn.heatsync.org/**', 'https://static-cdn.jtvnw.net/**', 'https://files.kick.com/**']) await ctx.route(h, picture)
  const page0 = PLATFORMS.find((p) => p.name === 'twitch')!
  await ctx.route(page0.glob, (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(page0.body) }))
  await ctx.addCookies([
    { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
    { name: 'login', value: 'soakuser', domain: '.twitch.tv', path: '/', secure: true },
  ])
  let sw = ctx.serviceWorkers()[0]
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 20_000 })
  const extId = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const seed = await ctx.newPage()
  await seed.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'load' })
  await seed.evaluate(async (items: Record<string, unknown>) => {
    // @ts-ignore — extension page
    await chrome.storage.local.set(items)
  }, { heatsync_multichat: { channels: TABS }, user_info: { username: 'soakuser' } })
  await seed.close()

  const page = await ctx.newPage()
  const errors: string[] = []
  page.on('pageerror', (e: unknown) => errors.push(String(e).slice(0, 200)))
  await page.goto(page0.url, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#hs-mc-input', { timeout: 40_000 })
  await page.waitForTimeout(3000)
  for (const other of ctx.pages()) if (other !== page) await other.close().catch(() => {})
  await page.bringToFront()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Performance.enable')
  const d = chromiumDriver(page, cdp, ctx)
  await install(d)
  const tabCount = await page.evaluate(() => document.querySelectorAll('#hs-mc-tabbar .hs-mc-tab').length)
  console.log(`soak-ext: ${tabCount} tab buttons, ${MINUTES} min at ${RATE} lines/s -> ${OUT}`)
  // the youtube rooms are bound to their tabs the way the server's status frame does it
  await sw.evaluate(() => {
    const w = globalThis as any
    for (const [video, channelId] of [['vidsoakyta', 'soakyta'], ['vidsoakmix', 'soakmix']]) w.handleWSMessage({ type: 'youtube:status', videoId: video, channelId, status: 'connected', channelName: channelId, title: 'soak' })
  })

  // ---- the feed: lines due by the clock, twitch to the socket, the rest to the worker's reader
  const src = frames(SEED)
  const began = Date.now()
  let fed = 0
  let fedMin = 0
  let feeding = true
  const feeder = (async () => {
    while (feeding) {
      const due = Math.floor(((Date.now() - began) / 1000) * RATE)
      const batch: any[] = []
      while (fed < due) {
        const f = src.next().value!
        fed++
        fedMin++
        if (ONLY === 'inject' && f.i) continue
        if (ONLY === 'twitch' && !f.i) continue
        if (f.i) irc.push(`${f.i.replace('@T@', String(Date.now()))}\r\n`)
        else {
          const m = f.f as any
          if (m.type === 'youtube:chat' || m.type === 'youtube:delete') m.channelId = YT_TAB[m.channelId] ?? m.channelId
          batch.push(m)
        }
      }
      if (batch.length) await sw.evaluate((msgs: any[]) => msgs.forEach((m) => (globalThis as any).handleWSMessage(m)), batch).catch(() => {})
      await sleep(100)
    }
  })()

  // ---- the meter
  const root = Number(execFileSync('pgrep', ['-o', '-f', '--', `user-data-dir=${profile}`], { encoding: 'utf8' }).trim())
  const metrics = async () => {
    const { metrics: m } = await cdp.send('Performance.getMetrics')
    return (n: string) => m.find((x: any) => x.name === n)?.value ?? 0
  }
  appendFileSync(join(OUT, 'minutes.csv'), 't_s,page_heap_mb,page_heap_gc_mb,sw_heap_mb,nodes,rows,rss_total_mb,rss_web_mb,rss_ext_mb,rss_browser_mb,rss_gpu_mb,cpu_pct,lines,frame_p50_ms,frame_p99_ms,frame_max_ms,long_tasks,task_ms_per_s,script_ms_per_s\n')
  writeFileSync(join(OUT, 'keys.csv'), 't_s,kind,ms\n')
  let cpu0 = procs(root).cpu
  let m0 = await metrics()
  let tWall0 = Date.now()
  await page.evaluate(() => (window as any).__lat.frames())
  const keysRound = async (t: number) => {
    const sw0 = TABS.find((x) => x.id === 'soakmix')!
    await page.click(`#hs-mc-tabbar .hs-mc-tab[data-tab="${sw0.id}"]`).catch(() => {})
    await sleep(600)
    let plain = 0
    const clear = async () => {
      await page.click('#hs-mc-input').catch(() => {})
      await page.keyboard.press('Control+a')
      await page.keyboard.press('Backspace')
    }
    const read = `(() => { const e = document.getElementById('hs-mc-input'); return ((e.value ?? e.textContent) || '').length })()`
    while (plain < 50) {
      await clear()
      let n = 0
      for (const ch of 'hi Sv0') {
        n++
        await d.front()
        await arm(d, { from: 'keydown', key: ch, done: `${read} >= ${n}` })
        await d.type(ch)
        const r = await result(d)
        appendFileSync(join(OUT, 'keys.csv'), `${t},key,${r.ms?.toFixed(2) ?? 'NaN'}\n`)
        plain++
        await sleep(90)
      }
      for (let k = 0; k < 2; k++) {
        await arm(d, { from: 'keydown', key: 'Tab', done: `!!document.querySelector('#hs-mc-input img')` })
        await d.press('Tab')
        const r = await result(d)
        appendFileSync(join(OUT, 'keys.csv'), `${t},tab,${r.ms?.toFixed(2) ?? 'NaN'}\n`)
        await sleep(90)
      }
    }
    await clear()
    await page.keyboard.press('Escape')
  }

  let nextSample = SAMPLE_MS
  let nextKeys = KEYS_EVERY_MS
  let lastTab = 0
  while (Date.now() - began < MINUTES * 60_000) {
    const el = Date.now() - began
    if (el >= nextKeys) {
      nextKeys += KEYS_EVERY_MS
      await keysRound(Math.round(el / 1000))
      // and the panel moves on to another tab, as a person does
      lastTab = (lastTab + 1) % TABS.length
      await page.click(`#hs-mc-tabbar .hs-mc-tab[data-tab="${TABS[lastTab].id}"]`).catch(() => {})
    }
    if (el >= nextSample) {
      nextSample += SAMPLE_MS
      const gaps = await page.evaluate(() => {
        const r = (window as any).__lat.stop()
        ;(window as any).__lat.frames()
        return r as { gaps: [number, number][]; long: number }
      })
      const g = gaps.gaps.map((x) => x[1])
      const m1 = await metrics()
      const pre = m1('JSHeapUsedSize') / 1e6
      await cdp.send('HeapProfiler.collectGarbage')
      const post = (await metrics())('JSHeapUsedSize') / 1e6
      const swHeap = await sw.evaluate(() => (performance as any).memory?.usedJSHeapSize / 1e6 || 0).catch(() => 0)
      if (CENSUS) {
        const sizes: [string, number][] = await sw.evaluate((names: string[]) => names.map((n) => {
          let v: any
          try { v = (0, eval)(n) } catch { return [n, -1] }
          return [n, v instanceof Map || v instanceof Set ? v.size : Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : -1]
        }), CENSUS_NAMES).catch(() => [])
        const [h0, h1] = await swHeapCdp().catch(() => [-2, -2])
        sizes.push(['__sw_heap_mb', h0], ['__sw_heap_gc_mb', h1])
        appendFileSync(join(OUT, 'census.csv'), sizes.map(([n, z]) => `${Math.round(el / 1000)},${n},${z}`).join('\n') + '\n')
      }
      const dom = await page.evaluate(() => [document.querySelectorAll('#hs-mc-overlay *').length, document.querySelectorAll('#hs-mc-messages .hs-mc-msg').length])
      const p = procs(root)
      const wall = (Date.now() - tWall0) / 1000
      const cpu = ((p.cpu - cpu0) / wall) * 100
      cpu0 = p.cpu
      tWall0 = Date.now()
      const tot = Object.values(p.kb).reduce((a, b) => a + b, 0) / 1024
      const row = [
        Math.round(el / 1000), pre.toFixed(1), post.toFixed(1), (+swHeap).toFixed(1), m1('Nodes'), dom[1], tot.toFixed(0),
        (p.kb.web / 1024).toFixed(0), (p.kb.ext / 1024).toFixed(0), (p.kb.browser / 1024).toFixed(0), (p.kb.gpu / 1024).toFixed(0),
        cpu.toFixed(0), fedMin, pct(g, 0.5).toFixed(1), pct(g, 0.99).toFixed(1), pct(g, 1).toFixed(1), gaps.long,
        (((m1('TaskDuration') - m0('TaskDuration')) * 1000) / wall).toFixed(0), (((m1('ScriptDuration') - m0('ScriptDuration')) * 1000) / wall).toFixed(0),
      ]
      m0 = m1
      fedMin = 0
      appendFileSync(join(OUT, 'minutes.csv'), `${row.join(',')}\n`)
      console.log(row.join(','))
    }
    await sleep(500)
  }
  feeding = false
  await feeder
  console.log(`soak-ext done: ${fed} lines, page errors: ${errors.length} ${errors.slice(0, 3).join(' | ')}`)
  void framesStart
  void framesStop
} catch (e) {
  console.error(`✗ ${(e as Error).stack || e}`)
  code = 1
} finally {
  await Promise.race([ctx.close().catch(() => {}), sleep(20_000)])
  irc.stop()
  rmSync(profile, { recursive: true, force: true })
}
process.exit(code)
