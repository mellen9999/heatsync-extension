/**
 * Does a real row's right-click menu hold in a busy kick room? One headless browser, signed out, read-only,
 * nothing sent: right-click N real rows (not injected ones), one at a time, and for each say whether the
 * menu opened, stayed open 3s while the room kept moving, and took a click on "copy message". Counts only.
 *   E2E_EXT=<dist/chrome> E2E_OUT=<dir> PROBE_ROWS=20 bun scripts/e2e/probe-row-menu.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, liveChannels, OUT, sleep, waitPanel } from './lib'

const N = Number(process.env.PROBE_ROWS) || 20
// PROBE_MODE=mouse: a person's click (the pointer goes where the row is at that moment, no wait for it to hold still);
// default: playwright's click, which waits for the row to stop moving
const MOUSE = process.env.PROBE_MODE === 'mouse'
mkdirSync(OUT, { recursive: true })
const [channel] = await liveChannels('kick', 2)
if (!channel) {
  console.log('no live kick room')
  process.exit(2)
}
const EN = JSON.parse(await Bun.file(join(import.meta.dir, '../../src/_locales/en/messages.json')).text())
const COPY = String(EN.mc_input_copy_message.message)
const env = await launch({ width: 1600, height: 900 })
type Row = { i: number; clicked: string; opened: boolean; heldMs: number; rowsDuring: number; itemAttached: boolean; itemClick: string; closedAfter: boolean }
const out: Row[] = []
try {
  const p = await env.ctx.newPage()
  await p.addInitScript(() => {
    const w = window as any
    w.__added = 0
    const watch = setInterval(() => {
      const list = document.getElementById('hs-mc-messages')
      if (!list) return
      clearInterval(watch)
      new MutationObserver((ms) => {
        for (const m of ms) w.__added += m.addedNodes.length
      }).observe(list, { childList: true })
    }, 200)
  })
  await p.goto(`https://kick.com/${channel}`, { waitUntil: 'domcontentloaded' })
  if (!(await waitPanel(p, 40_000))) {
    console.log('the panel never mounted')
    process.exit(1)
  }
  await sleep(8000)
  const menu = p.locator('#hs-mc-msg-ctx')
  for (let i = 1; i <= N; i++) {
    const rows = p.locator('#hs-mc-messages .hs-mc-msg')
    const n = await rows.count()
    const r: Row = { i, clicked: 'ok', opened: false, heldMs: 0, rowsDuring: 0, itemAttached: false, itemClick: '-', closedAfter: false }
    if (n < 6) {
      r.clicked = `only ${n} rows`
      out.push(r)
      continue
    }
    // a real row a little above the newest one: it is on screen and not the line being drawn right now
    const row = rows.nth(n - 3 - (i % 6))
    const a0 = await p.evaluate(() => (window as any).__added)
    try {
      if (MOUSE) {
        const b = await row.boundingBox({ timeout: 2000 })
        if (!b) throw new Error('row gone before the pointer got there')
        await p.mouse.click(b.x + Math.min(60, b.width / 3), b.y + b.height / 2, { button: 'right' })
      } else await row.click({ button: 'right', timeout: 5000 })
    } catch (e) {
      r.clicked = String(e).split('\n')[0].slice(0, 80)
      out.push(r)
      await p.keyboard.press('Escape').catch(() => {})
      await sleep(1000)
      continue
    }
    r.opened = await menu.first().isVisible({ timeout: 1500 }).catch(() => false)
    if (r.opened) {
      const t0 = Date.now()
      let held = true
      while (Date.now() - t0 < 3000) {
        await sleep(250)
        if (!(await menu.first().isVisible().catch(() => false))) {
          held = false
          break
        }
      }
      r.heldMs = held ? 3000 : Date.now() - t0
      r.rowsDuring = (await p.evaluate(() => (window as any).__added)) - a0
      const item = menu.getByText(COPY, { exact: true }).first()
      r.itemAttached = (await item.count().catch(() => 0)) > 0
      if (r.itemAttached) {
        try {
          if (MOUSE) {
            const b = await item.boundingBox({ timeout: 2000 })
            if (!b) throw new Error('item gone before the pointer got there')
            await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
          } else await item.click({ timeout: 3000 })
          r.itemClick = 'ok'
        } catch (e) {
          r.itemClick = String(e).split('\n')[0].slice(0, 80)
        }
      } else r.itemClick = 'no copy item'
      await sleep(400)
      r.closedAfter = !(await menu.first().isVisible().catch(() => false))
    }
    out.push(r)
    await p.keyboard.press('Escape').catch(() => {})
    await sleep(1200)
  }
} finally {
  await env.close().catch(() => {})
}
writeFileSync(join(OUT, 'row-menu.json'), JSON.stringify(out, null, 1))
const okRow = (r: Row) => r.clicked === 'ok' && r.opened && r.heldMs >= 3000 && r.itemClick === 'ok'
for (const r of out) console.log(`${r.i}: click ${r.clicked}, opened ${r.opened}, held ${r.heldMs}ms with ${r.rowsDuring} rows drawn, item ${r.itemAttached ? 'there' : 'gone'} -> ${r.itemClick}, closed after ${r.closedAfter}`)
console.log(`real rows that held: ${out.filter(okRow).length}/${out.length}`)
process.exit(out.every(okRow) && out.length === N ? 0 : 1)
