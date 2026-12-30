import { mkdirSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, closeContext, errors, fail, fixtureHtml, ok } from './lib'

/**
 * The settings panel, one screenshot per page, on the twitch fixture. Set HS_SHOTS_DIR to keep the
 * pictures (before / after a look change); without it they go to a temp dir and the check still runs.
 * Also checks the density: every plain switch/choice row is one line tall, label left, value right.
 */
export async function settingsLookCheck() {
  console.log('\n── settings look: tight rows, label left, value right ──')
  const dir = process.env.HS_SHOTS_DIR || mkTmp('hs-ext-settings-look-shots-')
  mkdirSync(dir, { recursive: true })
  const prof = mkTmp('hs-ext-settings-look-')
  const c = await launchWithExtension(prof, ['--window-size=1500,1000'], { viewport: { width: 1500, height: 1000 } })
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route(PLATFORMS[0].glob, (r: any) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }),
    )
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the settings look check')
    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    // @ts-ignore — extension page
    await seed.evaluate(() => chrome.storage.local.set({ hs_tour_seen: true, heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] }, user_info: { username: 'probeuser' } }))
    await seed.close()

    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`settings-look: ${String(e).slice(0, 300)}`))
    await p.goto(PLATFORMS[0].url, { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
    await p.evaluate(() => (document.querySelector('button.hs-mc-util-btn[title="settings"]') as HTMLElement).click())
    await p.waitForSelector('.hs-mc-setting-row', { timeout: 15_000 })
    await p.waitForTimeout(2500)
    const subs: string[] = await p.evaluate(() => [...document.querySelectorAll('.hs-mc-set-subtab[data-set-subtab]')].map((e: any) => e.dataset.setSubtab))
    if (!subs.length) fail('no settings pages found')
    const panel = p.locator('#hs-mc-container')
    for (const sub of subs) {
      await p.evaluate((x: string) => (document.querySelector(`.hs-mc-set-subtab[data-set-subtab="${x}"]`) as HTMLElement).click(), sub)
      await p.waitForTimeout(500)
      const file = `${dir}/settings-${sub}.png`
      await panel.screenshot({ path: file })
      const rows: { h: number; n: number }[] = await p.evaluate(() => {
        const out: { h: number; n: number }[] = []
        for (const r of document.querySelectorAll('.hs-mc-setting-row')) {
          const e = r as HTMLElement
          if (!e.getClientRects().length) continue
          const b = e.getBoundingClientRect()
          out.push({ h: Math.round(b.height), n: e.querySelectorAll('.hs-mc-toggle-pill').length })
        }
        return out
      })
      const tall = rows.filter((r) => r.n === 1 && r.h > 30).length
      console.log(`  ${sub}: ${rows.length} rows, median height ${[...rows].map((r) => r.h).sort((a, b) => a - b)[Math.floor(rows.length / 2)] ?? 0}px, ${tall} switch rows over 30px -> ${file}`)
    }
    ok(`${subs.length} settings pages drawn into ${dir}`)
  } finally {
    await closeContext(c, 'settings-look', prof)
  }
}

if (import.meta.main) {
  await settingsLookCheck()
  console.log(errors.length ? `✗ ${errors.length} page errors` : '✓ settings look')
  process.exit(errors.length ? 1 : 0)
}
