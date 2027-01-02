/**
 * The host canary: is the extension still usable on each platform's real page, right now?
 *
 *   bun scripts/canary/host.ts [--only kick] [--debug]
 *
 * One built extension (dist/chrome, or E2E_EXT), one fresh profile, one window (1600x900), one live
 * page per host. Per host: the panel is up, big enough and on screen; the composer takes a click and
 * one typed character (never sent); chat rows flow; every landmark the extension reads is found AND
 * sane (a bar that is the whole window is worse than a bar that is missing). A host that fails is
 * looked at once more on a fresh profile; only a check that fails both times counts.
 *
 * Green: one line per host. Red: ONE sentence a person can read at 3am, exit 1. Read-only, signed
 * out, nothing is ever sent. Writes host-skeleton-<host>.json, canary.json and a screenshot to
 * E2E_OUT (default: a temp dir).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, liveChannels, liveKickCalmer, liveYtVideo, OUT, panel, rowsFlow, sleep, waitPanel } from '../e2e/lib'
import { collect, format, type Host, judge, LANDMARKS, type Problem, type Skeleton } from './landmarks'
import { blankChat, chatIsBlank } from './blank'
import { costSentence, ELEMENT_LIMIT, askWorker, fixerEngaged, fixerSentence, measureCost, measureHoverToggle, TOGGLE_LIMIT, toggleSentence, waitFixer } from './cost'
import { isYtWall } from '../e2e/yt-wall'
import { plain } from './plain'
import { sentBy, watchSent } from './sent'
import { decide, type Outcome, sentence, walledOut } from './verdict'

const HOSTS: Host[] = ['kick', 'twitch', 'youtube']
const args = process.argv.slice(2)
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : ''
const debug = args.includes('--debug')
const OUTDIR = OUT
const RUN_LIMIT_MS = 9 * 60_000
const today = () => new Date().toISOString().slice(0, 10)

/** walled: the page ended on youtube's captcha wall (google.com/sorry) */
type Looked = { problems: Problem[]; skeleton: Skeleton | null; walled: boolean }
const VARS = ['--hs-kick-topnav-h', '--hs-kick-sidebar-w', '--hs-twitch-topnav-h', '--hs-twitch-sidenav-w']

/** the one live page this host gets: a channel's url, or null with the reason it has none */
export async function target(host: Host): Promise<{ url: string } | { why: string }> {
  try {
    if (host === 'youtube') {
      const v = await liveYtVideo()
      return v ? { url: `https://www.youtube.com/watch?v=${v.id}` } : { why: 'no live page from this address' }
    }
    // kick's busiest room starves its own page (the s25 known entry), so a click there times out
    // and says nothing about the extension: the canary reads a busy room past the busiest, as the legs do
    const [ch] = host === 'kick' ? await liveKickCalmer(1) : await liveChannels(host, 1)
    return { url: host === 'kick' ? `https://kick.com/${ch}` : `https://www.twitch.tv/${ch}` }
  } catch (e) {
    return { why: `no live page found (${plain(e, 80)})` }
  }
}

/** look at one live page in `env`: what is wrong with it, and the record of it */
export async function look(env: Awaited<ReturnType<typeof launch>>, host: Host, url: string): Promise<Looked> {
  const p = await env.ctx.newPage()
  try {
    await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {})
    const problems: Problem[] = []
    const mounted = await waitPanel(p, 30_000)
    if (mounted) {
      if (!(await rowsFlow(p, 20_000))) problems.push({ check: 'rows', text: 'no chat rows in 20s' })
      await sleep(3000)
    }
    const skeleton = (await p.evaluate(collect, {
      host,
      landmarks: LANDMARKS[host].map(({ name, sel }) => ({ name, sel })),
      vars: VARS,
      today: today(),
    })) as Skeleton
    problems.push(...judge(skeleton, host))
    if (mounted) {
      // a click lands in the composer and one character stays there: never Enter, never sent
      try {
        await p.click('#hs-mc-input', { timeout: 8000 })
        await p.keyboard.type('x')
        const text = await p.evaluate(() => document.getElementById('hs-mc-input')?.textContent ?? '')
        if (!text.includes('x')) problems.push({ check: 'composer', text: 'composer took the click but not the typed character' })
        await p.keyboard.press('Control+A')
        await p.keyboard.press('Backspace')
      } catch {
        problems.push({ check: 'composer', text: 'composer takes no click' })
      }
    }
    // kick: both measurements below read kick's own sheets until the fixer has swapped them in, so wait for it first
    // (a fixer that never takes hold is the finding, and says so, instead of the two counts it makes red)
    if (mounted && host === 'kick') {
      const fixer = await waitFixer(p).catch(() => null)
      if (fixer) {
        console.log(`kick: css fixer ${fixer.waitedMs}ms ${JSON.stringify(fixer.state)}`)
        if (!fixerEngaged(fixer.state)) problems.push({ check: 'css fixer', text: fixerSentence(fixer.state, await askWorker(p, env.worker())) })
      }
    }
    // every host: the panel's hover gate must not re-style the panel when the pointer is elsewhere (see cost.ts)
    if (mounted) {
      const hov = await measureHoverToggle(p).catch(() => null)
      if (hov) {
        console.log(`${host}: ${hov.elements} elements re-styled by 12 blur/leave/move rounds off the panel (${hov.recalcs} recalcs, limit ${TOGGLE_LIMIT})`)
        if (hov.elements > TOGGLE_LIMIT) problems.push({ check: 'hover gate', text: toggleSentence(hov) })
      }
    }
    // kick only: drawing 25 rows a second into a 500-row list must not re-style the page (see cost.ts)
    if (mounted && host === 'kick') {
      const cost = await measureCost(p).catch(() => null)
      if (cost) {
        console.log(`${host}: ${cost.elements} elements re-styled in 5s at 25 rows/s (${cost.recalcs} recalcs, limit ${ELEMENT_LIMIT})`)
        if (cost.elements > ELEMENT_LIMIT) problems.push({ check: 'style cost', text: costSentence(cost) })
      }
    }
    // never an install: a check-in with an id from this browser would be counted as a person
    const sent = sentBy(env.ctx)
    if (sent.withId) problems.push({ check: 'counted', text: `the canary's browser sent ${sent.withId} check-in(s) with an install id: it would be counted as an install` })
    console.log(`${host}: sent to heatsync.org ${sent.total} requests (${Object.entries(sent.paths).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}), ${sent.withId} check-ins with an id`)
    if (debug) console.log(JSON.stringify({ host, panel: await panel(p), observed: skeleton.observed, problems }, null, 1))
    // a picture only of a page that is red, and only once every chat list on it is hidden: the
    // layout is the point of the picture, other people's words are not (a public repo keeps it)
    if (problems.length) {
      await blankChat(p)
      if (await chatIsBlank(p)) await p.screenshot({ path: join(OUTDIR, `canary-${host}.png`) }).catch(() => {})
      else console.log(`${host}: no picture, the chat could not be hidden`)
    }
    return { problems, skeleton, walled: isYtWall(p.url()) }
  } finally {
    await p.close().catch(() => {})
  }
}

/** a fresh profile, one page; null when the browser itself would not start */
async function lookFresh(host: Host, url: string): Promise<Looked | null> {
  let env: Awaited<ReturnType<typeof launch>> | null = null
  try {
    env = await launch({ width: 1600, height: 900 })
    watchSent(env.ctx)
    return await look(env, host, url)
  } catch (e) {
    console.error(`${host}: the look failed to run (${plain(e, 120)})`)
    return null
  } finally {
    await env?.close().catch(() => {})
  }
}

async function main() {
  const t0 = Date.now()
  mkdirSync(OUTDIR, { recursive: true })
  const outs: Outcome[] = []
  const hosts = HOSTS.filter((h) => !only || h === only)
  if (!hosts.length) throw new Error(`--only ${only}: not a host (kick, twitch, youtube)`)
  let env: Awaited<ReturnType<typeof launch>> | null = null
  try {
    env = await launch({ width: 1600, height: 900 })
    watchSent(env.ctx)
    for (const host of hosts) {
      if (Date.now() - t0 > RUN_LIMIT_MS) {
        outs.push({ host, status: 'skipped', why: 'out of time' })
        continue
      }
      const t = await target(host)
      if ('why' in t) {
        outs.push({ host, status: 'skipped', why: t.why })
        continue
      }
      let first: Looked
      try {
        first = await look(env, host, t.url)
      } catch (e) {
        first = { problems: [{ check: 'run', text: `the look failed to run (${plain(e, 100)})` }], skeleton: null, walled: false }
      }
      if (first.skeleton) writeFileSync(join(OUTDIR, `host-skeleton-${host}.json`), format(first.skeleton))
      if (!first.problems.length) {
        outs.push({ host, status: 'ok', flaked: [] })
        continue
      }
      const again = await lookFresh(host, t.url)
      const v = decide(first.problems, again && again.problems)
      const wall = v.counted.length ? walledOut(host, [first.walled, ...(again ? [again.walled] : [])], !!process.env.CI) : null
      if (wall) {
        outs.push(wall)
        continue
      }
      if (again?.skeleton && v.counted.length) writeFileSync(join(OUTDIR, `host-skeleton-${host}.json`), format(again.skeleton))
      outs.push(v.counted.length ? { host, status: 'fail', counted: v.counted, ran: again ? 2 : 1 } : { host, status: 'ok', flaked: v.flaked })
    }
  } finally {
    await env?.close().catch(() => {})
  }
  const red = outs.some((o) => o.status === 'fail')
  const line = sentence(outs)
  writeFileSync(join(OUTDIR, 'canary.json'), `${JSON.stringify({ at: new Date().toISOString(), red, line, hosts: outs }, null, 1)}\n`)
  if (red) console.log(line)
  else
    for (const o of outs) {
      const flake = o.status === 'ok' && o.flaked.length ? ` (first look: ${o.flaked.map((p) => p.text).join('; ')}; held on the second)` : ''
      console.log(o.status === 'skipped' ? `${o.host} not checked: ${o.why}` : `${o.host} ok${flake}`)
    }
  process.exit(red ? 1 : 0)
}

if (import.meta.main) {
  const guard = setTimeout(() => {
    console.error('canary: over its time limit, stopped')
    process.exit(2)
  }, RUN_LIMIT_MS + 4 * 60_000)
  guard.unref?.()
  main().catch((e) => {
    console.error(`canary: ${plain(e, 300)}`)
    process.exit(2)
  })
}
