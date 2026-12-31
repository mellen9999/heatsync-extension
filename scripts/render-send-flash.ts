/**
 * A line you just sent keeps its emote picture from the first frame to the last, asserted in a real browser.
 *
 *   bun run test:sendflash
 *
 * Types a line with a room emote in it into the panel and sends it (the mock irc echoes it back the way twitch does).
 * Every node the pane adds or removes and every picture src it changes while the send settles is recorded; the row
 * that carries the line must have drawn its picture ONCE: no picture removed and put back, no src changed. The row
 * is the one a person watches (mobile site, 12-31: "when i send a message with an emote the emote flashes once").
 */
import { startChromiumRig } from './lib/latency-rig'

let failed = 0
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`)
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const rig = await startChromiumRig('twitch')
const d = rig.driver
try {
  const TAG = `flash${Date.now() % 100000}`
  await d.eval(() => {
    const w = window as any
    w.__log = []
    const pane = document.getElementById('hs-mc-messages')!
    const t0 = performance.now()
    const sum = (n: Node) => {
      const e = n as HTMLElement
      return {
        node: e.nodeType === 1 ? `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 40)}` : '#text',
        text: (n.textContent || '').slice(0, 60),
        imgs: e.nodeType === 1 ? [...e.querySelectorAll('img')].map((i) => i.getAttribute('src')).concat(e.tagName === 'IMG' ? [e.getAttribute('src')] : []) : [],
      }
    }
    new MutationObserver((recs) => {
      for (const r of recs) {
        const at = Math.round(performance.now() - t0)
        if (r.type === 'attributes') {
          const el = r.target as HTMLElement
          if (el.tagName === 'IMG' && r.attributeName === 'src')
            w.__log.push({ at, kind: 'src', row: (el.closest('.hs-mc-msg')?.textContent || '').slice(0, 80), from: r.oldValue, to: el.getAttribute('src') })
          continue
        }
        for (const n of r.removedNodes) w.__log.push({ at, kind: 'removed', ...sum(n) })
        for (const n of r.addedNodes) w.__log.push({ at, kind: 'added', ...sum(n) })
      }
    }).observe(pane, { childList: true, subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['src'] })
  })
  await d.eval(() => document.getElementById('hs-mc-input')?.focus())
  await d.type(`gg Zork5 ${TAG}`)
  await sleep(300)
  await d.press('Enter')
  await sleep(3000)
  const log: any[] = await d.eval(() => (window as any).__log)
  const mine = log.filter((e) => (e.text || e.row || '').includes(TAG))
  for (const e of mine) console.log(JSON.stringify(e))
  const rowsAdded = mine.filter((e) => e.kind === 'added' && /hs-mc-msg/.test(e.node) && e.imgs.length)
  const rowsRemoved = mine.filter((e) => e.kind === 'removed' && /hs-mc-msg/.test(e.node))
  const srcChanges = mine.filter((e) => e.kind === 'src')
  check('the sent line drew a row', rowsAdded.length >= 1, JSON.stringify(mine))
  check('the row carries the room emote picture', rowsAdded.some((e) => e.imgs.some((s: string) => /9005/.test(String(s)))), JSON.stringify(rowsAdded))
  check('the row was drawn once (never removed and drawn again)', rowsAdded.length === 1 && rowsRemoved.length === 0, `added ${rowsAdded.length} removed ${rowsRemoved.length}`)
  check('no picture src changed', srcChanges.length === 0, JSON.stringify(srcChanges))
} finally {
  await rig.close()
}
if (failed) {
  console.log(`\n${failed} failed`)
  process.exit(1)
}
console.log('\nall passed')
