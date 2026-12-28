// two quick language picks left the tabs answering each other's write with their own, thousands a second,
// until the pages ran out of memory and crashed. hearing of a change reads the choice and stores nothing.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (p) => readFileSync(join(import.meta.dir, '..', 'src', p), 'utf8')
const API = read('lib/browser-api.js')
const carve = (src, from, to) => {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a)
  if (a < 0 || b < 0) throw new Error(`not found: ${from}`)
  return src.slice(a, b)
}

function load(slow) {
  const writes = []
  let stored = 'ar'
  const storage = {
    local: {
      get: async () => ({ hs_ui_locale: stored }),
      set: async (v) => writes.push(v),
    },
  }
  const make = new Function(
    'storage',
    'rawApi',
    'I18N_STORAGE_KEY',
    '_i18nFetchLocale',
    `let _i18nInitPromise = null, _i18nOverride = null, _i18nOverrideLocale = ''
    ${carve(API, 'async function initI18n()', 'function getI18nLocale()')}
    ${carve(API, 'let _i18nReloads', 'function bidiDir()')}
    return { reload: reloadI18n, locale: () => _i18nOverrideLocale }`,
  )
  const api = make(storage, { i18n: { getUILanguage: () => 'en' } }, 'hs_ui_locale', async (loc) => {
    await new Promise((r) => setTimeout(r, slow[loc] || 0))
    return { from: loc }
  })
  return { ...api, writes, pick: (v) => (stored = v) }
}

describe('a language change heard from storage', () => {
  test('stores nothing', async () => {
    const t = load({})
    await t.reload()
    expect(t.locale()).toBe('ar')
    expect(t.writes).toEqual([])
  })

  test('two quick changes end on the newer one, even when the older catalog is slower', async () => {
    const t = load({ ar: 20 })
    const first = t.reload()
    await Promise.resolve()
    await Promise.resolve()
    t.pick('de')
    await Promise.all([first, t.reload()])
    expect(t.locale()).toBe('de')
  })

  test('two tabs under fast flipping: only the picks are written', async () => {
    const applier = carve(read('multichat/main-settings.js'), '  locale: ', '  modToolbar: ')
    let writes = 0
    let stored = ''
    const tabs = []
    const storage = {
      local: {
        get: async () => ({ hs_ui_locale: stored }),
        // chrome's own rule: every tab hears a write that changes the value, and only that one
        set: async ({ hs_ui_locale: v }) => {
          if (++writes > 100 || v === stored) return
          stored = v
          for (const hear of tabs) setTimeout(() => hear(v), 0)
        },
      },
    }
    for (let i = 0; i < 2; i++) {
      const make = new Function(
        'storage',
        'rawApi',
        'I18N_STORAGE_KEY',
        '_i18nFetchLocale',
        `let _i18nInitPromise = null, _i18nOverride = null, _i18nOverrideLocale = ''
        ${carve(API, 'async function initI18n()', 'function getI18nLocale()')}
        ${carve(API, 'let _i18nReloads', 'function bidiDir()')}
        return ({ ${applier} }).locale`,
      )
      const apply = make(storage, { i18n: { getUILanguage: () => 'en' } }, 'hs_ui_locale', async (loc) => ({
        from: loc,
      }))
      tabs.push(apply)
    }
    const picks = 20
    for (let i = 0; i < picks; i++) await storage.local.set({ hs_ui_locale: i % 2 ? 'de' : 'ar' })
    await new Promise((r) => setTimeout(r, 50))
    expect(writes).toBe(picks)
  })

  test('the settings applier reloads and writes nothing itself', () => {
    const applier = carve(read('multichat/main-settings.js'), '  locale: ', '  modToolbar: ')
    expect(applier).toContain('reloadI18n()')
    expect(applier).not.toMatch(/storage|setSetting|saveUiSetting/)
  })
})
