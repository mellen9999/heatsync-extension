/**
 * Where does a busy kick room's chat panel spend its time? One headless browser, signed out, read-only,
 * on the room s23 uses first: a cpu profile of the page and a once-a-second sample of rows drawn,
 * rows per second, the page's long tasks and the extension's render_stall lines. Run it on two builds
 * on an idle box (E2E_EXT=<dist>) and compare: the same numbers on both say the box, a gap says the build.
 *
 *   E2E_EXT=<dist/chrome> E2E_OUT=<dir> PROFILE_SECONDS=240 bun scripts/e2e/profile-kick-room.ts
 *
 * PROFILE_CHANNEL=<slug> pins the room (so both builds see the same one). Writes <dir>/channel.txt, <dir>/page.cpuprofile (open in a devtools profiler), <dir>/sample.csv and <dir>/summary.txt.
 * Says counts only: never a name, never a line of chat.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, liveChannels, OUT, sleep, waitPanel } from './lib'

const SECONDS = Math.max(30, Number(process.env.PROFILE_SECONDS) || 240)
mkdirSync(OUT, { recursive: true })
// the same room for both builds: the first run picks, the next is handed it (PROFILE_CHANNEL)
const channel = process.env.PROFILE_CHANNEL || (await liveChannels('kick', 2))[0]
if (!channel) {
  console.log('no live kick room to look at')
  process.exit(2)
}
writeFileSync(join(OUT, 'channel.txt'), channel)
const env = await launch({ width: 1600, height: 900 })
const csv = ['t_s,rows,rows_per_s,long_tasks,long_ms,stalls,load1']
try {
  const p = await env.ctx.newPage()
  await p.addInitScript(() => {
    const w = window as any
    w.__lt = { n: 0, ms: 0, max: 0 }
    w.__added = 0
    // rows drawn = nodes added to the list (the list is trimmed, so its length alone hides the flow)
    const watch = setInterval(() => {
      const list = document.getElementById('hs-mc-messages')
      if (!list) return
      clearInterval(watch)
      new MutationObserver((ms) => {
        for (const m of ms) w.__added += m.addedNodes.length
      }).observe(list, { childList: true })
    }, 200)
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) {
          w.__lt.n++
          w.__lt.ms += e.duration
          w.__lt.max = Math.max(w.__lt.max, e.duration)
        }
      }).observe({ type: 'longtask', buffered: true })
    } catch {}
  })
  await p.goto(`https://kick.com/${channel}`, { waitUntil: 'domcontentloaded' })
  if (!(await waitPanel(p, 40_000))) {
    console.log('the panel never mounted')
    process.exit(1)
  }
  const cdp = await env.ctx.newCDPSession(p)
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.setSamplingInterval', { interval: 1000 })
  await cdp.send('Profiler.start')
  const rows = () => p.evaluate(() => document.querySelectorAll('#hs-mc-messages .hs-mc-msg').length).catch(() => 0)
  const stalls = () =>
    env
      .worker()
      .evaluate(() =>
        (self as any).chrome.storage.local.get('hs_errors').then((o: any) => (o.hs_errors || []).filter((m: any) => /render_stall/.test(JSON.stringify(m))).length),
      )
      .catch(() => -1)
  const t0 = Date.now()
  let prev = await p.evaluate(() => (window as any).__added).catch(() => 0)
  let peak = 0
  let lastStalls = 0
  for (let s = 1; s <= SECONDS; s++) {
    await sleep(1000)
    const n = await rows()
    const added = await p.evaluate(() => (window as any).__added).catch(() => prev)
    const lt = await p.evaluate(() => (window as any).__lt).catch(() => ({ n: 0, ms: 0, max: 0 }))
    if (s % 5 === 0) lastStalls = await stalls()
    const load = (await Bun.file('/proc/loadavg').text()).split(' ')[0]
    csv.push(`${s},${n},${added - prev},${lt.n},${Math.round(lt.ms)},${lastStalls},${load}`)
    peak = Math.max(peak, lt.max)
    prev = added
  }
  const { profile } = await cdp.send('Profiler.stop')
  writeFileSync(join(OUT, 'page.cpuprofile'), JSON.stringify(profile))
  writeFileSync(join(OUT, 'sample.csv'), `${csv.join('\n')}\n`)
  const last = csv[csv.length - 1].split(',')
  const flow = csv.slice(1).map((l) => Number(l.split(',')[2]))
  const loads = csv.slice(1).map((l) => Number(l.split(',')[6]))
  const sum = [
    `build ${env.extId ? 'loaded' : '?'} from ${process.env.E2E_EXT}`,
    `seconds ${SECONDS}; rows on screen at the end ${last[1]}`,
    `rows drawn per second: mean ${(flow.reduce((a, b) => a + b, 0) / flow.length).toFixed(2)}, seconds with 0 new rows ${flow.filter((x) => x === 0).length}`,
    `long tasks (all frames summed) ${last[3]}, ${last[4]} ms in all, longest ${Math.round(peak)} ms`,
    `render_stall lines ${last[5]}`,
    `box load1 during: min ${Math.min(...loads)}, max ${Math.max(...loads)}`,
  ].join('\n')
  writeFileSync(join(OUT, 'summary.txt'), `${sum}\n`)
  console.log(sum)
} finally {
  await env.close().catch(() => {})
}
