/**
 * Real-site end-to-end plumbing: launch the built extension in chromium against live
 * twitch, kick and youtube, find who is live right now, and read the extension's own
 * health signals as the pass/fail oracle.
 *
 * Read-only on the platforms: navigation, clicks on links and the panel's own UI, never
 * a send, never a login. Every scenario runs in a throwaway profile.
 *
 * Oracles (no new instrumentation — what the extension already records):
 *   page   localStorage.hs_diag_ring — render_stall / ingest_gap / dom_thrash / long_frame
 *          events from the overlay's watchdogs (main-messages.js). It self-heals, so a
 *          stall leaves a fine-looking DOM: count events, never trust the final picture.
 *   page   hs-dbg-probe → documentElement.dataset.hsDbg (dev builds only): buffers per
 *          channel, currentTab, saved channels.
 *   sw     hs_errors, channelEmotesMap, tabChannels, __hsBootOk — read in the worker.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CHROME_BIN, loadChromium } from '../lib/chromium'
import { mkTmp, sweepStale } from '../lib/tmp'
import { scrub, scrubDeep, noteChat } from './chat-scrub'
import { kickIdIn7tv, linesInWindow, NoBusyRoom, noBusyReason, pickBusy, pickCool } from './busy-room'
import { type Finding, norm } from './confirm'
import { excusedByYtWall, noteFfYtWall, noteYtWall } from './yt-wall'
import { HOST_DIALOG_OPEN, isPanelTarget, lastClick, panelState, settleHostDialog, shownDetail, watchClicks } from './click-box'
import { knownIssue, utcDay } from './known'
import type { PanelLook } from './panel-shape'

/** a firefox leg's chance to say youtube walled it, before it reports what that wall broke */
export const ffYtWall = (ff: { page: <T>(script: string) => Promise<T> }) => noteFfYtWall(_scenario, ff, info)

export const ROOT = join(import.meta.dir, '..', '..')
export const EXT = process.env.E2E_EXT || join(ROOT, 'dist', 'chrome')
const EXT_DEFAULT = EXT
sweepStale()
export const OUT = process.env.E2E_OUT || join(tmpdir(), `hs-e2e-${Date.now()}`)
export const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ── verdicts ─────────────────────────────────────────────────────────────────
export type { Finding }
export const findings: Finding[] = []
export const passes: string[] = []
/** findings a dated entry in known.ts covered: said, kept in the report, not counted */
export const knownHits: { scenario: string; what: string; until: string }[] = []
/** the identity of every check that held (confirm.ts norm): what the second run is judged against */
export const passKeys: string[] = []
/** scenarios that could not run because the room they need was not there (busy-room.ts): said out loud, never a pass or a finding */
export const skips: { scenario: string; reason: string }[] = []
let _scenario = ''
export function scenario(name: string) {
  _scenario = name
  console.log(`\n── ${name} ──`)
}
/** `name` when the check has one of its own; otherwise it is named by its text (the same name `badAs` fails under) */
export function ok(rawMsg: string, name?: string) {
  const msg = scrub(rawMsg)
  passes.push(`${_scenario}: ${msg}`)
  passKeys.push(norm(name ?? msg))
  console.log(`  ✓ ${msg}`)
}
export function bad(rawWhat: string, rawDetail?: unknown, check?: string) {
  const what = scrub(rawWhat)
  const detail = scrubDeep(rawDetail)
  if (excusedByYtWall(_scenario, what, detail, !!process.env.CI)) {
    info(`skipped: youtube walled this runner (google.com/sorry), not counted: ${what}`)
    return
  }
  const known = knownIssue(_scenario, what, !!process.env.CI, utcDay(), panelState(lastClick(), _scenario, Date.now()))
  if (known) {
    knownHits.push({ scenario: _scenario, what, until: known.until })
    info(`known until ${known.until}, not counted: ${what} (${known.why})`)
    return
  }
  findings.push({ scenario: _scenario, what, detail, ...(check ? { check } : {}) })
  console.log(`  ✗ ${what}${detail === undefined ? '' : `\n      ${shownDetail(detail)}`}`)
}
/** a finding under the check's own name, its reason apart: the second run matches on the name only */
export function badAs(check: string, reason: string, detail?: unknown) {
  bad(`${check}: ${reason}`, detail, check)
}
export function info(msg: string) {
  console.log(`    · ${scrub(msg)}`)
}

/**
 * A host dialog left open over the panel (kick's login) is closed before a click meant for
 * the panel, with Escape as a person would, and said out loud: it is the host's, never a finding.
 * Its backdrop counts too (12-19: kick's alone sat over the composer and took the click). Bounded:
 * a dialog Escape does not close is named in the log and the click goes on to say what covers it.
 */
export async function clearHostDialogOn(page: any) {
  const count = () => page.evaluate((sel: string) => document.querySelectorAll(sel).length, HOST_DIALOG_OPEN).catch(() => 0) as Promise<number>
  const r = await settleHostDialog(count, () => page.keyboard.press('Escape'), sleep)
  if (!r.had) return
  const left = r.left
    ? await page
        .evaluate((sel: string) => [...document.querySelectorAll(sel)].slice(0, 3).map((e) => `${e.tagName.toLowerCase()}[${e.getAttribute('data-part') || e.getAttribute('data-slot') || String(e.className).slice(0, 30)}]`), HOST_DIALOG_OPEN)
        .catch(() => [])
    : []
  info(`a host dialog was open over the panel (${r.had} open part${r.had > 1 ? 's' : ''}): ${r.presses} Escape, ${r.left ? `${r.left} still there ${left.join(' ')}` : 'gone'}`)
}

async function clearHostDialog(frame: any, selector: unknown) {
  if (!isPanelTarget(selector)) return
  const page = frame.page?.()
  if (!page || frame !== page.mainFrame()) return
  await clearHostDialogOn(page)
}

/** the panel's box on the page this frame belongs to, null when the page does not answer in 3s */
async function readPanel(frame: any): Promise<PanelLook | null> {
  const read = frame
    .page()
    .mainFrame()
    .evaluate(() => {
      const c = document.getElementById('hs-mc-container')
      if (!c) return { mounted: false }
      const r = c.getBoundingClientRect()
      return {
        mounted: true,
        box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
        inView: r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight,
      }
    })
  return Promise.race([read, sleep(3000).then(() => null)]).catch(() => null) as Promise<PanelLook | null>
}

// ── launch ───────────────────────────────────────────────────────────────────
export async function launch(
  opts: {
    width?: number
    height?: number
    scale?: number
    args?: string[]
    /** keep the install tab (the welcome page) open and hand it back as env.welcome */
    keepWelcome?: boolean
    /** called for every page the browser opens, from the first moment: listeners attached here miss nothing */
    onPage?: (pg: any) => void
    /** reuse this profile dir (kept on close) instead of making a throwaway one */
    profile?: string
    /** load the extension from this dir instead of EXT */
    ext?: string
    /** browser ui language (chrome's own, what chrome.i18n follows), e.g. 'de'; default en-US */
    lang?: string
  } = {},
) {
  const EXT = opts.ext ?? EXT_DEFAULT
  if (!existsSync(join(EXT, 'manifest.json'))) throw new Error(`no built extension at ${EXT}`)
  const chromium = await loadChromium()
  const profile = opts.profile ?? mkTmp('hs-e2e-prof-')
  const ctx = await chromium.launchPersistentContext(profile, {
    executablePath: CHROME_BIN,
    headless: false,
    viewport: { width: opts.width ?? 1600, height: opts.height ?? 900 },
    deviceScaleFactor: opts.scale ?? 1,
    locale: opts.lang ?? 'en-US',
    userAgent: UA,
    // chrome on linux reads its ui language from LANGUAGE, --lang alone is not always enough
    ...(opts.lang ? { env: { ...process.env, LANGUAGE: opts.lang } } : {}),
    args: [
      ...(opts.lang ? [`--lang=${opts.lang}`] : []),
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      '--headless=new',
      '--no-sandbox',
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
      ...(opts.args ?? []),
    ],
  })
  const watchWall = (pg: any) =>
    pg.on('framenavigated', (f: any) => {
      if (f === pg.mainFrame()) noteYtWall(_scenario, f.url(), info)
    })
  ctx.on('page', watchWall)
  for (const pg of ctx.pages()) watchWall(pg)
  // every click remembers the panel's box beside it: a known "click timed out" is forgiven only for a panel that was fine (known.ts)
  const watchClick = (pg: any) => watchClicks(Object.getPrototypeOf(pg.mainFrame()), readPanel, () => _scenario, Date.now, clearHostDialog)
  ctx.on('page', watchClick)
  for (const pg of ctx.pages()) watchClick(pg)
  if (opts.onPage) {
    ctx.on('page', opts.onPage)
    for (const pg of ctx.pages()) opts.onPage(pg)
  }
  // E2E_CPU_SLOW=4: every page runs on a cpu four times slower, the way a ci runner does
  const slow = Number(process.env.E2E_CPU_SLOW || 0)
  if (slow > 1)
    ctx.on('page', (pg: any) => {
      ctx
        .newCDPSession(pg)
        .then((c: any) => c.send('Emulation.setCPUThrottlingRate', { rate: slow }))
        .catch(() => {})
    })
  // youtube's consent wall would otherwise sit over every page; kick's onetrust banner and its
  // dark filter took every kick click for ten minutes of the 12-28 nightly (s27, s28) — closed
  // the way a visitor's own click leaves it
  await ctx.addCookies([
    { name: 'SOCS', value: 'CAI', domain: '.youtube.com', path: '/' },
    { name: 'OptanonAlertBoxClosed', value: new Date().toISOString(), domain: '.kick.com', path: '/' },
  ])
  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 20_000 }))
  const extId = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1] as string
  // the install tab (welcome page) is not part of any scenario
  await sleep(2500)
  if (!opts.keepWelcome) for (const pg of ctx.pages()) if (pg.url().includes('welcome')) await pg.close().catch(() => {})
  const welcome = opts.keepWelcome ? ctx.pages().find((pg: any) => pg.url().includes('welcome')) : undefined
  const close = async () => {
    await ctx.close().catch(() => {})
    if (!opts.profile) rmSync(profile, { recursive: true, force: true })
  }
  return { ctx, extId, profile, close, welcome, worker: () => ctx.serviceWorkers()[0] || sw }
}
export type Env = Awaited<ReturnType<typeof launch>>

/**
 * Errors the sites throw with the extension off (checked in a clean chromium):
 * twitch's keyboard-layout read from a cross-origin frame. youtube's "Unsafe attempt to
 * load URL" flood is console, not pageerror, so it never reaches here.
 */
const HOST_OWN = [
  /getLayoutMap\(\) must be called from a top-level browsing context/,
  // kick's own rpc client, a request cut by a reload or a dropped line: the rejection is thrown
  // from kick's chunk and nobody there catches it (s21 on github's runner)
  /ConnectError: \[unknown\] Failed to fetch/,
]

/** Watch a page's own errors, minus the ones the site throws without us. */
export function watchErrors(p: any, label: string, sink: string[]) {
  p.on('pageerror', (e: unknown) => {
    const msg = String(e)
    // where it threw: an extension frame is ours, a site frame is the site's
    const at = String((e as Error)?.stack || '')
      .split('\n')
      .find((l) => /^\s+at /.test(l))
      ?.trim()
    // a twitch panel extension's iframe (*.ext-twitch.tv) is a third party's code, not ours
    // so is the ad player the site loads from google (kick: ima3.js threw inside itself)
    if (/\.ext-twitch\.tv\/|\/\/imasdk\.googleapis\.com\//.test(at || '')) return
    if (!HOST_OWN.some((re) => re.test(msg)))
      sink.push(`${label} pageerror: ${msg.slice(0, 300)}${at ? ` (${at.slice(0, 160)})` : ''}`)
  })
}

/**
 * Errors a page threw with the extension loaded that the page may throw by itself: the same url
 * is loaded in a browser with no extension, and what it throws there too is taken out of `errs`
 * and said as a note. What only shows with the extension stays, as ours.
 *
 * Kick's pop-out throws react's hydration error #418 on github's runner in every run and never
 * on a desk (0 of 12 loads, cpu 6x slower). We broke that hydration once (b8ff6c3a), so
 * it is not waved through by name: the bare browser on the same machine is the judge.
 */
export async function minusHostOwn(
  errs: string[],
  re: RegExp,
  url: string,
  what: string,
  view = { width: 1600, height: 900 },
  loads = 3,
): Promise<string[]> {
  const mine = errs.filter((e) => re.test(e))
  if (!mine.length) return errs
  const chromium = await loadChromium()
  const profile = mkTmp('hs-e2e-bare-')
  let alone = 0
  let ran = 0
  try {
    const bare = await chromium.launchPersistentContext(profile, {
      executablePath: CHROME_BIN,
      headless: false,
      viewport: view,
      userAgent: UA,
      args: ['--headless=new', '--no-sandbox', '--mute-audio', '--autoplay-policy=no-user-gesture-required'],
    })
    try {
      for (; ran < loads && !alone; ran++) {
        const p = await bare.newPage()
        p.on('pageerror', (e: unknown) => {
          if (re.test(String(e))) alone++
        })
        await p.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {})
        await sleep(20_000)
        await p.close().catch(() => {})
      }
    } finally {
      await bare.close().catch(() => {})
    }
  } catch (e) {
    info(`${what}: the no-extension control could not run (${String(e).slice(0, 100)}): the error stays ours`)
    return errs
  } finally {
    rmSync(profile, { recursive: true, force: true })
  }
  if (!alone) {
    info(`${what}: ${ran} loads with no extension threw nothing like it: the error is ours`)
    return errs
  }
  info(`${what}: the page throws it with no extension too (load ${ran} of the control): not ours, ${mine.length} dropped — ${mine[0].slice(0, 110)}`)
  return errs.filter((e) => !re.test(e))
}

/** Write chrome.storage from an extension page — the way the popup/settings do it. */
export async function extStorage(env: Env, fn: (arg: any) => Promise<unknown>, arg?: unknown) {
  const s = await env.ctx.newPage()
  try {
    await s.goto(`chrome-extension://${env.extId}/popup.html`, { waitUntil: 'load' })
    return await s.evaluate(fn, arg)
  } finally {
    await s.close().catch(() => {})
  }
}

export type SavedChannel = { id: string; twitch?: string; kick?: string; youtube?: string }
export async function saveChannels(env: Env, channels: SavedChannel[]) {
  await extStorage(
    env,
    // @ts-ignore — extension page
    async (chs) => chrome.storage.local.set({ heatsync_multichat: { channels: chs } }),
    channels.map((c) => ({ twitch: '', kick: '', youtube: '', ...c })),
  )
}
export async function setUiSetting(env: Env, key: string, value: unknown) {
  await extStorage(
    env,
    async ([k, v]: [string, unknown]) => {
      // @ts-ignore — extension page
      const cur = (await chrome.storage.sync.get('ui_settings')).ui_settings || {}
      // @ts-ignore
      await chrome.storage.sync.set({ ui_settings: { ...cur, [k]: v } })
    },
    [key, value],
  )
}

// ── live channels ────────────────────────────────────────────────────────────
type Stream = { username: string; platform: string; viewerCount?: number }
let _top: Stream[] | null = null
async function top(): Promise<Stream[]> {
  if (_top) return _top
  const r = await fetch('https://heatsync.org/api/live/top?limit=100')
  if (!r.ok) throw new Error(`heatsync.org/api/live/top ${r.status}`)
  _top = ((await r.json()) as { streams: Stream[] }).streams
  return _top
}
/** every live channel on a platform, busiest viewers first; kick falls back to kick's own list when heatsync's is short of `atLeast` */
async function liveNames(platform: 'twitch' | 'kick', atLeast: number): Promise<string[]> {
  let names = (await top())
    .filter((s) => s.platform === platform)
    .sort((a, b) => (b.viewerCount ?? 0) - (a.viewerCount ?? 0))
    .map((s) => s.username.toLowerCase())
  if (platform === 'kick' && names.length < atLeast) {
    const r = await fetch('https://kick.com/stream/livestreams/en?page=1&limit=25&sort=desc', {
      headers: { 'user-agent': UA },
    }).catch(() => null)
    const j: any = r?.ok ? await r.json().catch(() => null) : null
    for (const d of j?.data ?? []) if (d?.channel?.slug) names.push(String(d.channel.slug).toLowerCase())
    names = [...new Set(names)]
  }
  return names
}
/** The n busiest live channels on a platform — busy, so silence is never mistaken for a stall. */
export async function liveChannels(platform: 'twitch' | 'kick', n: number): Promise<string[]> {
  const names = await liveNames(platform, n)
  if (names.length < n) throw new Error(`only ${names.length} live ${platform} channels found, wanted ${n}`)
  return names.slice(0, n)
}
/**
 * n kick channels to read a leg on: busy ones, but never the busiest. Kick's busiest room starves its
 * own page (the s25 known entry: kick re-checks its :has rules on every row), so on the runner every
 * click there times out and the read says nothing about the leg. The channels from the sixth busiest
 * on still flow names to click. With fewer than n rooms past the skip live, the whole list is asked.
 *
 * Busy is what a room says, not its viewer count (busy-room.ts): each candidate, in list order, is asked
 * for its lines in the last minute, and only one with BUSY_LINES or more is read on. Fewer than n busy
 * rooms (or none live) throws NoBusyRoom: the scenario is a loud SKIP (run.ts), never a pass.
 */
export const KICK_SKIP = 5
export async function liveKickCalmer(n: number, withEmotes = false): Promise<string[]> {
  const names = await liveNames('kick', KICK_SKIP + n).catch(() => [] as string[])
  let candidates = names.length >= KICK_SKIP + n ? names.slice(KICK_SKIP) : names
  // a leg that types an emote of the room's own set needs a room that has one: most kick rooms have no 7tv
  // set (nightly 12-29: rezaauditore, no 7tv user at all, s18 "no 7tv/bttv/ffz emote" twice)
  if (withEmotes) {
    const has = await Promise.all(candidates.slice(0, EMOTE_PROBES).map(kickHas7tvSet))
    candidates = candidates.slice(0, EMOTE_PROBES).filter((_, i) => has[i])
  }
  const { busy, looked } = await pickBusy(candidates, n, kickLines)
  if (busy.length < n) throw new NoBusyRoom(noBusyReason(n, busy.length, looked))
  return busy
}
/** kick rooms asked whether they have a 7tv set, in list order */
const EMOTE_PROBES = 30
/** a kick room has a 7tv emote set with emotes in it (7tv's public api, the read the add-on makes); false when unanswered */
async function kickHas7tvSet(slug: string): Promise<boolean> {
  const get = (url: string, init?: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
  const q = `query { users(query: "${slug.replace(/[^a-z0-9_-]/gi, '')}") { connections { platform id username } } }`
  const g: any = await get('https://7tv.io/v3/gql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: q }) })
  const id = kickIdIn7tv(g?.data?.users, slug)
  if (!id) return false
  const u: any = await get(`https://7tv.io/v3/users/kick/${id}`)
  return (u?.emote_set?.emotes?.length ?? 0) > 0
}
/**
 * n live kick channels for a check that needs the page, not the flow: past the busiest, and not a hot room
 * (busy-room.ts pickCool). The busiest room starves its page and every click on the panel there times out
 * (nightly 12-29: s28 on deepins02, the settings tabs never switched and three controls read "not on the
 * page", twice on a fresh profile; green on a calmer room that morning). Never throws for a calm night.
 */
export async function liveKickCool(n: number): Promise<string[]> {
  const names = await liveNames('kick', KICK_SKIP + n)
  if (names.length < n) throw new Error(`only ${names.length} live kick channels found, wanted ${n}`)
  const candidates = names.length >= KICK_SKIP + n ? names.slice(KICK_SKIP) : names
  return pickCool(candidates, n, kickLines)
}
/** lines a kick room took in the last minute (heatsync's own recent-lines answer); null when it did not answer */
async function kickLines(slug: string): Promise<number | null> {
  const r = await fetch(`https://heatsync.org/api/recent/kick/${encodeURIComponent(slug)}`, { signal: AbortSignal.timeout(10_000) }).catch(() => null)
  const j: any = r?.ok ? await r.json().catch(() => null) : null
  return Array.isArray(j?.messages) ? linesInWindow(j.messages, Date.now()) : null
}
async function ytGet(url: string) {
  const res = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'en', cookie: 'SOCS=CAI' } }).catch(() => null)
  return res?.ok ? await res.text().catch(() => '') : ''
}
/** messages youtube's own chat page holds for a live video right now */
async function ytChatMessages(id: string) {
  return (await ytGet(`https://www.youtube.com/live_chat?is_popout=1&v=${id}`)).split('"liveChatTextMessageRenderer"').length - 1
}
const YT_BUSY = 5
/** A youtube video that is live right now (canonical url of the handle's /live) and whose own chat holds messages: a quiet chat can't prove flow. Busy news chats first. */
export async function liveYtVideo(handles = ['aljazeeraenglish', 'SkyNews', 'LofiGirl', 'lofigirl', 'chillhopmusic', 'SpaceVideosHD']) {
  const quiet: string[] = []
  for (const h of handles) {
    const html = await ytGet(`https://www.youtube.com/@${h}/live`)
    const id = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/)?.[1]
    if (!id || !/"isLiveNow":true|"isLive":true/.test(html)) continue
    // a 24/7 stream can be live with an empty chat (12-23 SpaceVideosHD: 0 messages), which read
    // as "chat never flowed" in every youtube leg
    const n = await ytChatMessages(id)
    if (n >= YT_BUSY) return { handle: h, id }
    quiet.push(`${h} (${n})`)
  }
  const why = quiet.length ? `live but chat quiet: ${quiet.join(', ')}` : 'no live stream'
  // youtube serves datacenter ips (the nightly's runner) no live page, or only quiet ones: there
  // the youtube legs are skipped out loud; on a home line it is a broken scenario
  if (process.env.CI) {
    info(`skipped: youtube shows this ip ${why}, youtube legs not run`)
    return null
  }
  throw new Error(`no busy live youtube stream found (${why})`)
}
export const YT_VOD = 'jNQXAC9IVRw' // "me at the zoo" — a plain upload, never live

// ── page oracles ─────────────────────────────────────────────────────────────
export const BAD_RING = ['render_stall', 'ingest_gap', 'dom_thrash', 'zebra_flicker', 'vis-render-error', 'index_desync'] as const

/** Ring events since t0 (all tabs of this origin share the ring; each entry names its tab). */
export async function ringSince(p: any, t0: number) {
  const arr: any[] = await p
    .evaluate(() => {
      try {
        return JSON.parse(localStorage.getItem('hs_diag_ring') || '[]')
      } catch {
        return []
      }
    })
    .catch(() => [])
  const recent = arr.filter((e) => e.t >= t0)
  const counts: Record<string, number> = {}
  for (const e of recent) counts[e.e] = (counts[e.e] || 0) + 1
  // ingest_gap fires on any 3s+ pause after a burst. Its probe asks the worker right after:
  // the worker holding newer lines than the tab = delivery died (ours); not = nothing was
  // said upstream either (a chat that paused). With no probe, only a 10s+ gap counts (the
  // overlay's own outage line); with one, 10s+ counts when the worker held newer lines.
  // And one hitch under 10s is a hitch: a loaded machine holds a tab's timers that long once
  // (a 4s one on a ci runner's first twitch load, nightly 11-18). The overlay itself only acts
  // at 10s. A second one on the same channel, or one of 10s, is a finding.
  const gaps = recent.filter((x) => x.e === 'ingest_gap')
  const probeOf = (e: any) => recent.find((x) => x.e === 'ingest_gap_probe' && x.ch === e.ch && x.t >= e.t && x.t - e.t < 5000)
  const delivered = (e: any) => {
    if (e.e !== 'ingest_gap') return true
    const probe = probeOf(e)
    // 10s+ is the overlay's own outage line (it asks the worker again), but the probe still decides what
    // it means: the worker holding nothing newer either = the room said nothing (a thin or offline chat
    // in a hidden tab; the re-ask finds nothing and costs nothing). Without a probe it stays a finding.
    if (e.gapS >= 10) return !probe || probe.bgAheadS >= 2
    return !!probe && probe.bgAheadS >= 2 && gaps.filter((x) => x.ch === e.ch).length > 1
  }
  // render_stall says why the newest line is not drawn when something of the reader's is in the
  // way (a card over the list, a form, a reader scrolled up): that one is the list doing as told.
  const blocked = (e: any) => e.e === 'render_stall' && (e.editing || e.panel || e.card || e.scrolledUp)
  // one stall under 10s that nothing repeats is the list catching up (it redraws on its own right
  // after logging): a hitch, like a short gap. A second one in the tab, or one of 10s+, is a finding.
  const stalls = recent.filter((x) => x.e === 'render_stall' && !blocked(x))
  const hitch = (e: any) => e.e === 'render_stall' && e.ageS < 10 && stalls.filter((x) => x.tab === e.tab).length === 1
  // a gap carries its probe: the worker ahead of the tab is our delivery, both quiet is the chat
  const bad = recent
    .filter((e) => (BAD_RING as readonly string[]).includes(e.e) && delivered(e) && !blocked(e) && !hitch(e))
    .map((e) => (e.e === 'ingest_gap' ? { ...e, probe: probeOf(e) || 'none' } : e))
  return { recent, counts, bad }
}

/** dev-build probe: buffers per channel, currentTab, saved channels. */
/**
 * Is the chat list at its tail and following? Looked at from inside the page every 10ms: a look
 * from outside can land between a row's append and its pin a frame later, and a window nobody
 * can see (covered, unfocused) pins in lumps up to a second apart. A list that follows is at its
 * tail at some look in the second half of the window; one that stopped is behind in all of them.
 */
export function tailFollows(p: any, ms = 2500, within = 24): Promise<{ ok: boolean; min: number; max: number; looks: number; top: [number, number] }> {
  return p.evaluate(
    ({ ms, within }: { ms: number; within: number }) =>
      new Promise((res) => {
        const l = document.getElementById('hs-mc-messages') as HTMLElement
        const t0 = performance.now()
        const top0 = l.scrollTop
        let min = Number.POSITIVE_INFINITY
        let max = 0
        let looks = 0
        let okAt = -1
        const id = setInterval(() => {
          const g = l.scrollHeight - l.scrollTop - l.clientHeight
          const at = performance.now() - t0
          looks++
          min = Math.min(min, g)
          max = Math.max(max, g)
          if (g <= within) okAt = at
          if (at < ms) return
          clearInterval(id)
          res({ ok: okAt >= ms / 2, min: Math.round(min), max: Math.round(max), looks, top: [Math.round(top0), Math.round(l.scrollTop)] })
        }, 10)
      }),
    { ms, within },
  )
}

export async function dbg(p: any): Promise<any> {
  return p
    .evaluate(() => {
      delete document.documentElement.dataset.hsDbg
      document.dispatchEvent(new CustomEvent('hs-dbg-probe'))
      const raw = document.documentElement.dataset.hsDbg
      if (!raw) return { err: 'no probe answer (minified build?)' }
      try {
        return JSON.parse(raw)
      } catch {
        return { err: raw }
      }
    })
    .catch((e: unknown) => ({ err: String(e) }))
}

/** What the panel shows right now. */
export async function panel(p: any): Promise<any> {
  const look = await p
    .evaluate(() => {
      const ct = document.getElementById('hs-mc-container') as HTMLElement | null
      const r = ct?.getBoundingClientRect()
      const rows = [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')] as HTMLElement[]
      const tabEls = [...document.querySelectorAll('.hs-mc-tab[data-tab]')] as HTMLElement[]
      const active =
        tabEls.find((t) => t.classList.contains('active') || t.getAttribute('aria-selected') === 'true') || null
      const tail = rows.slice(-40)
      return {
        mounted: !!ct,
        box: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null,
        offline: document.body.classList.contains('hs-offline'),
        rows: rows.length,
        activeTab: active?.dataset.tab || null,
        tabs: tabEls.map((t) => `${t.dataset.tab}=${(t.textContent || '').trim().slice(0, 24)}`),
        tailImgs: tail.reduce((n, r) => n + r.querySelectorAll('img').length, 0),
        // the newest row as a number, never its words: a run's record is public
        seen: rows.slice(-200).map((r) => [(r.querySelector('.hs-mc-user:not(.hs-mc-reply-user)') as HTMLElement | null)?.dataset.username || '', r.classList.contains('hs-mc-system') ? '' : r.textContent || '']),
        lastRowSig: ((t) => [...t].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, t.length))((tail.at(-1)?.textContent || '').trim()),
        url: location.href,
      }
    })
    .catch((e: unknown) => ({ err: String(e) }))
  // the rows seen go to the scrubber (chat-scrub.ts) and never leave in the record
  const { seen, ...rest } = look as { seen?: [string, string][] } & Record<string, unknown>
  if (seen) noteChat(seen)
  return rest
}

/** Rows keep arriving: the newest row's text changes within `ms`. */
export async function rowsFlow(p: any, ms = 30_000) {
  const first = await panel(p)
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    await sleep(2000)
    const now = await panel(p)
    if (now.rows && (now.lastRowSig !== first.lastRowSig || now.rows !== first.rows)) return true
  }
  return false
}

export async function waitPanel(p: any, ms = 30_000) {
  return p
    .waitForSelector('#hs-mc-container', { timeout: ms, state: 'attached' })
    .then(() => true)
    .catch(() => false)
}

/**
 * A real pointer press at the element's middle once it is on the page with a box and on top there: null when the
 * press went, else why not (never there, or what covered it). `text` picks the match whose words are exactly that.
 * Not page.click: a busy kick room starves its frames, so playwright's "stable" wait (two frames, same box) and its
 * after-click wait on kick's own scheduled navigations run out while the press itself would land (s27 12-26; s16's
 * remove on a kick page and s18's composer on kick 12-28). The caller judges by what the press did.
 */
export async function press(p: any, sel: string, o: { button?: 'left' | 'right'; text?: string; timeout?: number } = {}): Promise<string | null> {
  const find = ([sel, text]: [string, string | null]) => {
    const el = ([...document.querySelectorAll(sel)] as HTMLElement[]).find((e) => text === null || (e.textContent || '').trim() === text)
    if (!el) return null
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) return null
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    const top = document.elementFromPoint(x, y) as HTMLElement | null
    const over = top ? `${top.tagName.toLowerCase()}${top.id ? `#${top.id}` : ''}.${String(top.className).slice(0, 50)}` : 'nothing (off screen)'
    return { x, y, onTop: !!top && el.contains(top), over }
  }
  const arg = [sel, o.text ?? null]
  // polled on a timer, not on frames: a starved page still runs its tasks
  const there = await p.waitForFunction(find, arg, { timeout: o.timeout ?? 5000, polling: 200 }).then(
    () => true,
    () => false,
  )
  const at = there ? await p.evaluate(find, arg).catch(() => null) : null
  if (!at) return `${sel}${o.text ? ` "${o.text}"` : ''} never on the page with a box`
  if (!at.onTop) return `${sel} covered by ${at.over}`
  await p.mouse.click(at.x, at.y, { button: o.button ?? 'left' })
  return null
}

/** press, and a miss thrown as the click it stands for */
export async function mustPress(p: any, sel: string, o: Parameters<typeof press>[2] = {}) {
  const miss = await press(p, sel, o)
  if (miss) throw new Error(`press: ${miss}`)
}

/** Null when a pointer can reach the panel's tab bar; else what sits over it and how the page is laid out.
 *  (Twitch read as "no channel" off a page not drawn yet put the bar under twitch's own top bar, 11-18.) */
export async function tabBarHit(p: any): Promise<null | Record<string, unknown>> {
  return p.evaluate(() => {
    const t = document.querySelector('#hs-mc-tabbar .hs-mc-tab.active, #hs-mc-tabbar .hs-mc-tab') as HTMLElement | null
    const lay = () => {
      const c = document.getElementById('hs-mc-container')
      const cr = c?.getBoundingClientRect()
      return {
        body: document.body.className.split(/\s+/).filter((x) => x.startsWith('hs-')).join(' '),
        container: cr ? [cr.left, cr.top, cr.width, cr.height].map(Math.round) : null,
        parent: c?.parentElement ? `${c.parentElement.tagName.toLowerCase()}.${String(c.parentElement.className).split(/\s+/).slice(-2).join('.')}` : null,
        navVar: document.documentElement.style.getPropertyValue('--hs-twitch-topnav-h') || document.documentElement.style.getPropertyValue('--hs-kick-topnav-h'),
      }
    }
    if (!t) return { why: 'no tab in the bar', ...lay() }
    const r = t.getBoundingClientRect()
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) as HTMLElement | null
    if (at && t.contains(at)) return null
    return { why: 'covered', over: at ? `${at.tagName.toLowerCase()}#${at.id}.${String(at.className).slice(0, 50)}` : 'nothing (off screen)', tab: [r.left, r.top, r.width, r.height].map(Math.round), ...lay() }
  })
}

/** Listener + node counts on the page's document/window through CDP (leak signal across navigations). */
export async function domCounters(ctx: any, p: any) {
  const s = await ctx.newCDPSession(p)
  try {
    await s.send('HeapProfiler.collectGarbage').catch(() => {})
    const c = await s.send('Memory.getDOMCounters')
    return { listeners: c.jsEventListeners, nodes: c.nodes, documents: c.documents }
  } finally {
    await s.detach().catch(() => {})
  }
}

// ── service worker oracles ───────────────────────────────────────────────────
export async function swState(env: Env) {
  const w = env.worker()
  return w
    .evaluate(async () => {
      // @ts-ignore — service worker globals (plain top-level bindings of a classic script)
      const map = typeof channelEmotesMap !== 'undefined' ? channelEmotesMap : {}
      const sets: Record<string, number | string> = {}
      for (const k of Object.keys(map)) sets[k] = Array.isArray(map[k]) ? map[k].length : String(map[k])
      // @ts-ignore
      const tabs =
        typeof tabChannels !== 'undefined' ? [...tabChannels.entries()].map(([id, v]) => [id, v?.channel]) : []
      // @ts-ignore
      const extras = typeof joinedExtraChannels !== 'undefined' ? [...joinedExtraChannels] : []
      // @ts-ignore
      const errs = ((await chrome.storage.local.get('hs_errors')).hs_errors || []).map((e: any) =>
        String(e?.msg || e?.message || JSON.stringify(e)).slice(0, 200),
      )
      // kick's own socket: which rooms it holds and how long since each one last delivered
      const ago = (m: Map<string, any>) => Object.fromEntries([...m].map(([k, e]) => [k, Math.round((Date.now() - e.lastAt) / 1000)]))
      // @ts-ignore
      const kst = typeof _kickSrcStats !== 'undefined' ? _kickSrcStats : null
      const kick = kst && {
        // @ts-ignore
        rooms: typeof _kpChannels !== 'undefined' ? [..._kpChannels.keys()] : [],
        // @ts-ignore
        sock: typeof _kpWs !== 'undefined' ? (_kpWs?.readyState ?? null) : null,
        tapAgoS: ago(kst.tap),
        relayAgoS: ago(kst.relay),
        net: { stopped: kst.net.stopped, streak: kst.net.streak, why: kst.net.lastReason, connects: kst.net.connects },
      }
      // @ts-ignore
      return { boot: self.__hsBootOk === true, sets, tabs, extras, errs, kick }
    })
    .catch((e: unknown) => ({ err: String(e) }))
}

// ── artifacts ────────────────────────────────────────────────────────────────
export async function shot(p: any, name: string) {
  mkdirSync(OUT, { recursive: true })
  await p.screenshot({ path: join(OUT, `${name}.png`) }).catch(() => {})
}
export function writeReport(extra: Record<string, unknown> = {}) {
  mkdirSync(OUT, { recursive: true })
  writeFileSync(join(OUT, 'report.json'), JSON.stringify(scrubDeep({ passes, findings, known: knownHits, ...extra }), null, 1))
}
