// A standing line (a mode line, the emote outage, the streamer mark) painted over the oldest chat row, and at
// 240-340px the mode line's hint was cut mid-word and the outage line mid-sentence. Now the line is a real row of the
// overlay, the hint drops whole hints from the right (esc, the way out, last to go), and the outage wraps.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const rd = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const css = rd('styles/06-statusbar-callouts.css').replace(/\/\*[\s\S]*?\*\//g, '')
const src = rd('notifs.js')
const hsHintFit = new Function(
  `${src.slice(src.indexOf('function hsHintFit'), src.indexOf('/** the hint text'))}\nreturn hsHintFit`,
)()

// a line of parts [first, ..., esc] with widths; it "fits" when the visible ones sum to `room`
const line = (widths, room) => {
  const parts = widths.map((w) => ({ w, hidden: false }))
  hsHintFit(parts, () => parts.reduce((a, p) => a + (p.hidden ? 0 : p.w), 0) <= room)
  return parts.map((p) => !p.hidden)
}

describe('hint line', () => {
  test('fits: everything stays', () => {
    expect(line([40, 60, 60, 30], 200)).toEqual([true, true, true, true])
  })
  test('drops whole hints from the right, never the first or the last (esc)', () => {
    expect(line([40, 60, 60, 30], 170)).toEqual([true, true, false, true])
    expect(line([40, 60, 60, 30], 100)).toEqual([true, false, false, true])
  })
  test('when even first + esc do not fit, those two still stay', () => {
    expect(line([40, 60, 60, 30], 10)).toEqual([true, false, false, true])
  })
  test('one part has nothing to drop', () => {
    expect(line([90], 10)).toEqual([true])
  })
  test('the mode line is rendered one span per hint', () => {
    expect(src).toContain('function hsHintSpan(')
  })
  test('a hint dropped at one width comes back when the panel is widened', () => {
    const parts = [{ w: 40 }, { w: 60 }, { w: 60 }, { w: 30 }].map((p) => ({ ...p, hidden: false }))
    const at = (room) => hsHintFit(parts, () => parts.reduce((a, p) => a + (p.hidden ? 0 : p.w), 0) <= room)
    at(100)
    expect(parts.map((p) => !p.hidden)).toEqual([true, false, false, true])
    at(200)
    expect(parts.map((p) => !p.hidden)).toEqual([true, true, true, true])
  })
  test('a resize of the panel refits the line, and the observer lets go once the line is gone', () => {
    const fn = new Function(
      'document',
      'requestAnimationFrame',
      'ResizeObserver',
      `${src.slice(src.indexOf('function hsHintFit'), src.indexOf('const HsNotifs'))}\nreturn hsHintSpan`,
    )
    const mk = () => {
      const el = {
        children: [],
        hidden: false,
        append(...c) {
          this.children.push(...c)
        },
      }
      return el
    }
    let cb
    let disconnected = false
    const body = { scrollWidth: 300, clientWidth: 200 }
    const doc = { createElement: mk }
    class RO {
      constructor(f) {
        cb = f
      }
      observe() {}
      disconnect() {
        disconnected = true
      }
    }
    // the frame callback runs after the line is attached: wire the parents the way the app does
    const span2 = fn(doc, (f) => setTimeout(f, 0), RO)('a · b · c · d')
    span2.parentElement = { parentElement: body }
    span2.isConnected = true
    return new Promise((done) =>
      setTimeout(() => {
        // wide panel at first: every hint shows; then it narrows
        body.scrollWidth = 300
        cb()
        expect(span2.children.map((c) => !c.hidden)).toEqual([true, false, false, true])
        body.scrollWidth = 100
        cb()
        expect(span2.children.map((c) => !c.hidden)).toEqual([true, true, true, true])
        span2.isConnected = false
        cb()
        expect(disconnected).toBe(true)
        done()
      }, 5),
    )
  })
})

describe('standing lines', () => {
  test('the status bar is in flow while one is up', () => {
    const i = css.indexOf('#hs-mc-statusbar:has(.hs-mc-tabmode-line')
    expect(i).toBeGreaterThan(-1)
    expect(css.slice(i, css.indexOf('}', i))).toMatch(/position:\s*static/)
  })
  test('the outage line wraps, it is not cut with an ellipsis', () => {
    const i = css.indexOf('#hs-mc-emote-outage {')
    const r = css.slice(i, css.indexOf('}', i))
    expect(r).not.toMatch(/nowrap|ellipsis/)
  })
})
