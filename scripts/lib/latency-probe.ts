/**
 * The in-page meter for the latency bench (latency-ext.ts): one source string, evaluated in the MAIN world of the
 * page, so the same text measures chromium and firefox. It reads three things the browser reports for itself, and
 * never the extension's own state:
 *
 *   arm()    one action, from the INPUT event to the frame that shows the result. The clock starts at the input
 *            event's own timeStamp (when the browser got the key or the click, before any queue), and stops one
 *            frame after `done()` first holds: rAF sees the DOM the action left, and a message posted from that
 *            callback runs after that frame was painted. So it is what a person waits, not how long a handler ran.
 *   frames() the gap between painted frames, over a window (a drag, a scroll). A 60Hz page is 16.7ms a frame; a
 *            gap over 33ms is a dropped frame. arm() running inside the window says when the input came, so a
 *            drag's frames and its release can be told apart.
 *   counts   nodes the DOM changed (a MutationObserver sees every world's writes) and long tasks over 50ms.
 *
 * The per-frame work (style recalcs, layouts) is counted by the chromium driver off CDP, because those counters
 * are not in the page.
 */
export const PROBE_SRC = `(() => {
  if (window.__lat) return
  const L = (window.__lat = { mut: 0, long: [], res: null, win: null })
  new MutationObserver((rs) => { L.mut += rs.length }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) L.long.push(Math.round(e.duration)) }).observe({ type: 'longtask', buffered: false })
  } catch (_) {}
  const after = (fn) => {
    const ch = new MessageChannel()
    ch.port1.onmessage = () => { ch.port1.close(); fn() }
    ch.port2.postMessage(0)
  }
  /** o = { from: event type, key?: only that key, done: 'js expression', timeout } */
  L.arm = (o) => {
    L.res = null
    const mut0 = L.mut
    const long0 = L.long.length
    const done = new Function('return (' + o.done + ')')
    let t0 = 0
    const on = (e) => {
      if (t0) return
      if (o.key && e.key !== o.key) return
      const t = e.timeStamp
      // a timestamp from another clock (older engines) is no better than the moment the handler ran
      t0 = t > 0 && t <= performance.now() ? t : performance.now()
    }
    window.addEventListener(o.from, on, true)
    const t00 = performance.now()
    const fin = (r) => { window.removeEventListener(o.from, on, true); L.res = r }
    const poll = () => {
      if (t0 && done()) return after(() => fin({ ms: performance.now() - t0, t0, hidden: document.visibilityState !== 'visible', mut: L.mut - mut0, long: L.long.slice(long0).filter((d) => d > 50).length }))
      if (performance.now() - t00 > (o.timeout || 8000)) return fin({ err: t0 ? 'result never drew' : 'input never arrived' })
      requestAnimationFrame(poll)
    }
    requestAnimationFrame(poll)
  }
  /** Frame gaps from now until stop(). */
  L.frames = () => {
    const w = (L.win = { gaps: [], on: true, mut: L.mut, long: L.long.length })
    let last = 0
    const tick = (t) => {
      if (!w.on) return
      if (last) w.gaps.push([t, t - last])
      last = t
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }
  L.stop = () => {
    const w = L.win
    if (!w) return null
    w.on = false
    return { gaps: w.gaps, mut: L.mut - w.mut, long: L.long.slice(w.long).filter((d) => d > 50).length }
  }
})()`

export interface Armed {
  from: string
  key?: string
  /** a js expression, true once the result is on screen */
  done: string
  timeout?: number
}

export interface ArmResult {
  ms?: number
  /** when the input arrived, on the page's clock (to split a frame window at it) */
  t0?: number
  /** the page was in the background when the frame was drawn */
  hidden?: boolean
  mut?: number
  long?: number
  err?: string
}

export interface FrameResult {
  /** [frame time, ms since the frame before] */
  gaps: Array<[number, number]>
  mut: number
  long: number
}
