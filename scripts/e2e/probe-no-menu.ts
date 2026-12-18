/**
 * Why does a right-click on a chat row sometimes open no menu? One headless browser, signed out, read-only, nothing sent.
 * Right-click the same fixed point (two rows above the list's bottom) PROBE_CLICKS times; for each click, from inside the
 * page: the contextmenu event's target and its row's class list, whether a text selection was on (the native menu is kept),
 * whether the list scrolled between pointerdown and contextmenu, whether the page's handlers prevented the default by the
 * end of the event, whether a menu element entered the DOM, how long it lived and the last user-ish event before it left.
 * Counts and class names only: never a name, never a line of chat.
 *   PROBE_CHANNEL=<room> PROBE_PLATFORM=kick|twitch E2E_EXT=<dist/chrome> E2E_OUT=<dir> PROBE_CLICKS=60 bun scripts/e2e/probe-no-menu.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, liveChannels, OUT, sleep, waitPanel } from './lib'

const N = Number(process.env.PROBE_CLICKS) || 60
const PLATFORM = (process.env.PROBE_PLATFORM || 'kick') as 'kick' | 'twitch'
mkdirSync(OUT, { recursive: true })
const channel = process.env.PROBE_CHANNEL || (await liveChannels(PLATFORM, 2))[0]
if (!channel) {
  console.log('no live room')
  process.exit(2)
}
writeFileSync(join(OUT, 'channel.txt'), channel)
const env = await launch({ width: 1600, height: 900 })
type Rec = Record<string, any>
const recs: Rec[] = []
let rows = 0
try {
  const p = await env.ctx.newPage()
  await p.addInitScript(() => {
    const w = window as any
    const cls = (x: Element | null | undefined, n = 5) => (x ? `${x.tagName.toLowerCase()}.${String(x.className || '').split(/\s+/).filter(Boolean).slice(0, n).join('.')}`.slice(0, 90) : '-')
    w.__nm = { log: [] as any[], cur: null as any, last: { type: '', t: 0 }, scrolls: 0, scrollsAtDown: 0, rows: 0 }
    const s = w.__nm
    for (const t of ['scroll', 'wheel', 'mousedown', 'mouseup', 'click', 'keydown', 'blur', 'resize', 'focusout'])
      window.addEventListener(t, () => { s.last = { type: t, t: performance.now() }; if (t === 'scroll') s.scrolls++ }, true)
    window.addEventListener('pointerdown', () => { s.scrollsAtDown = s.scrolls }, true)
    // first thing in the capture phase: what is about to be right-clicked
    document.addEventListener('contextmenu', (e) => {
      const el = e.target as Element
      const row = el.closest?.('.hs-mc-msg, .hs-mc-stream-event, [data-msg-id], .hs-mc-notice, .hs-mc-usernotice') as HTMLElement | null
      const sel = String(window.getSelection?.() || '').length > 0
      const anims = row && (row as any).getAnimations ? (row as any).getAnimations().length : 0
      s.cur = {
        target: cls(el, 4), row: cls(row, 7), rowKind: row?.matches?.('.hs-mc-stream-event') ? 'event line' : row?.matches?.('.hs-mc-msg') ? 'chat row' : row ? 'other row' : 'no row',
        selection: sel, animating: anims > 0, scrolledSincePointerDown: s.scrolls - s.scrollsAtDown, prevented: null as any, menuAdded: false, lifeMs: null as any, removedBy: '',
        hasUser: !!el.closest?.('.hs-mc-user'), onLink: !!el.closest?.('a, img, video, iframe'), onEmote: !!el.closest?.('[data-emote-hash], .hs-mc-emote, .hs-mc-emote-stack, .hs-mc-emoji'),
        t0: performance.now(),
      }
      s.log.push(s.cur)
    }, true)
    // the end of the event: did any handler prevent the default?
    window.addEventListener('contextmenu', (e) => { if (s.cur) s.cur.prevented = e.defaultPrevented }, false)
    // the menu entering and leaving the dom (the document has no root yet when an init script runs: wait for it)
    const watchMenu = () => new MutationObserver((ms) => {
      for (const m of ms) {
        for (const n of m.addedNodes) if ((n as HTMLElement).id === 'hs-mc-msg-ctx' && s.cur) { s.cur.menuAdded = true; s.cur.addedAt = performance.now() }
        for (const n of m.removedNodes)
          if ((n as HTMLElement).id === 'hs-mc-msg-ctx' && s.cur?.addedAt && s.cur.lifeMs == null) {
            const now = performance.now()
            s.cur.lifeMs = Math.round(now - s.cur.addedAt)
            s.cur.removedBy = now - s.last.t < 60 ? s.last.type : 'no event in the 60ms before (code)'
          }
      }
    }).observe(document.documentElement, { childList: true, subtree: true })
    if (document.documentElement) watchMenu()
    else document.addEventListener('DOMContentLoaded', watchMenu, { once: true })
    const watch = setInterval(() => {
      const list = document.getElementById('hs-mc-messages')
      if (!list) return
      clearInterval(watch)
      new MutationObserver((ms) => { for (const m of ms) s.rows += m.addedNodes.length }).observe(list, { childList: true })
    }, 100)
  })
  await p.goto(PLATFORM === 'kick' ? `https://kick.com/${channel}` : `https://www.twitch.tv/${channel}`, { waitUntil: 'domcontentloaded' })
  if (!(await waitPanel(p, 40_000))) {
    console.log('the panel never mounted')
    process.exit(1)
  }
  await sleep(8000)
  const t0 = Date.now()
  for (let i = 1; i <= N; i++) {
    const pt = await p.evaluate(() => {
      const l = document.getElementById('hs-mc-messages')
      if (!l) return null
      const b = l.getBoundingClientRect()
      const rs = l.querySelectorAll('[data-msg-id]')
      const last = rs[rs.length - 1] as HTMLElement | undefined
      const rowH = last ? last.getBoundingClientRect().height || 24 : 24
      return { x: b.left + 70, y: b.bottom - 2.5 * rowH }
    })
    if (!pt) continue
    await p.mouse.click(pt.x, pt.y, { button: 'right' })
    await sleep(1600) // a menu that opens and goes inside 1.5s is seen leaving
    await p.keyboard.press('Escape').catch(() => {})
    await sleep(500)
  }
  rows = await p.evaluate(() => (window as any).__nm.rows)
  const log: Rec[] = await p.evaluate(() => (window as any).__nm.log)
  recs.push(...log)
  console.log(`${PLATFORM} ${process.env.E2E_EXT}: ${N} clicks in ${Math.round((Date.now() - t0) / 1000)}s, ${(rows / ((Date.now() - t0) / 1000)).toFixed(1)} rows/s drawn`)
} finally {
  await env.close().catch(() => {})
}
writeFileSync(join(OUT, 'no-menu.json'), JSON.stringify(recs, null, 1))
const group = (f: (r: Rec) => string) => {
  const m = new Map<string, number>()
  for (const r of recs) m.set(f(r), (m.get(f(r)) || 0) + 1)
  return [...m].sort((a, b) => b[1] - a[1]).map(([k, v]) => `  ${v}x ${k}`).join('\n')
}
const state = (r: Rec) => (r.menuAdded ? (r.lifeMs == null ? 'menu opened and stayed' : `menu opened, left after ${r.lifeMs < 200 ? '<200ms' : r.lifeMs < 1000 ? '<1s' : '>=1s'} (${r.removedBy})`) : r.prevented ? 'default prevented, but NO menu element' : 'handlers did not prevent the default (native menu / early return)')
console.log(`events seen ${recs.length}\nby outcome:\n${group(state)}`)
console.log(`no menu, by row kind / selection / animating / link / emote / user:\n${recs.filter((r) => !r.menuAdded).map((r) => r).length ? group((r) => (r.menuAdded ? '' : `${r.rowKind}, selection ${r.selection}, animating ${r.animating}, onLink ${r.onLink}, onEmote ${r.onEmote}, hasUser ${r.hasUser}, scrolled ${r.scrolledSincePointerDown > 0}, target ${r.target}`)).split('\n').filter((l) => !l.endsWith(' ')).join('\n') : '  none'}`)
