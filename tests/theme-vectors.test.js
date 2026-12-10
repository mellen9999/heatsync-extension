/**
 * Runs shared/themes.vectors.json against the theme engine exactly as the bundle ships it: shared/theme.js
 * wrapped by scopeSiteModule (build.js), so a drift between the file and its wrapper fails here. The same file
 * runs on the site, in the desktop app and in the tui.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { scopeSiteModule } from '../scripts/lib/scope-site-module.mjs'

const ROOT = join(import.meta.dir, '..')
const T = new Function(
  `${scopeSiteModule(readFileSync(join(ROOT, 'shared', 'theme.js'), 'utf8'), 'hsTheme')}\nreturn hsTheme`,
)()
const file = JSON.parse(readFileSync(join(ROOT, 'shared', 'themes.vectors.json'), 'utf8'))

/** the vector's theme minus the derived var map (a site detail), as the engine's own object */
const strip = (t) => {
  const { vars, ...rest } = t
  return rest
}

describe('themes.vectors.json', () => {
  test('is a version this runner knows', () => {
    expect(file.version).toBe(1)
    expect(Object.keys(file.presets).length).toBe(8)
  })
  test('the engine constants are the file constants', () => {
    expect(T.SLOTS).toEqual(file.constants.slots)
    expect(T.ACCENTS).toEqual(file.constants.accents)
    expect(T.PRESET_IDS).toEqual(file.constants.presetIds)
    expect(T.BG_MAX_LUM).toBe(file.constants.bgMaxLum)
    expect(T.FG_MIN_RATIO).toBe(file.constants.fgMinRatio)
    expect(T.ACCENT_MIN_RATIO).toBe(file.constants.accentMinRatio)
    expect(T.CODE_PREFIX).toBe(file.constants.codePrefix)
  })
  for (const [id, p] of Object.entries(file.presets)) {
    test(`preset ${id} derives byte for byte`, () => {
      expect(strip(T.deriveTheme(p.base))).toEqual(strip(p.theme))
      if (p.theme.vars) expect(T.themeVars(T.deriveTheme(p.base))).toEqual(p.theme.vars)
    })
  }
  for (const c of file.clamp) {
    test(`clamp: ${c.name}`, () => {
      const out = T.clampTheme(c.input)
      expect(out.notes).toEqual(c.notes)
      expect(strip(out.theme)).toEqual(strip(c.theme))
    })
  }
  for (const c of file.decode) {
    test(`decode: ${c.name}`, () => {
      const t = T.decodeTheme(c.input)
      expect(t.id).toBe(c.id)
      for (const [k, v] of Object.entries(c.base)) expect(t[k]).toBe(v)
      expect(T.encodeTheme(t)).toBe(c.canonical)
    })
  }
})
