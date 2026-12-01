// Settings panel at the default 340px: the font-family and font-size button rows were one nowrap line each, so
// "platform default (Inter - twitch + kick)" and "16px" ran past the panel and a horizontal scrollbar sat under
// the whole list (scan: 2 controls 86px and 14px past the panel edge). The group wraps inside its row now.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(
  join(import.meta.dir, '..', 'src', 'multichat', 'styles', '14-interactive-controls.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '')
const rule = (sel) => {
  const m = new RegExp(`(^|\\n)\\s*${sel.replace(/\./g, '\\.')} \\{`).exec(css)
  if (!m) throw new Error(`no rule ${sel}`)
  return css.slice(m.index, css.indexOf('}', m.index))
}

describe('a settings button group never runs past its row', () => {
  test('it wraps and is capped at the row width', () => {
    const r = rule('.hs-mc-size-btns')
    expect(r).toMatch(/flex-wrap:\s*wrap/)
    expect(r).toMatch(/max-width:\s*100%/)
  })
})
