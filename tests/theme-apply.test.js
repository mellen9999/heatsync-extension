/**
 * Wearing a theme: src/multichat/theme.js puts the --brand-* vars on <html> (and nothing else), mirrors them for
 * the first paint, and moves the name-lift ratio; early-layout.js and theme-boot.js read the mirrors back with
 * the same strictness. The default theme sets NOTHING (the stylesheet is heatsync to the byte).
 *
 * The REAL source files run in happy-dom.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { Window } from 'happy-dom'
import * as engine from '../shared/theme.js'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const THEME_JS = read('src/multichat/theme.js')
const EARLY = read('src/content/early-layout.js')
const BOOT = read('src/content/theme-boot.js')

let win
afterEach(() => win?.close?.())

/** happy-dom's style declaration has length/item but is not iterable like a browser's; the sources spread it */
function makeIterable(w) {
  const proto = Object.getPrototypeOf(w.document.documentElement.style)
  if (!proto[Symbol.iterator])
    proto[Symbol.iterator] = function* () {
      for (let i = 0; i < this.length; i++) yield this.item(i)
    }
  return w
}
const brand = (root) => [...root.style].filter((k) => k.startsWith('--brand-'))

/** theme.js in a page: hsTheme is the engine, setNameMinRatio is a spy, storage.local is a recorder */
function apply(url = 'https://www.twitch.tv/x') {
  win = makeIterable(new Window({ url }))
  const ratios = []
  const local = {}
  const chrome = { storage: { local: { set: (o) => Object.assign(local, o), remove: (k) => delete local[k] } } }
  const run = new Function(
    'document',
    'localStorage',
    'hsTheme',
    'setNameMinRatio',
    'globalThis',
    `${THEME_JS}\nreturn { hsThemeApply, hsThemeCurrent, hsThemeBrandVars }`,
  )
  const api = run(win.document, win.localStorage, engine, (r) => ratios.push(r), { chrome })
  return { api, ratios, local, doc: win.document, ls: win.localStorage }
}

describe('hsThemeApply', () => {
  test('the default theme sets no var, no mirror, and the stock name ratio', () => {
    const { api, ratios, local, doc, ls } = apply()
    api.hsThemeApply('heatsync')
    expect(brand(doc.documentElement)).toEqual([])
    expect(ls.getItem('hs_theme_vars')).toBeNull()
    expect(local.hs_theme_vars).toBeUndefined()
    expect(ratios).toEqual([undefined])
  })

  test('a preset sets only --brand-* vars, mirrors them, and passes the theme ratio', () => {
    const { api, ratios, local, doc, ls } = apply()
    const theme = api.hsThemeApply('nord')
    const names = brand(doc.documentElement)
    expect(names.length).toBeGreaterThan(8)
    expect([...doc.documentElement.style].every((k) => k.startsWith('--brand-'))).toBe(true)
    expect(doc.documentElement.style.getPropertyValue('--brand-black')).toBe(theme.bg)
    expect(JSON.parse(ls.getItem('hs_theme_vars'))).toEqual(api.hsThemeBrandVars(theme))
    expect(local.hs_theme_vars).toEqual(api.hsThemeBrandVars(theme))
    expect(ratios).toEqual([theme.nameRatio])
  })

  test('going back to heatsync clears every var and both mirrors', () => {
    const { api, local, doc, ls } = apply()
    api.hsThemeApply('dracula')
    api.hsThemeApply('heatsync')
    expect(brand(doc.documentElement)).toEqual([])
    expect(ls.getItem('hs_theme_vars')).toBeNull()
    expect(local.hs_theme_vars).toBeUndefined()
  })

  test('taking a theme off leaves the other --brand-* vars on <html> alone (the density gutter)', () => {
    const { api, doc } = apply()
    doc.documentElement.style.setProperty('--brand-row-pad-y', '3px')
    api.hsThemeApply('nord')
    expect(doc.documentElement.style.getPropertyValue('--brand-row-pad-y')).toBe('3px')
    api.hsThemeApply('dracula')
    api.hsThemeApply('heatsync')
    expect(doc.documentElement.style.getPropertyValue('--brand-row-pad-y')).toBe('3px')
    expect(brand(doc.documentElement)).toEqual(['--brand-row-pad-y'])
  })

  test('a code nobody can read is heatsync, never a half theme', () => {
    const { api, doc } = apply()
    api.hsThemeApply('gruvbox')
    api.hsThemeApply('hs1:not-a-theme')
    expect(brand(doc.documentElement)).toEqual([])
    expect(api.hsThemeCurrent().id).toBe('heatsync')
  })

  test('a light custom pick is clamped dark before it is worn', () => {
    const { api, doc } = apply()
    const code = engine.encodeTheme({ ...engine.presetTheme('heatsync'), bg: '#ffffff' })
    api.hsThemeApply(code)
    expect(doc.documentElement.style.getPropertyValue('--brand-black')).not.toBe('#ffffff')
  })

  test('every var it writes is a valid mirror entry', () => {
    const { api } = apply()
    for (const id of engine.PRESET_IDS) {
      const vars = api.hsThemeBrandVars(engine.presetTheme(id))
      expect(Object.keys(vars).length).toBeLessThanOrEqual(64)
      for (const [k, v] of Object.entries(vars)) {
        expect(k).toMatch(/^--brand-[a-z-]+$/)
        expect(v).toMatch(/^#[0-9a-f]{6}$/)
      }
    }
  })
})

describe('early-layout prepaint', () => {
  function boot(mirror, url = 'https://www.twitch.tv/x') {
    win = makeIterable(new Window({ url }))
    if (mirror !== undefined)
      win.localStorage.setItem('hs_theme_vars', typeof mirror === 'string' ? mirror : JSON.stringify(mirror))
    new Function(
      'window',
      'document',
      'location',
      'localStorage',
      'sessionStorage',
      'MutationObserver',
      'setTimeout',
      EARLY,
    )(win, win.document, win.location, win.localStorage, win.sessionStorage, win.MutationObserver, () => 0)
    return win.document.documentElement
  }

  test('puts the base palette in the head and wears a valid mirror before first paint', () => {
    const root = boot({ '--brand-black': '#2e3440', '--brand-white': '#d8dee9' })
    expect(win.document.getElementById('hs-theme-base')).not.toBeNull()
    expect(root.style.getPropertyValue('--brand-black')).toBe('#2e3440')
    expect(root.style.getPropertyValue('--brand-white')).toBe('#d8dee9')
  })

  test('no mirror = no var (the stylesheet is the default theme)', () => {
    expect(brand(boot())).toEqual([])
  })

  for (const [why, mirror] of [
    ['a name that is not --brand-*', { '--evil': '#ffffff' }],
    ['a value that is not #rrggbb', { '--brand-black': 'url(//x)' }],
    ['a short hex', { '--brand-black': '#fff' }],
    [
      'more than 64 keys',
      Object.fromEntries(
        Array.from({ length: 65 }, (_, i) => [`--brand-k${'a'.repeat(1)}${'b'.repeat(i + 1)}`, '#000000']),
      ),
    ],
    ['json that is not an object of vars', '"nope"'],
    ['json that does not parse', '{oops'],
  ]) {
    test(`ignores a mirror with ${why}, all of it`, () => {
      expect(brand(boot(mirror))).toEqual([])
    })
  }

  test('one bad entry drops the whole mirror, never half a theme', () => {
    expect(brand(boot({ '--brand-black': '#2e3440', '--brand-white': 'red' }))).toEqual([])
  })
})

describe('theme-boot on the extension pages', () => {
  function page(stored) {
    win = makeIterable(new Window({ url: 'https://x.invalid/popup.html' }))
    let listener
    const chrome = {
      storage: {
        local: { get: (_k, cb) => cb({ hs_theme_vars: stored }) },
        onChanged: { addListener: (fn) => (listener = fn) },
      },
    }
    new Function('document', 'globalThis', BOOT)(win.document, { chrome })
    return {
      root: win.document.documentElement,
      change: (v, area = 'local') => listener({ hs_theme_vars: { newValue: v } }, area),
    }
  }

  test('wears the stored vars, follows a change, and a removal clears them', () => {
    const { root, change } = page({ '--brand-black': '#1e1e2e' })
    expect(root.style.getPropertyValue('--brand-black')).toBe('#1e1e2e')
    change({ '--brand-black': '#002b36' })
    expect(root.style.getPropertyValue('--brand-black')).toBe('#002b36')
    change(undefined)
    expect(brand(root)).toEqual([])
  })

  test('a change in another storage area is not ours', () => {
    const { root, change } = page(undefined)
    change({ '--brand-black': '#002b36' }, 'sync')
    expect(brand(root)).toEqual([])
  })

  test('writes the base palette when nothing did, once, and never over an inline copy', () => {
    const { root } = page(undefined)
    const base = win.document.querySelectorAll('#hs-theme-base')
    expect(base.length).toBe(1)
    expect(base[0].textContent).toBe('__HS_THEME_BASE__') // build.js writes the palette in
    expect(root.style.length).toBe(0)
    const again = makeIterable(new Window({ url: 'https://x.invalid/popup.html' }))
    const mine = again.document.createElement('style')
    mine.id = 'hs-theme-base'
    again.document.head.appendChild(mine)
    new Function('document', 'globalThis', BOOT)(again.document, { chrome: undefined })
    expect(again.document.querySelectorAll('#hs-theme-base').length).toBe(1)
    again.close()
  })

  test('takes off only the vars it put on: a theme change never touches --brand-row-pad-y', () => {
    const { root, change } = page({ '--brand-black': '#1e1e2e' })
    root.style.setProperty('--brand-row-pad-y', '3px')
    change({ '--brand-black': '#002b36' })
    change(undefined)
    expect(brand(root)).toEqual(['--brand-row-pad-y'])
  })

  test('a bad stored value wears nothing', () => {
    const { root } = page({ '--brand-black': 'expression(1)' })
    expect(brand(root)).toEqual([])
  })
})
