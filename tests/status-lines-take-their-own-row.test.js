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
