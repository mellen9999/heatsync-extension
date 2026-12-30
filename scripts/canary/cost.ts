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

/**
 * Is kick's css fixer engaged on this page? What it leaves a person who reads a red canary: the path, whether our chat holds
 * kick's place (body.hs-kick-native-hidden), how many of kick's own sheets are swapped for its copies (their <link> switched
 * off), and how many of the cut-out style tags are off (they are off only while our chat holds the place on a channel page).
 */
export type FixerState = { path: string; ours: boolean; kickLinks: number; kickLinksOff: number; kickSheetsLive: number; copies: number; copiesOff: number }
export async function fixerState(page: any): Promise<FixerState> {
  return page.evaluate(() => {
    const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')].filter((l) => /^https:\/\/assets\.kick\.com\//.test(l.href))
    // the fixer puts its copies as <style> tags right before the <link> each one replaces
    const copies: HTMLStyleElement[] = []
    for (const l of links) for (let e = l.previousElementSibling; e instanceof HTMLStyleElement; e = e.previousElementSibling) copies.push(e)
    return {
      path: location.pathname,
      ours: document.body.classList.contains('hs-kick-native-hidden'),
      kickLinks: links.length,
      kickLinksOff: links.filter((l) => l.disabled).length,
      // swapped links whose own sheet is still in force: it loaded before the worker answered, and `link.disabled` alone leaves it on
      kickSheetsLive: links.filter((l) => l.disabled && l.sheet && !l.sheet.disabled).length,
      copies: copies.length,
      copiesOff: copies.filter((c) => c.disabled).length,
    }
  })
}

/** engaged: kick's sheets are swapped for the fixer's copies (the originals fully off) and the cut-out rules are off, as they are while our chat holds kick's place */
export const fixerEngaged = (f: FixerState) => f.ours && f.kickLinksOff > 0 && f.copiesOff > 0 && f.kickSheetsLive === 0

/**
 * The fixer works from kick's sheet text, asked of the extension's worker once per sheet after the page starts, so a measurement
 * taken before it is done reads the page as kick wrote it. Waits for it, up to `ms`; gives the last look either way.
 */
export async function waitFixer(page: any, ms = 25_000): Promise<{ state: FixerState; waitedMs: number }> {
  const t0 = Date.now()
  let state = await fixerState(page)
  while (!fixerEngaged(state) && Date.now() - t0 < ms) {
    await sleep(500)
    state = await fixerState(page)
  }
  return { state, waitedMs: Date.now() - t0 }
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
 * outside the panel; healthy is 0-100 elements over a control window of the same length.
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
  // a live room draws rows meanwhile, and rows re-style things too (about 600-2,000 elements in this window on a busy room):
  // the same window with no events is the control, and only what the rounds add over it is the gate's
  const ROUNDS = 12
  const control = await traceElements(page, () => sleep(ROUNDS * 120))
  const rounds = await traceElements(page, async () => {
    for (let i = 0; i < ROUNDS; i++) {
      await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'))
        document.documentElement.dispatchEvent(new Event('mouseleave'))
        document.dispatchEvent(new PointerEvent('pointermove'))
      })
      await sleep(120)
    }
  })
  return { elements: Math.max(0, rounds.elements - control.elements), recalcs: rounds.recalcs }
}

/** the one sentence for a run that went over the line */
export const toggleSentence = (c: { elements: number }) =>
  `the panel's hover gate re-styled ${c.elements} elements with the pointer off the panel (over ${TOGGLE_LIMIT}): hoverOff in main-overlay.js sets its class when nothing is hovered`

/** the one sentence for a run where the fixer never took hold, so the numbers below it are kick's own sheets */
export const fixerSentence = (f: FixerState, asked: string) =>
  `kick's css fixer never took hold in 25s (${JSON.stringify(f)}; the worker's own fetch of a kick sheet: ${asked}): src/content/kick-css-fix.js swaps kick's sheets for its own copies while our chat holds kick's place on a channel page`

/** what the extension's worker is told when it asks for one of kick's sheets, the one thing the fixer needs from the network */
export async function askWorker(page: any, worker: any): Promise<string> {
  const href = await page.evaluate(() => [...document.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')].map((l) => l.href).find((h) => /^https:\/\/assets\.kick\.com\//.test(h)))
  if (!href) return 'the page has no kick sheet link'
  return worker
    .evaluate(async (u: string) => {
      try {
        const r = await fetch(u, { credentials: 'omit' })
        return `status ${r.status}, ${(await r.text()).length} bytes, ${/Headless/.test(navigator.userAgent) ? 'headless' : 'plain'} agent`
      } catch (e) {
        return `threw ${(e as Error).name}`
      }
    }, href)
    .catch((e: Error) => `could not ask (${e.message.slice(0, 60)})`)
}

/** the one sentence for a run that went over the line */
export const costSentence = (c: Cost) =>
  `drawing chat re-styles ${c.elements} elements in 5s (over ${ELEMENT_LIMIT}): a kick stylesheet rule the css fixer leaves is asked of every row drawn`
