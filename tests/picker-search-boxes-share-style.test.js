// The picker's emoji and gif tabs had a native grey search box (#3b3b3b ground, #858585 border, a bright focus
// ring) beside the emote tab's own black one: off the palette and rounded. All three share one rule now.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(
  join(import.meta.dir, '..', 'src', 'multichat', 'styles', '13-platform-filter-picker.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '')
const block = (re) => {
  const m = re.exec(css)
  if (!m) throw new Error(`no rule ${re}`)
  return m[0]
}

describe('every picker search box is styled by the one rule', () => {
  test('rest and focus', () => {
    const rest = block(/#hs-mc-emote-search,[^{]*\{[^}]*\}/)
    expect(rest).toContain('#hs-mc-emoji-search')
    expect(rest).toContain('#hs-mc-gif-search')
    expect(rest).toMatch(/background:\s*var\(--hs-bg\)/)
    expect(rest).toMatch(/border-radius:\s*0/)
    const focus = block(/#hs-mc-emote-search:focus,[^{]*\{[^}]*\}/)
    expect(focus).toContain('#hs-mc-emoji-search:focus')
    expect(focus).toContain('#hs-mc-gif-search:focus')
  })
})
