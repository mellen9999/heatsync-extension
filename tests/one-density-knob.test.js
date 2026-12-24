import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { SETTINGS } from '../src/lib/settings-schema.js'
import { RETIRED_UI_KEYS } from '../src/lib/utils.js'

// no spacing option (12-07: not even opt-in). lineHeight went first, messageDensity went after it:
// rows keep the one gutter the brand tokens give them, nothing stores or reads a choice.
test('the row-spacing knobs are gone from the registry and retired', () => {
  for (const k of ['lineHeight', 'messageDensity']) {
    expect(SETTINGS.some((d) => d.key === k)).toBe(false)
    expect(RETIRED_UI_KEYS.has(k)).toBe(true)
  }
})

test('nothing draws a density applier or reads a spacing setting', () => {
  const settings = readFileSync(new URL('../src/multichat/main-settings.js', import.meta.url), 'utf8')
  const bg = readFileSync(new URL('../src/background/01-core.js', import.meta.url), 'utf8')
  expect(settings).not.toMatch(/density|messageDensity/)
  expect(settings).not.toContain("getSetting('lineHeight')")
  expect(bg).toContain("'messageDensity'")
})

test('the worker keeps the same retired list as the lib', () => {
  const bg = readFileSync(new URL('../src/background/01-core.js', import.meta.url), 'utf8')
  for (const k of RETIRED_UI_KEYS) expect(bg).toContain(`'${k}'`)
})
