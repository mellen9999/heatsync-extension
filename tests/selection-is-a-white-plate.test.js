// The vi normal-mode cursor is a one-character text selection, and a selection in the panel was the browser's
// blue, a colour the palette does not have. It is the white plate with black text, like a hover.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(
  join(import.meta.dir, '..', 'src', 'multichat', 'styles', '03-overlay-container.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '')

describe('selected text in the panel', () => {
  test('is black on white', () => {
    const i = css.indexOf('#hs-mc-container ::selection {')
    expect(i).toBeGreaterThan(-1)
    const r = css.slice(i, css.indexOf('}', i))
    expect(r).toMatch(/background:\s*var\(--hs-fg\)/)
    expect(r).toMatch(/color:\s*var\(--hs-bg\)/)
  })
})
