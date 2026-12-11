/**
 * The paint builder is a page of the site (heatsync.org/settings/plus), not a setting, so the panel says so in one
 * plain line under the paint switches and links there: a row of display › cosmetics, found by search, reachable with
 * j/k and opened with Enter. The row builder is carved out of settings-ui.js and run against stubbed globals.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const UI = readFileSync(join(ROOT, 'src', 'multichat', 'settings-ui.js'), 'utf8')
const CSS = readFileSync(join(ROOT, 'src', 'multichat', 'styles', '28-settings-controls.css'), 'utf8')
const en = JSON.parse(readFileSync(join(ROOT, 'src', '_locales', 'en', 'messages.json'), 'utf8'))

function carve() {
  const a = UI.indexOf('const _PAINT_BUILDER_URL')
  const b = UI.indexOf('\n}\n', UI.indexOf('function _paintBuilderRow(')) + 3
  return UI.slice(a, b)
}
function rig(line) {
  const escapeHtml = (s) =>
    String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const scope = { t: (k) => (k === 'mc_set_paint_builder' ? line : k), escapeHtml }
  return new Function(
    'scope',
    `with (scope) { ${carve()}\nreturn { _paintBuilderRow, _PAINT_BUILDER_URL, _PAINT_BUILDER_ROW } }`,
  )(scope)
}

describe('the row', () => {
  test('one plain line: a link to the builder, new tab, no opener', () => {
    const r = rig('design your own name paint on heatsync.org · saving needs plus')
    const { html } = r._paintBuilderRow()
    expect(r._PAINT_BUILDER_URL).toBe('https://heatsync.org/settings/plus')
    expect(html).toContain('<a href="https://heatsync.org/settings/plus" target="_blank" rel="noopener noreferrer">')
    expect(html).toContain('design your own name paint on heatsync.org · saving needs plus')
    expect(html).toContain('data-set-row="plus_paint_builder"')
    expect(html.match(/<a /g)?.length).toBe(1)
  })
  test('the link text is escaped (a locale string is data)', () => {
    const { html } = rig('<img src=x onerror=alert(1)> "q"')._paintBuilderRow()
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })
  test('search finds it by what it says and by the words for the feature', () => {
    const { hay } = rig('design your own name paint on heatsync.org · saving needs plus')._paintBuilderRow()
    for (const w of ['paint', 'builder', 'design', 'plus', 'name paint', 'cosmetics']) expect(hay).toContain(w)
    expect(hay).toBe(hay.toLowerCase())
  })
  test('the line is the shipped en string, lowercase, one line', () => {
    const m = en.mc_set_paint_builder?.message
    expect(m).toBe('design your own name paint on heatsync.org · saving needs plus')
    expect(m).toBe(m.toLowerCase())
  })
})

describe('wired', () => {
  test('under the paint switches: the cosmetics section of display, nowhere else', () => {
    expect(UI).toMatch(
      /for \(const s of sections\) if \(cat === 'display' && s\.id === 'cosmetics'\) s\.rows\.push\(_paintBuilderRow\(\)\)/,
    )
  })
  test('a search for it finds it and jumps to the cosmetics section', () => {
    expect(UI).toMatch(
      /_rowMatches\(paintRow\.hay, tokens\)[\s\S]{1,300}data-set-jump="display\|' \+\s*escapeHtml\(t\('btn_settings_cosmetics'\)\)/,
    )
  })
  test('Enter on the focused row opens the link', () => {
    expect(UI).toMatch(
      /if \(row\.dataset\.setRow === _PAINT_BUILDER_ROW\) row\.querySelector\('a\[href\]'\)\?\.click\(\)/,
    )
  })
  test('the link wears the row colours and inverts on hover; no hardcoded colour, square', () => {
    const rule = CSS.split('\n').filter((l) => l.includes('hs-mc-paint-link'))
    expect(rule.length).toBe(2)
    for (const l of rule) {
      expect(l).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|border-radius/i)
    }
    expect(rule.join('\n')).toMatch(/a:hover \{ background: var\(--hs-fg\); color: var\(--hs-bg\)/)
  })
})
