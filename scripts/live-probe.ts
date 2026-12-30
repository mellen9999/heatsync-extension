/**
 * A read-only look at one live channel on all three platforms in one tab, in a real browser with the BUILT
 * extension, nothing sent and no account:
 *
 *   bun run build.js chrome --minify --no-test
 *   bun scripts/live-probe.ts --twitch somechannel --kick somechannel --video YTVIDEOID [--seconds 90]
 *
 * Reports per platform how many lines arrived (and per minute), how many were put in above another row (a live
 * line must only ever append), the frame gaps of the page (rAF), and the key-to-frame time of typing in the box
 * while the chat runs (nothing is sent: no Enter, the box is cleared).
 */
import { rmSync } from 'node:fs'
import { assertBuilt, launchWithExtension } from './lib/chromium'
import { mkTmp } from './lib/tmp'

const arg = (name: string, dflt = '') => {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 ? process.argv[i + 1] : dflt
}
const TW = arg('twitch')
const KK = arg('kick')
const VID = arg('video')
const SECONDS = Number(arg('seconds', '90'))
if (!TW) throw new Error('--twitch <channel> is required')

assertBuilt()
const profile = mkTmp('hs-ext-live-probe-')
const c = await launchWithExtension(profile, ['--window-size=1600,900'])
try {
  let sw = c.serviceWorkers()[0]
  if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
  const extId = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const seed = await c.newPage()
  await seed.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'load' })
  await seed.evaluate(
    async (o: any) => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        heatsync_multichat: {
          channels: [
            {
              id: o.tw,
              twitch: o.tw,
              ...(o.kk ? { kick: o.kk } : {}),
              ...(o.vid ? { youtube: `https://www.youtube.com/watch?v=${o.vid}` } : {}),
            },
          ],
        },
      })
    },
    { tw: TW, kk: KK, vid: VID },
  )
  await seed.close()
  const page = await c.newPage()
  await page.goto(`https://www.twitch.tv/${TW}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#hs-mc-messages', { timeout: 40_000 })
  await page.bringToFront()
  await page.waitForTimeout(8000) // the room fills, history lands
  await page.evaluate(() => {
    const el = document.getElementById('hs-mc-messages')!
    const w = window as any
    const plat = (n: Element) => n.querySelector?.('.hs-mc-user')?.getAttribute('data-platform') || 'other'
    w.__p = { counts: {} as Record<string, number>, mid: 0, added: 0, gaps: [] as number[], keys: [] as number[] }
    new MutationObserver((recs) => {
      for (const r of recs) {
        const nx = r.nextSibling as HTMLElement | null
        for (const n of r.addedNodes) {
          if (!(n as HTMLElement).classList?.contains('hs-mc-msg')) continue
          const p = plat(n as Element)
          w.__p.counts[p] = (w.__p.counts[p] || 0) + 1
          w.__p.added++
          if (nx?.classList?.contains('hs-mc-msg')) w.__p.mid++
        }
      }
    }).observe(el, { childList: true })
    let last = performance.now()
    const tick = (t: number) => {
      w.__p.gaps.push(t - last)
      last = t
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  // typing: real keys into the box for the second half of the run, never sent
  const half = (SECONDS * 1000) / 2
  await page.waitForTimeout(half)
  const box = page.locator('#hs-mc-input')
  const typed = await box.count()
  if (typed) {
    await box.click()
    await page.evaluate(() => {
      const w = window as any
      document.getElementById('hs-mc-input')!.addEventListener('keydown', () => {
        const t0 = performance.now()
        requestAnimationFrame(() => requestAnimationFrame(() => w.__p.keys.push(performance.now() - t0)))
      })
    })
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('a')
      await page.waitForTimeout(90)
    }
    await page.keyboard.press('Control+A')
    await page.keyboard.press('Backspace')
  }
  await page.waitForTimeout(half - 6000 > 0 ? half - 6000 : 0)
  const p = await page.evaluate(() => (window as any).__p)
  const q = (v: number[], f: number) => (v.length ? [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * f))] : 0)
  const gaps: number[] = p.gaps
  const secs = SECONDS
  console.log(
    JSON.stringify(
      {
        seconds: secs,
        linesPerPlatform: p.counts,
        perMinute: Object.fromEntries(Object.entries(p.counts as Record<string, number>).map(([k, v]) => [k, Math.round((v * 60) / secs)])),
        addedTotal: p.added,
        aboveBottom: p.mid,
        aboveBottomPct: p.added ? +((p.mid * 100) / p.added).toFixed(2) : 0,
        frames: gaps.length,
        frameGapMs: { p50: +q(gaps, 0.5).toFixed(1), p95: +q(gaps, 0.95).toFixed(1), max: +Math.max(...gaps).toFixed(1) },
        gapsOver50ms: gaps.filter((g) => g > 50).length,
        typingMs: typed ? { n: p.keys.length, p50: +q(p.keys, 0.5).toFixed(1), p95: +q(p.keys, 0.95).toFixed(1) } : 'no box',
      },
      null,
      1,
    ),
  )
} finally {
  await c.close()
  rmSync(profile, { recursive: true, force: true })
}
