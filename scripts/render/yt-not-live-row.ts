/**
 * The checks of "the youtube not-live line is a row of the message list": said once, it scrolls up and off the top as
 * chat lines come after it, and no redraw puts it back under them. One body for both browsers: the chromium run
 * (render-yt-not-live-row.ts) and the firefox run (render-yt-not-live-row-firefox.ts) each hand it their driver.
 *
 *   a. the row is said once, and the first lines land after it (it is not the last child)
 *   b. it holds its place under every redraw while lines keep coming: never taken out and put back, so its index
 *      only falls
 *   c. a second not-live answer (the server asks again every 90s) adds no second row and does not move it
 *   d. after enough lines it has left the top of the list: a reader at the bottom can no longer see it
 *   e. a full redraw of the tab (a tab switch away and back) puts it back where it was said, above the later lines
 *   f. cut off the top with the first lines, nothing puts it back: not a full draw, not youtube saying not-live again
 * Twice over: once with a line already in the list when youtube answers, once with the answer first (a tab just
 * opened, youtube answering before any line: the row is then the list's first child, and the first line must not take
 * it for the empty-list placeholder).
 */
export type NotLiveDriver = {
  /** run `fn(arg)` in the tab with the panel */
  evaluate: <T>(fn: (arg?: any) => T, arg?: unknown) => Promise<T>
  wait: (ms: number) => Promise<void>
  /** one chat line from the room `ch`, to its tab */
  line: (ch: string) => void
  /** youtube says the tab of `ch` is not live */
  notLive: (ch: string) => Promise<unknown>
  check: (cond: boolean, msg: string) => void
  /** the failing of a check that has no single condition */
  note: (msg: string) => void
  /** the two channels the run saved: each has a youtube handle that is not on air */
  channels: [string, string]
  /** the page of channel `ch` open, its panel up and its list with nothing in it */
  open: (ch: string) => Promise<void>
}

type Where = {
  rows: number
  index: number
  kids: number
  rowBottom: number | null
  boxTop: number
  scrollTop: number
  scrollHeight: number
  words: string
  /** the list's children in order, M a chat line, Y the not-live row, ? any other: "MMYMMM" */
  order: string
  /** what the list did to the row since it was first watched: "+" put in, "-" taken out, with the index */
  log: string[]
  /** the keys of the lines over the row and under it */
  above: string[]
  below: string[]
}

export async function notLiveRowChecks(d: NotLiveDriver, sent: () => number) {
  await pass(d, sent, false, d.channels[0])
  await d.open(d.channels[1]) // a list that has seen no line
  await pass(d, sent, true, d.channels[1])
}

async function pass(d: NotLiveDriver, sent: () => number, answerFirst: boolean, ch: string) {
  const P = answerFirst ? 'answer first, ' : 'a line first, '
  const check = (c: boolean, m: string) => d.check(c, `${P}${m}`)
  const lines = () => d.evaluate(() => document.querySelectorAll('#hs-mc-messages .hs-mc-msg').length)
  const until = async (f: () => Promise<boolean>, ms = 20_000) => {
    for (let w = 0; w < ms && !(await f()); w += 300) await d.wait(300)
    return f()
  }
  /** where the row stands: its index among the list's children, how many children, and its box against the list's top */
  const where = () =>
    d.evaluate((): Where => {
      const box = document.getElementById('hs-mc-messages') as HTMLElement
      const rows = box.querySelectorAll('.hs-mc-empty[data-hs-yt-status]')
      const row = rows[0] as HTMLElement | undefined
      const kids = [...box.children]
      return {
        rows: rows.length,
        index: row ? kids.indexOf(row) : -1,
        kids: kids.length,
        rowBottom: row ? Math.round(row.getBoundingClientRect().bottom) : null,
        boxTop: Math.round(box.getBoundingClientRect().top),
        scrollTop: Math.round(box.scrollTop),
        scrollHeight: box.scrollHeight,
        words: row?.textContent || '',
        order: kids.map((k) => (k.matches('.hs-mc-empty[data-hs-yt-status]') ? 'Y' : k.classList.contains('hs-mc-msg') ? 'M' : '?')).join(''),
        log: (window as any).__ytRowLog || [],
        above: row ? kids.slice(0, kids.indexOf(row)).map((k) => (k as HTMLElement).dataset.msgKey || '') : [],
        below: row ? kids.slice(kids.indexOf(row) + 1).map((k) => (k as HTMLElement).dataset.msgKey || '') : [],
      }
    })
  const show = (w: Where) => console.log(`  ${JSON.stringify({ ...w, order: w.order.replace(/M{4,}/g, (m) => `M*${m.length}`) })}`)
  /** the list's own account of the row: every time it was put in or taken out, and where */
  const watch = () =>
    d.evaluate(() => {
      const box = document.getElementById('hs-mc-messages') as HTMLElement
      const log: string[] = ((window as any).__ytRowLog = [])
      const isRow = (n: Node) => (n as Element).matches?.('.hs-mc-empty[data-hs-yt-status]')
      new MutationObserver((recs) => {
        for (const r of recs) {
          for (const n of r.removedNodes) if (isRow(n)) log.push('-')
          for (const n of r.addedNodes) if (isRow(n)) log.push(`+${[...box.children].indexOf(n as Element)}`)
        }
      }).observe(box, { childList: true })
    })

  if (answerFirst) {
    // the second channel's tab on screen: its page opens on the tab the panel was last on
    await d.evaluate((c: string) => {
      ;(document.querySelector(`#hs-mc-tabbar .hs-mc-tab[data-tab="${c}"]`) as HTMLElement | null)?.click()
    }, ch)
    await d.wait(800)
  }
  if (answerFirst) check((await lines()) === 0, 'the list has seen no line yet')
  await watch()
  if (answerFirst) {
    await d.notLive(ch)
    check(await until(async () => (await where()).rows === 1), 'a. the not-live row is the list')
  }
  const before = await lines()
  d.line(ch)
  check(await until(async () => (await lines()) > before), 'a first chat line drew')
  if (!answerFirst) await d.notLive(ch)
  check(await until(async () => (await where()).rows === 1), 'a. the not-live row is there once youtube says so')
  const w0 = await where()
  show(w0)
  check(/not live right now/.test(w0.words), `a. it reads the words (got ${JSON.stringify(w0.words)})`)
  const base = await lines()
  for (let i = 0; i < 3; i++) d.line(ch)
  check(await until(async () => (await lines()) >= base + 3), 'a. three more lines drew')
  const w1 = await where()
  show(w1)
  check(w1.rows === 1 && w1.index < w1.kids - 1, `a. the row is there and not the last child once lines came after it (index ${w1.index} of ${w1.kids})`)

  // b + c: lines keep coming, the server asks again in between
  let top = w1.index
  let rose = 0
  for (let r = 0; r < 12; r++) {
    for (let i = 0; i < 5; i++) d.line(ch)
    if (r % 3 === 1) await d.notLive(ch)
    await d.wait(250)
    const w = await where()
    if (w.index > top) rose++ // a row of the list only ever moves up as the lines above it are trimmed
    if (w.index !== -1) top = Math.min(top, w.index)
    if (w.rows !== 1) d.note(`${P}b. ${w.rows} not-live rows after ${sent()} lines`)
  }
  await until(async () => (await lines()) >= base + 63)
  const w2 = await where()
  show(w2)
  check(w2.rows === 1, `c. one row, however often youtube says not-live (got ${w2.rows})`)
  check(w2.index !== -1 && w2.index <= w1.index, `b. the row held its place while ${sent()} lines came after it (index ${w1.index} -> ${w2.index}, of ${w2.kids})`)
  check(rose === 0, `b. its index never rose (rose on ${rose} of 12 samples)`)
  check(w2.log.filter((x) => x.startsWith('+')).length <= 1 && !w2.log.includes('-'), `b. it was never taken out, and put in no more than once (${JSON.stringify(w2.log)})`)

  // d: the list sits at the bottom on its own, the row is above the top edge
  check(
    w2.rowBottom !== null && w2.rowBottom <= w2.boxTop,
    `d. the row has scrolled off the top of the list (row bottom ${w2.rowBottom}, list top ${w2.boxTop}, scrollTop ${w2.scrollTop}/${w2.scrollHeight})`,
  )

  // e: a tab switch away and back is a full draw from the buffer, which holds no row: the row is put back where it was
  // said, between the lines it came between, and the lines after it stay below it
  const away = () =>
    d.evaluate((c: string) => {
      const other = [...document.querySelectorAll('#hs-mc-tabbar .hs-mc-tab')].find((t) => (t as HTMLElement).dataset.tab !== c) as HTMLElement | undefined
      other?.click()
    }, ch)
  const back = async () => {
    await d.evaluate((c: string) => {
      ;(document.querySelector(`#hs-mc-tabbar .hs-mc-tab[data-tab="${c}"]`) as HTMLElement | null)?.click()
    }, ch)
    await d.wait(600)
  }
  await away()
  await d.wait(600)
  await back()
  const w3 = await where()
  show(w3)
  check(w3.rows === 1, `e. a full draw of the tab shows the row once (got ${w3.rows})`)
  // no line that stood under the row is over it now, and the row is not at the end
  const crossed = w3.above.filter((k) => w2.below.includes(k))
  check(w3.index < w3.kids - 1 && crossed.length === 0, `e. the row is above the lines that came after it, not at the end (${crossed.length} of ${w2.below.length} crossed it; index ${w3.index} of ${w3.kids})`)
  const was = await lines()
  for (let i = 0; i < 5; i++) d.line(ch)
  await until(async () => (await lines()) >= was + 5)
  const w4 = await where()
  check(w4.rows === 1 && w4.below.length >= w3.below.length + 5, `e. the lines after a full draw land below it (${w3.below.length} under it, then ${w4.below.length})`)

  // f: lines keep coming until the row is cut off the top with the first lines: nothing puts it back, not a full draw,
  // not youtube saying not-live again
  for (let r = 0; r < 14 && (await where()).rows > 0; r++) {
    for (let i = 0; i < 50; i++) d.line(ch)
    await d.wait(500)
  }
  await d.wait(800)
  const w5 = await where()
  check(w5.rows === 0, `f. the row went off the top with the first lines (rows ${w5.rows}, ${w5.kids} children)`)
  await away()
  await d.wait(600)
  await back()
  check((await where()).rows === 0, 'f. a full draw does not say it again under the lines')
  await d.notLive(ch)
  await d.wait(800)
  check((await where()).rows === 0, 'f. youtube saying not-live again does not either')
}
