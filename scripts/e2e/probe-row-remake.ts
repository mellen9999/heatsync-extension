/**
 * Who replaces the rows? A MutationObserver on the chat list for PROBE_SECONDS, counting per message id how many times
 * its row element was removed and a new element with the same id added (a re-made row), plus plain adds (a new id) and
 * trims (an id removed and never seen again). One headless browser, signed out, read-only. Counts only.
 *   PROBE_CHANNEL=<room> PROBE_PLATFORM=kick|twitch E2E_EXT=<dist/chrome> E2E_OUT=<dir> PROBE_SECONDS=30 bun scripts/e2e/probe-row-remake.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, liveChannels, OUT, sleep, waitPanel } from './lib'

const SECONDS = Number(process.env.PROBE_SECONDS) || 30
const PLATFORM = (process.env.PROBE_PLATFORM || 'kick') as 'kick' | 'twitch'
mkdirSync(OUT, { recursive: true })
const channel = process.env.PROBE_CHANNEL || (await liveChannels(PLATFORM, 2))[0]
if (!channel) {
  console.log('no live room')
  process.exit(2)
}
writeFileSync(join(OUT, 'channel.txt'), channel)
const env = await launch({ width: 1600, height: 900 })
let res: any = null
try {
  const p = await env.ctx.newPage()
  await p.addInitScript(() => {
    const w = window as any
    w.__rm = { on: false, seen: new Map<string, number>(), removed: new Map<string, number>(), remade: new Map<string, number>(), adds: 0, noId: 0, batches: 0, batchSizes: [] as number[], bigBatches: 0 }
    const watch = setInterval(() => {
      const list = document.getElementById('hs-mc-messages')
      if (!list) return
      clearInterval(watch)
      new MutationObserver((ms) => {
        const s = w.__rm
        if (!s.on) return
        s.batches++
        let n = 0
        for (const m of ms) {
          for (const x of m.removedNodes) {
            const id = (x as HTMLElement).dataset?.msgId
            if (id) s.removed.set(id, (s.removed.get(id) || 0) + 1)
          }
          for (const x of m.addedNodes) {
            n++
            const id = (x as HTMLElement).dataset?.msgId
            if (!id) {
              s.noId++
              continue
            }
            s.adds++
            if (s.removed.has(id) || s.seen.has(id)) s.remade.set(id, (s.remade.get(id) || 0) + 1)
            s.seen.set(id, (s.seen.get(id) || 0) + 1)
          }
        }
        if (n > 20) s.bigBatches++
      }).observe(list, { childList: true })
    }, 100)
  })
  await p.goto(PLATFORM === 'kick' ? `https://kick.com/${channel}` : `https://www.twitch.tv/${channel}`, { waitUntil: 'domcontentloaded' })
  if (!(await waitPanel(p, 40_000))) {
    console.log('the panel never mounted')
    process.exit(1)
  }
  await sleep(8000)
  await p.evaluate(() => {
    ;(window as any).__rm.on = true
  })
  await sleep(SECONDS * 1000)
  res = await p.evaluate(() => {
    const s = (window as any).__rm
    const remadeIds = [...s.remade.values()]
    const removedOnce = [...s.removed.keys()].filter((id: string) => !s.remade.has(id)).length
    return {
      newRows: s.seen.size - s.remade.size,
      addNodes: s.adds,
      noIdAdds: s.noId,
      remadeRows: s.remade.size,
      remadeTimesTotal: remadeIds.reduce((a: number, b: number) => a + b, 0),
      remadeMaxPerRow: remadeIds.length ? Math.max(...remadeIds) : 0,
      trims: removedOnce,
      batches: s.batches,
      bigBatches: s.bigBatches,
    }
  })
} finally {
  await env.close().catch(() => {})
}
writeFileSync(join(OUT, 'remake.json'), JSON.stringify(res, null, 1))
console.log(`${PLATFORM} ${process.env.E2E_EXT} ${SECONDS}s`)
console.log(JSON.stringify(res))
