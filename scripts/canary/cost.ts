/**
 * What does drawing chat cost this page's style engine? One kick page, our panel up, the list held at 500 rows
 * and 25 clones of its own rows a second added for 5 seconds: the same load every run, so the count does not
 * move with the machine or the room. Counts the elements the engine re-styled (UpdateLayoutTree elementCount).
 *
 * kick, 12-30: its stylesheets held `:has()` rules the engine cannot look up (subject `*`, attributes only, a
 * wrap), and with them 457,000 elements were re-styled in those 5 seconds, typing 900ms behind; without them
 * 5,000. src/content/kick-css-fix.js cuts such rules while our chat is on the page. A new kick rule of that
 * kind that the fixer misses shows here as a count far over the line, before a person types into it.
 */
import { sleep } from '../e2e/lib'

/** over this many elements in the 5s is a costly rule at large (healthy: ~5k, broken: ~450k) */
export const ELEMENT_LIMIT = 60_000
const WINDOW_MS = 5000

export type Cost = { elements: number; recalcs: number; rows: number }

/** null when there is nothing to measure (no panel list, or no rows to copy) */
export async function measureCost(page: any): Promise<Cost | null> {
  const rows = await page.evaluate(() => {
    const list = document.getElementById('hs-mc-messages')
    if (!list) return 0
    const w = window as any
    // clones of its own rows, with the animated strips out: the load is the list, not the sprites
    const tpl = [...list.querySelectorAll(':scope > .hs-mc-msg')]
      .filter((r) => r.querySelector('.hs-mc-text'))
      .slice(-40)
      .map((r) => {
        const c = r.cloneNode(true) as HTMLElement
        for (const s of c.querySelectorAll('.hs-sprite')) s.remove()
        for (const s of c.querySelectorAll('.hs-sprite-on')) s.classList.remove('hs-sprite-on')
        return c
      })
    if (!tpl.length) return 0
    let n = 0
    const add = () => list.appendChild(tpl[n++ % tpl.length].cloneNode(true))
    while (list.querySelectorAll(':scope > .hs-mc-msg').length < 500) add()
    w.__costFeed = setInterval(() => {
      add()
      const all = list.querySelectorAll(':scope > .hs-mc-msg')
      if (all.length > 500) all[0].remove()
    }, 40)
    return tpl.length
  })
  if (!rows) return null
  let counted: { elements: number; recalcs: number }
  try {
    counted = await traceElements(page, () => sleep(WINDOW_MS), 1500)
  } finally {
    await page.evaluate(() => clearInterval((window as any).__costFeed)).catch(() => {})
  }
  return { ...counted, rows }
}

/** runs `during` under a trace and counts the elements the engine re-styled meanwhile (UpdateLayoutTree elementCount) */
export async function traceElements(page: any, during: () => Promise<unknown>, settleMs = 300) {
  const cdp = await page.context().newCDPSession(page)
  const events: any[] = []
  cdp.on('Tracing.dataCollected', (m: any) => events.push(...m.value))
  try {
    await sleep(settleMs)
    await cdp.send('Tracing.start', {
      transferMode: 'ReportEvents',
      traceConfig: { recordMode: 'recordAsMuchAsPossible', includedCategories: ['devtools.timeline', 'toplevel'] },
    })
    await during()
    const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r))
    await cdp.send('Tracing.end')
    await done
  } finally {
    await cdp.detach().catch(() => {})
  }
  const main = new Set(
    events.filter((e) => e.ph === 'M' && e.name === 'thread_name' && e.args?.name === 'CrRendererMain').map((e) => `${e.pid}:${e.tid}`),
  )
  const recalcs = events.filter((e) => e.ph === 'X' && e.name === 'UpdateLayoutTree' && main.has(`${e.pid}:${e.tid}`))
  return { elements: recalcs.reduce((s, e) => s + (e.args?.elementCount ?? 0), 0), recalcs: recalcs.length }
}

/**
 * The window losing focus, or the pointer leaving the page, with the pointer NOT on our panel: the panel's hover gate
 * (main-overlay.js hoverOff) must not touch the class that every hover rule hangs on, because that restyles every element
 * under the panel (8,400 on a 500-row kick chat, about 100ms). Twelve blur + pointer-move rounds with the pointer parked
 * outside the panel; healthy is 0-100 elements.
 */
export const TOGGLE_LIMIT = 2000
export async function measureHoverToggle(page: any): Promise<{ elements: number; recalcs: number } | null> {
  const spot = await page.evaluate(() => {
    const box = document.getElementById('hs-mc-container')?.getBoundingClientRect()
    if (!box || !box.width) return null
    // a corner of the window that the panel does not cover
    for (const [x, y] of [[4, 4], [innerWidth - 4, 4], [4, innerHeight - 4], [innerWidth - 4, innerHeight - 4]])
      if (x < box.left || x > box.right || y < box.top || y > box.bottom) return { x, y }
    return null
  })
  if (!spot) return null
  await page.mouse.move(spot.x, spot.y)
  return traceElements(page, async () => {
    for (let i = 0; i < 12; i++) {
      await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'))
        document.documentElement.dispatchEvent(new Event('mouseleave'))
        document.dispatchEvent(new PointerEvent('pointermove'))
      })
      await sleep(120)
    }
  })
}

/** the one sentence for a run that went over the line */
export const toggleSentence = (c: { elements: number }) =>
  `the panel's hover gate re-styled ${c.elements} elements with the pointer off the panel (over ${TOGGLE_LIMIT}): hoverOff in main-overlay.js sets its class when nothing is hovered`

/** the one sentence for a run that went over the line */
export const costSentence = (c: Cost) =>
  `drawing chat re-styles ${c.elements} elements in 5s (over ${ELEMENT_LIMIT}): a kick stylesheet rule the css fixer leaves is asked of every row drawn`
