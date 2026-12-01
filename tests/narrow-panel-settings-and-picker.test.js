// At the narrowest panel (240px): the picker's search box was squeezed to one letter wide between the
// provider chips (7tv ffz hs exact), and a one-button settings row ("platform default (Inter - twitch +
// kick)") was nowrap and ran 60px past the panel, which put a horizontal scrollbar under the whole list.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = (f) =>
  readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rule = (sheet, re) => {
  const m = re.exec(sheet)
  if (!m) throw new Error(`no rule ${re}`)
  return m[0]
}

describe('narrow panel', () => {
  test('the picker search row wraps its chips under a search box that keeps a real width', () => {
    const sheet = css('13-platform-filter-picker.css')
    expect(rule(sheet, /\.hs-mc-search-wrap \{[^}]*\}/)).toMatch(/flex-wrap:\s*wrap/)
    // the magnifier is absolute: pinned to the first row, not centred on a wrapped two-row box
    expect(rule(sheet, /\.hs-mc-search-icon \{[^}]*\}/)).toMatch(/inset-block-start:\s*0/)
    expect(rule(sheet, /#hs-mc-emote-search,[^{]*\{[^}]*\}/)).toMatch(/flex:\s*1 1 [1-9]\d*em/)
  })
  test('a settings button may wrap its words and never outgrows its row', () => {
    const r = rule(css('14-interactive-controls.css'), /\.hs-mc-size-btn \{[^}]*\}/)
    expect(r).toMatch(/white-space:\s*normal\s*!important/)
    expect(r).toMatch(/max-width:\s*100%/)
  })
})
