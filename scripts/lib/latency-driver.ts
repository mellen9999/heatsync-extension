/**
 * What a person's hands do, behind one interface, so the latency bench's actions are written once and run in
 * chromium (playwright, real CDP input) and firefox (webdriver actions, real synthesized input).
 */
import type { Firefox } from './firefox'
import { type ArmResult, type Armed, type FrameResult, PROBE_SRC } from './latency-probe'

export interface Work {
  /** style recalcs and layouts the browser ran (chromium counts them, firefox cannot be asked) */
  style: number
  layout: number
}

export interface Driver {
  name: 'chromium' | 'firefox'
  /** run a function in the page's main world */
  eval<T>(fn: (a: any) => T, arg?: unknown): Promise<T>
  /** click at a point; `right` is the context button */
  click(x: number, y: number, o?: { right?: boolean }): Promise<void>
  move(x: number, y: number): Promise<void>
  /** press at the first point, walk the rest one frame apart, and let go at the last */
  drag(points: Array<[number, number]>, frameMs: number, hooks?: { afterMoves?: () => Promise<void> }): Promise<void>
  /** one key, by its name ('Tab', 'Enter', 'Escape', 'a') */
  press(key: string): Promise<void>
  /** keys a person types, one at a time */
  type(text: string): Promise<void>
  /** bring the page's window to the front, so its frames are drawn */
  front(): Promise<void>
  wheel(x: number, y: number, dy: number): Promise<void>
  /** style recalcs + layouts so far; null when the browser cannot say */
  work(): Promise<Work | null>
  close(): Promise<void>
}

export async function arm(d: Driver, o: Armed): Promise<void> {
  await d.eval((a) => (window as any).__lat.arm(a), o)
}

/** wait for the armed action's result: the ms from input to frame, or why there was none */
export async function result(d: Driver, ms = 12_000): Promise<ArmResult> {
  const t0 = Date.now()
  for (;;) {
    const r = await d.eval(() => (window as any).__lat.res)
    if (r) return r as ArmResult
    if (Date.now() - t0 > ms) {
      const where = await d.eval(() => `${location.href.slice(0, 60)} ${document.readyState} probe:${typeof (window as any).__lat}`).catch((e: any) => String(e?.message || e).slice(0, 80))
      return { err: `probe never answered (${where})` }
    }
    await new Promise((res) => setTimeout(res, 25))
  }
}

export async function install(d: Driver): Promise<void> {
  await d.eval((src: string) => (0, eval)(src), PROBE_SRC)
}

export async function framesStart(d: Driver): Promise<void> {
  await d.eval(() => (window as any).__lat.frames())
}
export async function framesStop(d: Driver): Promise<FrameResult> {
  return d.eval(() => (window as any).__lat.stop() as FrameResult)
}

/** the centre of the first element matching css (the nth with `nth`), or null */
export async function centre(d: Driver, css: string, nth = 0): Promise<[number, number] | null> {
  return d.eval(
    (a: { css: string; nth: number }) => {
      const el = document.querySelectorAll(a.css)[a.nth]
      if (!el) return null
      const r = el.getBoundingClientRect()
      return r.width && r.height ? ([r.x + r.width / 2, r.y + r.height / 2] as [number, number]) : null
    },
    { css, nth },
  )
}

const KEYS: Record<string, string> = { Tab: '\uE004', Enter: '\uE007', Escape: '\uE00C', Backspace: '\uE003', Control: '\uE009' }

// ---------------------------------------------------------------- chromium

export function chromiumDriver(page: any, cdp: any, ctx: any): Driver {
  const read = async (): Promise<Work> => {
    const { metrics } = await cdp.send('Performance.getMetrics')
    const m = (n: string) => metrics.find((x: any) => x.name === n)?.value ?? 0
    return { style: m('RecalcStyleCount'), layout: m('LayoutCount') }
  }
  return {
    name: 'chromium',
    async front() {
      for (const other of ctx.pages()) if (other !== page) await other.close().catch(() => {})
      await page.bringToFront()
    },
    eval: (fn, arg) => page.evaluate(fn as any, arg),
    click: (x, y, o) => page.mouse.click(x, y, { button: o?.right ? 'right' : 'left' }),
    move: (x, y) => page.mouse.move(x, y),
    async drag(points, frameMs, hooks) {
      await page.mouse.move(points[0][0], points[0][1])
      await page.mouse.down()
      for (const [x, y] of points.slice(1)) {
        await page.mouse.move(x, y)
        await page.waitForTimeout(frameMs)
      }
      await hooks?.afterMoves?.()
      await page.mouse.up()
    },
    press: (key) => page.keyboard.press(key),
    type: (text) => page.keyboard.type(text),
    wheel: async (x, y, dy) => {
      await page.mouse.move(x, y)
      await page.mouse.wheel(0, dy)
    },
    work: async () => read(),
    close: async () => {},
  }
}

// ----------------------------------------------------------------- firefox

export function firefoxDriver(ff: Firefox, front: () => Promise<void>): Driver {
  const actions = async (body: unknown[]) => {
    await ff.wd('POST', '/actions', { actions: body })
    await ff.wd('DELETE', '/actions')
  }
  const mouse = (steps: unknown[]) => actions([{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: steps }])
  const keyOf = (k: string) => KEYS[k] ?? k
  return {
    name: 'firefox',
    front,
    async eval(fn, arg) {
      await front()
      return ff.page(`return (${fn.toString()})(arguments[0])`, [arg])
    },
    click: (x, y, o) => {
      const button = o?.right ? 2 : 0
      return mouse([
        { type: 'pointerMove', origin: 'viewport', x: Math.round(x), y: Math.round(y) },
        { type: 'pointerDown', button },
        { type: 'pointerUp', button },
      ])
    },
    move: (x, y) => mouse([{ type: 'pointerMove', origin: 'viewport', x: Math.round(x), y: Math.round(y) }]),
    drag: async (points, frameMs, hooks) => {
      await mouse([
        { type: 'pointerMove', origin: 'viewport', x: Math.round(points[0][0]), y: Math.round(points[0][1]) },
        { type: 'pointerDown', button: 0 },
        ...points.slice(1).flatMap(([x, y]) => [
          { type: 'pointerMove', origin: 'viewport', x: Math.round(x), y: Math.round(y) },
          { type: 'pause', duration: frameMs },
        ]),
        { type: 'pointerUp', button: 0 },
      ])
      await hooks?.afterMoves?.()
    },
    press: (key) => {
      // a chord ('Control+a'): hold the modifiers, tap the last key
      const keys = key.split('+').map(keyOf)
      const last = keys.pop() as string
      return actions([{ type: 'key', id: 'kb', actions: [...keys.map((k) => ({ type: 'keyDown', value: k })), { type: 'keyDown', value: last }, { type: 'keyUp', value: last }, ...keys.reverse().map((k) => ({ type: 'keyUp', value: k }))] }])
    },
    type: (text) =>
      actions([{ type: 'key', id: 'kb', actions: [...text].flatMap((c) => [{ type: 'keyDown', value: c }, { type: 'keyUp', value: c }]) }]),
    wheel: (x, y, dy) =>
      actions([{ type: 'wheel', id: 'wheel', actions: [{ type: 'scroll', x: Math.round(x), y: Math.round(y), deltaX: 0, deltaY: Math.round(dy), duration: 0, origin: 'viewport' }] }]),
    work: async () => null,
    close: async () => {},
  }
}
