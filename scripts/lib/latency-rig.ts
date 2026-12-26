/**
 * The fixture world the latency bench runs in: a twitch page or a kick page (the same fixtures the render rigs
 * use), the BUILT extension on it, three channels of a busy room over a local irc socket, and a catalog of
 * emotes. Nothing leaves the machine: heatsync.org is aborted (but for the emote list), every platform host is
 * the fixture, and the profile is a throwaway.
 */
import { rmSync } from 'node:fs'
import { assertBuilt, launchWithExtension } from './chromium'
import { type Driver, chromiumDriver, firefoxDriver } from './latency-driver'
import { startFixtureWeb } from './ff-web'
import { FF_EXT_DIR, assertFirefoxBuilt } from './firefox'
import { startSession } from '../e2e/s30-driver'
import { ircRow } from './irc-rows'
import { startMockIrc } from './mock-irc'
import { mkTmp } from './tmp'
import { PLATFORMS, fixtureHtml } from '../render/lib'

export type Platform = 'twitch' | 'kick'
export const CHANNELS = ['probechan', 'probetwo', 'probethree']
/** rows each room sends on join: a full pane, and enough above it to scroll */
export const ROWS = 400

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

/** a room's emote list: enough names that a search and a Tab have a real catalog to walk. The last 100 (Qux0..Qux99)
 * are pictures nobody has drawn yet, served COLD_MS late like a cdn's first fetch: the tab-picture action times them */
export const EMOTES = Array.from({ length: 900 }, (_, i) => ({ id: String(9000 + i), name: i < 800 ? `Zork${i}` : `Qux${i - 800}`, url: `https://static-cdn.jtvnw.net/emoticons/v2/${9000 + i}/default/dark/1.0` }))
/** the twitch globals (Kappa and its kin): a hundred names whose pictures nobody has drawn yet, each used by one first Tab,
 * then `Fill0..` names so the set is as big as a real viewer's (HS_LAT_FILL, default 0: the other actions keep their baselines) */
export const GLOBALS = [
  { id: '25', name: 'Kappa', url: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/1.0' },
  ...Array.from({ length: 100 }, (_, i) => ({ id: String(7000 + i), name: `Glob${i}`, url: `https://static-cdn.jtvnw.net/emoticons/v2/${7000 + i}/default/dark/1.0` })),
  ...Array.from({ length: Number(process.env.HS_LAT_FILL || 0) }, (_, i) => ({ id: String(20000 + i), name: `Fill${i}`, url: `https://static-cdn.jtvnw.net/emoticons/v2/${20000 + i}/default/dark/1.0` })),
]
/** a picture's first fetch from a cdn, and heatsync's catalog search answering: what a Tab on a new word waits on */
export const COLD_MS = 150
export const SEARCH_MS = 90
const isCold = (url: string) => /\/emoticons\/v2\/(98\d\d|70\d\d|25)\//.test(url) || url.startsWith('https://cdn.7tv.app/')
const late = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** the catalog's answer for a word no room holds: ten 7tv rows, each a picture never fetched (its id is the word) */
export function catalogRows(q: string) {
  const id = (i: number) => `${Buffer.from(q).toString('hex')}${i}`
  return Array.from({ length: 10 }, (_, i) => ({ id: id(i), name: `${q}${i || ''}`, url: `https://cdn.7tv.app/emote/${id(i)}/1x.webp` }))
}

export const seedStorage = {
  // the globals a viewer's device already holds (the page reads them at load; the background's own fetch races the routes)
  global_emotes: GLOBALS.map((e) => ({ name: e.name, url: e.url, source: 'twitch', hash: e.id })),
  heatsync_multichat: { channels: CHANNELS.map((c) => ({ id: c, twitch: c, kick: '', youtube: '' })) },
  user_info: { username: 'probeuser' },
}

/** the host page. A link in it soft-navigates to another channel the way the platform's own router does (pushState). */
const NAV = `<a id="hs-lat-nav" href="/probetwo" onclick="history.pushState({}, '', '/probetwo'); return false" style="position:fixed;left:4px;bottom:4px;z-index:5;color:#fff">nav</a>`
const pageUrl = (platform: Platform) => (platform === 'twitch' ? 'https://www.twitch.tv/probechan' : 'https://kick.com/probechan')

export function pageFor(platform: Platform): { url: string; glob: string; html: string } {
  const p = PLATFORMS.find((x) => x.name === platform)!
  const nav = NAV
  const url = pageUrl(platform)
  return { url, glob: p.glob, html: fixtureHtml(p.body + nav) }
}

export interface Rig {
  driver: Driver
  /** chromium only: the devtools session, for a trace or a profile */
  cdp?: any
  platform: Platform
  /** the browser's own version line, for the report */
  version: string
  close(): Promise<void>
}

export async function startChromiumRig(platform: Platform, opts: { cpu?: number } = {}): Promise<Rig> {
  assertBuilt()
  const irc = startMockIrc({ history: (chan) => Array.from({ length: ROWS }, (_, i) => ircRow(chan, i, ROWS)) })
  if (!irc) throw new Error("openssl is needed for the mock irc server's certificate")
  const prof = mkTmp('hs-ext-latency-')
  const ctx = await launchWithExtension(prof, [
    '--window-size=1500,900',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ])
  // HS_NETLOG: every request's time, for a run that asks when a picture was fetched (scripts read globalThis.__netlog)
  if (process.env.HS_NETLOG) ctx.on('request', (r: any) => ((globalThis as any).__netlog ||= []).push([Date.now(), r.url()]))
  const close = async () => {
    await ctx.close().catch(() => {})
    irc.stop()
    rmSync(prof, { recursive: true, force: true })
  }
  try {
    const page = pageFor(platform)
    await ctx.route('https://heatsync.org/**', (r: any) => r.abort())
    for (const h of ['https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**']) await ctx.route(h, (r: any) => r.abort())
    await ctx.route('https://heatsync.org/api/emotes/twitch/channel/probechan', (r: any) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ emotes: EMOTES }) }),
    )
    // the globals: the server's own list is empty here, twitch's come from their own route (what the background merges)
    await ctx.route('https://heatsync.org/api/emotes/twitch/global', (r: any) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ emotes: GLOBALS }) }),
    )
    await ctx.route((u: URL) => u.hostname === 'heatsync.org' && u.pathname === '/api/emotes', (r: any) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ emotes: [] }) }),
    )
    await ctx.route((u: URL) => u.hostname === 'heatsync.org' && u.pathname === '/api/emote-search', async (r: any) => {
      const q = new URL(r.request().url()).searchParams.get('q') || ''
      await late(SEARCH_MS)
      // partial: a short word's answer here is never the whole catalog, so a longer word is always asked (the slow path)
      await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ results: { '7tv': catalogRows(q), bttv: [], ffz: [] }, partial: true }) })
    })
    // HS_LAT_DOWN=7005,7006: those pictures fail at the provider (a down cdn); heatsync's copy of them answers
    const down = new Set((process.env.HS_LAT_DOWN || '').split(',').filter(Boolean))
    await ctx.route((u: URL) => u.hostname === 'heatsync.org' && u.pathname === '/api/emotes/cdn', (r: any) =>
      r.fulfill({ status: 200, contentType: 'image/png', body: PNG }),
    )
    // note: routes switch the browser's HTTP cache off, so every new <img> of a url refetches it and replaces the entry a warm
    // held. A picture the chat rows keep drawing (Kappa, unless HS_LAT_NO_KAPPA_ROWS=1) therefore measures cold on its first
    // Tab here, where a real browser serves it from memory/http cache. Pictures no row draws (Glob*, Fill*) measure the warm.
    const picture = async (r: any) => {
      if (down.has(r.request().url().match(/v2\/(\d+)\//)?.[1] || '')) return r.abort('failed')
      if (isCold(r.request().url())) await late(COLD_MS)
      // a cdn's picture is cacheable (twitch's, 7tv's: a day or a year); without it every new <img> of a url asks again
      await r.fulfill({ status: 200, contentType: 'image/png', headers: { 'cache-control': 'public, max-age=86400' }, body: PNG })
    }
    await ctx.route('https://static-cdn.jtvnw.net/**', picture)
    await ctx.route('https://cdn.7tv.app/**', picture)
    await ctx.route(page.glob, (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: page.html }))
    await ctx.addCookies([
      { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
    ])
    let sw = ctx.serviceWorkers()[0]
    if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) throw new Error('no extension id')
    const seed = await ctx.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(async (items: Record<string, unknown>) => {
      // @ts-ignore — extension page
      await chrome.storage.local.set(items)
    }, seedStorage)
    await seed.close()

    const p = await ctx.newPage()
    await p.goto(page.url, { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 40_000 })
    await p.waitForFunction((n: number) => document.querySelectorAll('#hs-mc-messages .hs-mc-msg').length >= n, 150, { timeout: 40_000 })
    await p.waitForTimeout(3000)
    // the extension opens its welcome tab on install, which backgrounds this one and throttles rAF to 1Hz
    for (const other of ctx.pages()) if (other !== p) await other.close().catch(() => {})
    await p.bringToFront()
    const cdp = await ctx.newCDPSession(p)
    await cdp.send('Performance.enable')
    if (opts.cpu && opts.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: opts.cpu })
    return { driver: chromiumDriver(p, cdp, ctx), cdp, platform, version: ctx.browser()?.version() ?? 'chromium', close }
  } catch (e) {
    await close()
    throw e
  }
}

const until = async (f: () => Promise<unknown>, ms: number, every = 400) => {
  const t0 = Date.now()
  for (;;) {
    if (await f().catch(() => false)) return true
    if (Date.now() - t0 > ms) return false
    await new Promise((r) => setTimeout(r, every))
  }
}

export async function startFirefoxRig(platform: Platform): Promise<Rig> {
  if (!process.env.FF_EXT_DIR) assertFirefoxBuilt()
  const web = startFixtureWeb({
    history: (chan) => Array.from({ length: ROWS }, (_, i) => ircRow(chan, i, ROWS)),
    roomEmotes: EMOTES,
    globals: GLOBALS,
    pageExtra: NAV,
  })
  const s = await startSession(process.env.FF_EXT_DIR || FF_EXT_DIR, { profile: web.profile, prefs: web.prefs })
  const close = async () => {
    await s.close().catch(() => {})
    web.stop()
  }
  try {
    await s.store(seedStorage)
    if (platform === 'twitch') await s.main.goto('https://www.twitch.tv/__prime')
    await s.main.goto(pageUrl(platform))
    const up = await until(() => s.main.evaluate(() => document.querySelectorAll('#hs-mc-messages .hs-mc-msg').length >= 150), 60_000, 500)
    if (!up) throw new Error('firefox: the panel never drew its rows')
    await new Promise((r) => setTimeout(r, 3000))
    const version = String(await s.ff.privileged('return Services.appinfo.version').catch(() => 'firefox'))
    return { driver: firefoxDriver(s.ff, () => s.main.front()), platform, version: `firefox ${version}`, close }
  } catch (e) {
    await close()
    throw e
  }
}
