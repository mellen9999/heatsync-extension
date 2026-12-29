/**
 * s9 — the s2 navigation chains in real Firefox, the built MV2 add-on (dist/firefox, or
 * E2E_FF_EXT) through geckodriver. Firefox injects into the page differently (no MAIN-world
 * content scripts, Xray wrappers, its own timers in background tabs), so a chain that holds in
 * chromium can still break here, and nothing else drove kick or youtube in firefox.
 *
 *   bun run build.js firefox --no-test && bun scripts/e2e/run.ts --only s9
 *
 * Invariants after every hop, as in s2: a live channel shows its chat flowing and the live tab
 * names it; kick's browse reads as no channel with the panel usable; an offline kick channel
 * reads offline; a youtube vod or home shows no chat from the stream before it; the overlay's
 * watchdogs stay quiet. Needs firefox + geckodriver.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { launchFirefox } from '../lib/firefox'
import {
  bad,
  ffYtWall,
  info,
  liveChannels,
  liveKickCalmer,
  liveYtVideo,
  ok,
  panel,
  ROOT,
  ringSince,
  rowsFlow,
  scenario,
  sleep,
  YT_VOD,
} from './lib'

const FF_EXT = process.env.E2E_FF_EXT || join(ROOT, 'dist', 'firefox')
type FF = Awaited<ReturnType<typeof launchFirefox>>
type Page = ReturnType<FF['asPage']>

async function waitPanel(ff: FF, ms = 30_000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(1000))
    if (await ff.page<boolean>(`return !!document.getElementById('hs-mc-container')`).catch(() => false)) return true
  return false
}

/**
 * A youtube page's rows come from the server relay alone here: the panel collapses youtube's own
 * chat frame (main-storage checkYtLive), which unloads the live_chat iframe the native tap reads,
 * and headless firefox shows no frame to read before that. A relay batch every 20-40s is a busy
 * stream, so youtube legs give flow a longer window than twitch and kick.
 */
const YT_FLOW_MS = 120_000

/** A fresh load: panel mounted, the tab the shown one, chat flowing. */
async function land(ff: FF, p: Page, url: string, label: string, flowMs?: number) {
  await ff.goto(url)
  if (!(await waitPanel(ff))) {
    await ffYtWall(ff)
    bad(`${label}: panel never mounted`)
    return false
  }
  if (!(await ff.ensureVisible())) info(`${label}: headless firefox still reads the tab hidden`)
  return flows(p, label, undefined, flowMs, ff)
}

async function flows(p: Page, label: string, expect?: string, ms = 45_000, ff?: FF) {
  const flowing = await rowsFlow(p, ms)
  const st: any = await panel(p)
  const live = (st.tabs || []).find((t: string) => t.startsWith('live='))
  info(`${label}: ${JSON.stringify({ url: st.url?.slice(0, 60), rows: st.rows, offline: st.offline, live })}`)
  if (!flowing) {
    // a youtube leg that ended on the captcha wall is skipped, said out loud (lib.ts bad)
    if (ff) await ffYtWall(ff)
    bad(`${label}: chat did not flow in the panel within ${ms / 1000}s`, st)
  }  else if (expect && live && !live.toLowerCase().includes(expect.slice(0, 10))) bad(`${label}: live tab names "${live}"`)
  else ok(`${label}: chat flows`, `${label}: live tab names "${live}"`)
  return flowing
}

async function twitch(ff: FF, p: Page) {
  const [a] = await liveChannels('twitch', 1)
  if (!(await land(ff, p, `https://www.twitch.tv/${a}`, `ff tw-${a}`))) return
  const to = await ff.page<string>(`
    const a = [...document.querySelectorAll('a.side-nav-card__link')].find((x) => (x.getAttribute('href') || '').toLowerCase() !== '/${a}')
    a?.click()
    return (a?.getAttribute('href') || '').slice(1).toLowerCase()`)
  if (!to) return info('ff twitch: no side-nav channel to hop to')
  await sleep(4000)
  await flows(p, `ff tw-hop-${to}`, to)
}

async function kick(ff: FF, p: Page) {
  const [a] = await liveChannels('kick', 1)
  if (!(await land(ff, p, `https://kick.com/${a}`, `ff kick-${a}`))) return
  // kick's own socket opens in a frame of the background page (kick refuses the add-on's origin)
  await ff.page(`document.dispatchEvent(new Event('hs-dbg-kick-tap')); return 1`)
  await sleep(1000)
  const tap = JSON.parse((await ff.page<string>('return document.documentElement.dataset.hsDbgKickTap || "{}"').catch(() => '{}')) || '{}')
  const last = (tap.tap || []).find(([s]: [string]) => s === a)?.[1]?.lastAt || 0
  // the channel is quoted: a rerun picks its own, and a quoted name is masked from the check's identity
  if (!tap.net?.connects || Date.now() - last > 30_000) bad(`ff kick: kick's own chat socket never delivered "${a}"`, { net: tap.net, tap: tap.tap })
  else ok(`ff kick: kick's own chat socket delivers "${a}"`, `ff kick: kick's own chat socket never delivered "${a}"`)
  await ff.page(`document.querySelector('a[href="/browse"], a[href^="/browse"]')?.click(); return 1`)
  await sleep(8000)
  // a page with no chat shows no panel and keeps the whole window: the panel is hidden, not
  // unmounted, so its box has no size here and the next channel brings it back as it was
  const br = await ff.page<{ path: string; noChannel: boolean; mounted: boolean; shown: boolean; gutter: number }>(`
    const c = document.getElementById('hs-mc-container')
    const r = c?.getBoundingClientRect()
    return { path: location.pathname, noChannel: document.body.classList.contains('hs-kick-no-channel'), mounted: !!c,
      shown: !!r && r.width > 0 && r.height > 0, gutter: Math.round(innerWidth - document.body.getBoundingClientRect().width) }`)
  const browseBad = 'ff kick: browse reached in-page reads as a channel page, shows the panel or reserves a column'
  if (!br.path.startsWith('/browse')) info(`ff kick: browse link did not navigate (${br.path})`)
  else if (!br.noChannel || br.shown || br.gutter > 2) bad(browseBad, br)
  else if (!br.mounted) bad('ff kick: browse took the panel out of the page (its state is kept hidden)', br)
  else ok('ff kick: browse reads as no channel, the panel hidden and the page whole', browseBad)
  // the hop lands on a room that is busy by its lines: the first card on browse can be a quiet room (nightly 12-29: a
  // chess channel that took 4 lines a minute read "chat did not flow in 45s" on both runs)
  const busy = (await liveKickCalmer(3).catch(() => [] as string[])).filter((c) => c !== a)
  const to = await ff.page<string>(`
    const busy = ${JSON.stringify(busy)}
    const cards = [...document.querySelectorAll('a[href^="/"]')].map((x) => x.getAttribute('href') || '')
      .filter((h) => /^\\/[A-Za-z0-9_-]{3,}$/.test(h) && !/^\\/(browse|categories|following|search|login|signup|terms|privacy|dmca)/.test(h) && h.slice(1).toLowerCase() !== '${a}')
    const h = cards.find((c) => busy.includes(c.slice(1).toLowerCase())) || (busy[0] ? '/' + busy[0] : cards[0])
    if (!h) return ''
    const card = document.querySelector('a[href="' + h + '"]')
    if (card) card.click(); else window.next?.router?.push(h)
    return h.slice(1).toLowerCase()`)
  if (!to) bad('ff kick: no channel card on browse')
  else {
    await sleep(4000)
    await flows(p, `ff kick-hop-${to}`, to)
  }
  const off = 'mellen'
  const offline = await ff
    .pageAsync<boolean>(
      `const done = arguments[arguments.length - 1]
       fetch('/api/v2/channels/${off}').then((r) => r.json()).then((j) => done(!j.livestream)).catch(() => done(false))`,
    )
    .catch(() => false)
  if (!offline) return info(`ff kick offline check skipped: ${off} is live or the channel api did not answer`)
  await ff.page(`window.next?.router?.push('/${off}'); return 1`)
  await sleep(15_000)
  // the hop itself has to land, or the live channel's lit dot reads as this check failing
  let path = await ff.page<string>('return location.pathname')
  if (path !== `/${off}`) {
    await ff.page(`window.next?.router?.push('/${off}'); return 1`)
    await sleep(15_000)
    path = await ff.page<string>('return location.pathname')
  }
  const dot = await ff.page<string>(`return document.querySelector('.hs-mc-tab[data-tab="live"]')?.dataset.live`)
  if (path !== `/${off}`) info(`ff kick offline check skipped: the in-page hop to /${off} never landed (still ${path})`)
  else if (dot === 'true') bad(`ff kick: offline channel ${off} reached in-page reads live`)
  else ok('ff kick: offline channel reached in-page reads offline', `ff kick: offline channel ${off} reached in-page reads live`)
}

async function youtube(ff: FF, p: Page) {
  const live = await liveYtVideo()
  if (!live) return
  const url = `https://www.youtube.com/watch?v=${live.id}`
  if (!(await land(ff, p, url, `ff yt-live-${live.handle}`, YT_FLOW_MS))) return
  await ff.goto(`https://www.youtube.com/watch?v=${YT_VOD}`)
  await sleep(20_000)
  const vod: any = await panel(p)
  if (vod.err) bad('ff yt: the vod page could not be read', vod.err)
  else if (vod.rows > 0 && !vod.offline) bad('ff yt: a vod opened after a livestream shows chat rows and a live panel', vod)
  else ok('ff yt: typed vod after a livestream: no stream chat, panel down', 'ff yt: a vod opened after a livestream shows chat rows and a live panel')
  if (!(await land(ff, p, url, 'ff yt-live-again', YT_FLOW_MS))) return
  await ff.page(`document.querySelector('a#logo, ytd-topbar-logo-renderer a')?.click(); return 1`)
  await sleep(8000)
  const home: any = await panel(p)
  if (home.err) bad('ff yt: the home page could not be read', home.err)
  else if (!home.offline && home.rows > 0) bad('ff yt: home after a livestream still shows a live chat panel', home)
  else ok('ff yt: home (in-page) after a livestream: panel down', 'ff yt: home after a livestream still shows a live chat panel')
  await ff.page('history.back(); return 1')
  await sleep(6000)
  if ((await ff.page<string>('return location.href')).includes(live.id)) await flows(p, 'ff yt-back-to-live', undefined, YT_FLOW_MS)
  else info('ff yt: back did not return to the stream')
}

export async function s9Firefox() {
  scenario('s9 firefox spa chains')
  if (!existsSync(join(FF_EXT, 'manifest.json'))) return bad(`no firefox build at ${FF_EXT}`)
  const ff = await launchFirefox()
  const p = ff.asPage()
  const t0 = Date.now()
  try {
    info(`firefox ${ff.version}, add-on ${await ff.install(FF_EXT)}`)
    for (const [site, run] of [
      ['twitch', twitch],
      ['kick', kick],
      ['youtube', youtube],
    ] as const) {
      try {
        await run(ff, p)
      } catch (e) {
        bad(`ff ${site} chain crashed: ${String((e as Error)?.message || e).slice(0, 200)}`)
      }
      const ring = await ringSince(p, t0)
      if (ring.bad.length) bad(`ff ${site}: overlay watchdogs fired`, ring.bad.slice(0, 6))
      else ok(`ff ${site}: the watchdog ring stayed quiet`, `ff ${site}: overlay watchdogs fired`)
    }
    const errs = await ff.addonErrors()
    if (errs.length) bad('ff: the add-on logged errors', errs.slice(0, 6))
  } finally {
    await ff.close()
  }
}
