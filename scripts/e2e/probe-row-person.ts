/**
 * What a person feels right-clicking a chat row in a busy room. One headless browser, signed out, read-only, nothing
 * sent. A fixed point inside the list (near the top, the middle, two rows above the bottom), a right-click THERE with
 * no element handle and no wait, then: did a menu open, whose row does the menu name, is that the row that was under
 * the point when the click landed (a capture listener reads it in the click's own tick), and does a click on the item,
 * at its own coordinates 400ms later, take. Counts only: never a name.
 *   PROBE_CHANNEL=<room> PROBE_PLATFORM=kick|twitch E2E_EXT=<dist/chrome> E2E_OUT=<dir> PROBE_CLICKS=30 bun scripts/e2e/probe-row-person.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, liveChannels, OUT, sleep, waitPanel } from './lib'

const N = Number(process.env.PROBE_CLICKS) || 30
const PLATFORM = (process.env.PROBE_PLATFORM || 'kick') as 'kick' | 'twitch'
mkdirSync(OUT, { recursive: true })
const channel = process.env.PROBE_CHANNEL || (await liveChannels(PLATFORM, 2))[0]
if (!channel) {
  console.log('no live room')
  process.exit(2)
}
writeFileSync(join(OUT, 'channel.txt'), channel)
const EN = JSON.parse(await Bun.file(join(import.meta.dir, '../../src/_locales/en/messages.json')).text())
const COPY = String(EN.mc_input_copy_message.message)
const env = await launch({ width: 1600, height: 900 })
type Row = { rowCls: string; hitCls: string; i: number; at: string; hit: string; opened: boolean; named: string; head: string; itemOnPointer: boolean; covered: string; menuMoved: boolean; took: boolean }
const out: Row[] = []
try {
  const p = await env.ctx.newPage()
  await p.addInitScript(() => {
    const w = window as any
    w.__ctx = null
    document.addEventListener(
      'contextmenu',
      (e) => {
        const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null
        const row = el?.closest?.('[data-msg-id]') as HTMLElement | null
        // the name the row SHOWS, cleaned the way the menu cleans it for its header
        const nameEl = row?.querySelector('.hs-mc-user:not(.hs-mc-reply-user)') as HTMLElement | null
        const shown = nameEl ? (nameEl.dataset.username || nameEl.textContent || '').replace(/^@/, '').trim().toLowerCase() : ''
        const cls = (x: Element | null | undefined) => (x ? `${x.tagName.toLowerCase()}.${String(x.className || '').split(/\s+/).filter(Boolean).slice(0, 3).join('.')}`.slice(0, 70) : '-')
        w.__ctx = { id: row?.dataset.msgId || '', user: shown, inList: !!el?.closest?.('#hs-mc-messages'), rowCls: cls(row), hitCls: cls(el), prevented: false }
      },
      true,
    )
  })
  await p.goto(PLATFORM === 'kick' ? `https://kick.com/${channel}` : `https://www.twitch.tv/${channel}`, { waitUntil: 'domcontentloaded' })
  if (!(await waitPanel(p, 40_000))) {
    console.log('the panel never mounted')
    process.exit(1)
  }
  await sleep(8000)
  const spots = ['top', 'middle', 'bottom']
  for (let i = 1; i <= N; i++) {
    const at = spots[i % 3]
    const r: Row = { rowCls: '-', hitCls: '-', i, at, hit: '-', opened: false, named: '-', head: '-', itemOnPointer: false, covered: '-', menuMoved: false, took: false }
    // a fixed point, computed now from the list's own box (no handle to a row kept)
    const pt = await p.evaluate((where: string) => {
      const l = document.getElementById('hs-mc-messages')
      if (!l) return null
      const b = l.getBoundingClientRect()
      const rows = l.querySelectorAll('[data-msg-id]')
      const last = rows[rows.length - 1] as HTMLElement | undefined
      const rowH = last ? last.getBoundingClientRect().height || 24 : 24
      const y = where === 'top' ? b.top + 30 : where === 'middle' ? b.top + b.height / 2 : b.bottom - 2.5 * rowH
      return { x: b.left + 70, y }
    }, at)
    if (!pt) {
      r.hit = 'no list'
      out.push(r)
      continue
    }
    await p.evaluate(() => {
      ;(window as any).__ctx = null
    })
    await p.mouse.click(pt.x, pt.y, { button: 'right' })
    const ctx = await p.evaluate(() => (window as any).__ctx)
    r.hit = !ctx ? 'no event' : !ctx.inList ? 'not the list' : ctx.id ? 'a row' : 'gap'
    const menu = p.locator('#hs-mc-msg-ctx')
    r.rowCls = ctx?.rowCls || '-'
    r.hitCls = ctx?.hitCls || '-'
    r.opened = await menu.first().isVisible({ timeout: 1000 }).catch(() => false)
    if (r.opened) {
      const head = (await menu.locator('.hs-mc-em-header').first().textContent({ timeout: 500 }).catch(() => '')) || ''
      const h = head.trim()
      r.named = !ctx?.user ? 'unknown' : h === ctx.user ? 'the row under the point' : 'another row'
      // how the menu's header relates to the row's own user attribute (shape only, never the words)
      r.head = !ctx?.user ? 'no row user' : h === ctx.user ? 'same' : h.toLowerCase() === ctx.user.toLowerCase() ? 'case only' : h.includes(ctx.user) || ctx.user.includes(h) ? 'one holds the other' : h === '' ? 'empty' : 'differs'
      const m0 = await menu.first().boundingBox().catch(() => null)
      await sleep(400)
      const m1 = await menu.first().boundingBox().catch(() => null)
      r.menuMoved = !!m0 && !!m1 && (Math.abs(m0.x - m1.x) > 1 || Math.abs(m0.y - m1.y) > 1 || Math.abs(m0.height - m1.height) > 1)
      const itemBox = await menu.getByText(COPY, { exact: true }).first().boundingBox({ timeout: 800 }).catch(() => null)
      if (itemBox) {
        const ix = itemBox.x + itemBox.width / 2
        const iy = itemBox.y + itemBox.height / 2
        r.itemOnPointer = await p.evaluate(([x, y]: number[]) => !!document.elementFromPoint(x, y)?.closest('#hs-mc-msg-ctx .hs-mc-em-item'), [ix, iy])
        r.covered = await p.evaluate(([x, y]: number[]) => {
          const e = document.elementFromPoint(x, y) as HTMLElement | null
          return e ? `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}.${String(e.className || '').split(' ').slice(0, 2).join('.')}`.slice(0, 60) : 'nothing'
        }, [ix, iy])
        await p.mouse.click(ix, iy)
        await sleep(400)
        r.took = !(await menu.first().isVisible().catch(() => false))
      }
    }
    out.push(r)
    await p.keyboard.press('Escape').catch(() => {})
    await sleep(1000)
  }
} finally {
  await env.close().catch(() => {})
}
writeFileSync(join(OUT, 'row-person.json'), JSON.stringify(out, null, 1))
const tally = (f: (r: Row) => boolean) => out.filter(f).length
console.log(`${PLATFORM} ${process.env.E2E_EXT}`)
for (const at of ['top', 'middle', 'bottom']) {
  const o = out.filter((r) => r.at === at)
  console.log(`${at.padEnd(6)} clicks ${o.length}, on a row ${o.filter((r) => r.hit === 'a row').length}, menu opened ${o.filter((r) => r.opened).length}, named the row under the point ${o.filter((r) => r.named === 'the row under the point').length}, named another ${o.filter((r) => r.named === 'another row').length}, item under the pointer ${o.filter((r) => r.itemOnPointer).length}, item click took ${o.filter((r) => r.took).length}`)
}
const shape = (k: 'head' | 'covered' | 'menuMoved') => { const m = new Map<string, number>(); for (const r of out) { if (r.opened) m.set(String(r[k]), (m.get(String(r[k])) || 0) + 1) } return [...m].map(([a, b]) => `${a}=${b}`).join(', ') }
const noMenu = new Map<string, number>()
for (const r of out) if (!r.opened) noMenu.set(`${r.at}: row ${r.rowCls} / hit ${r.hitCls}`, (noMenu.get(`${r.at}: row ${r.rowCls} / hit ${r.hitCls}`) || 0) + 1)
for (const [k, v] of noMenu) console.log(`no menu x${v} -> ${k}`)
console.log(`header vs the row's user: ${shape('head')}`)
console.log(`element at the item's centre: ${shape('covered')}`)
console.log(`menu moved in 400ms: ${shape('menuMoved')}`)
console.log(`all    clicks ${out.length}, on a row ${tally((r) => r.hit === 'a row')}, menu opened ${tally((r) => r.opened)}, named the row under the point ${tally((r) => r.named === 'the row under the point')}, named another ${tally((r) => r.named === 'another row')}, item click took ${tally((r) => r.took)}`)
