// 12-06: nobody chose a language, and the browser's is one no person has read yet (german "reads really not so
// good", mellen): the ext shows english. A chosen language is always honoured; an english browser fetches nothing.
// initI18n is carved from the real source and run against stubs, never re-implemented.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'lib', 'browser-api.js'), 'utf8')
const CARVED = SRC.slice(SRC.indexOf('async function initI18n()'), SRC.indexOf('function getI18nLocale()'))

function run({ ui, stored }) {
  const fetched = []
  const make = new Function(
    'storage',
    'rawApi',
    'I18N_STORAGE_KEY',
    '_i18nFetchLocale',
    `let _i18nInitPromise = null, _i18nOverride = null, _i18nOverrideLocale = ''
    ${CARVED}
    return { init: initI18n, got: () => ({ catalog: _i18nOverride, locale: _i18nOverrideLocale }) }`,
  )
  const d = make(
    { local: { get: async () => (stored === undefined ? {} : { hs_ui_locale: stored }) } },
    { i18n: { getUILanguage: () => ui } },
    'hs_ui_locale',
    async (loc) => {
      fetched.push(loc)
      return { from: loc }
    },
  )
  return d.init().then(() => ({ fetched, ...d.got() }))
}

describe('ext language default', () => {
  test.each(['de', 'de-DE', 'es-419', 'fil', 'ja', 'pt_BR'])('browser in %s, no choice made: english', async (ui) => {
    const r = await run({ ui })
    expect(r.fetched).toEqual(['en'])
    expect(r.catalog).toEqual({ from: 'en' })
    expect(r.locale).toBe('') // still "auto": the picker does not claim a language was chosen
  })

  test.each(['en', 'en-GB', 'en_US'])('browser in %s: nothing to fetch', async (ui) => {
    expect((await run({ ui })).fetched).toEqual([])
  })

  test('a chosen language is honoured, whatever the browser says', async () => {
    const r = await run({ ui: 'en-US', stored: 'de' })
    expect(r.fetched).toEqual(['de'])
    expect(r.locale).toBe('de')
  })
})
