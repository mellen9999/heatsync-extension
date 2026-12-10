// A @mention (and the reply line) in a filled or mention row is forced white so it reads on the fill
// (21-brand-rows.css), and hover paints the plate white: the hovered @probeuser was white on white and
// vanished (measured in chromium: hover rgb(255,255,255) on rgb(255,255,255)). Hover is white ground, black text.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (f) =>
  readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
// the build joins the sheets in name order: brand-rows first, then fill-touch, so the later hover rule wins
const css = read('21-brand-rows.css') + read('21-fill-touch.css')

describe('a hovered mention on a filled row', () => {
  test('is black, after the rule that forces it white', () => {
    const force = css.indexOf('color: var(--hs-fg) !important')
    const m = /:is\(\.hs-mention:hover[^{]*\{([^}]*)\}/.exec(css)
    expect(m).not.toBeNull()
    expect(m[1]).toMatch(/color:\s*var\(--hs-bg\)\s*!important/)
    expect(m[1]).toMatch(/-webkit-text-fill-color:\s*var\(--hs-bg\)\s*!important/)
    expect(css.indexOf(m[0])).toBeGreaterThan(force)
  })
})
