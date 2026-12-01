// help › commands was one <pre> that scrolled sideways at 340px, so a description ran past the panel. It is a list
// of rows now: the command in bold, its words after it, wrapping under a hanging indent inside the panel.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { slashHelpRows, slashHelpText } from '../src/multichat/slash-registry.js'

const rd = (...p) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', ...p), 'utf8')

describe('help commands', () => {
  test('the pane has no <pre>', () => {
    expect(rd('settings-ui.js')).not.toContain('hs-mc-set-help-cmds"><pre')
    expect(rd('settings-ui.js')).not.toMatch(/<pre class="hs-mc-set-help-cmds">/)
  })
  test('a row wraps under a hanging indent and may break a long word', () => {
    const css = rd('styles/14-interactive-controls.css').replace(/\/\*[\s\S]*?\*\//g, '')
    const i = css.indexOf('.hs-mc-set-help-cmd {')
    expect(i).toBeGreaterThan(-1)
    const r = css.slice(i, css.indexOf('}', i))
    expect(r).toMatch(/text-indent:\s*-3ch/)
    expect(r).toMatch(/padding-inline-start:\s*3ch/)
    expect(r).toMatch(/overflow-wrap:\s*anywhere/)
    expect(r).not.toMatch(/white-space:\s*pre/)
  })
  test('the rows and the plain text help say the same commands', () => {
    const rows = slashHelpRows('ext')
    expect(rows.length).toBeGreaterThan(3)
    const text = slashHelpText('ext')
    for (const sec of rows) for (const [u, d] of sec.rows) expect(text).toContain(u) && expect(text).toContain(d)
  })
})
