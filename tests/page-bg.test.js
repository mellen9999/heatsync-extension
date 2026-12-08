/**
 * hs_page_bg: the chat shows the host page's own background instead of black (page-bg.js, 30-page-bg.css).
 * Off by default and per browser; on wears html.hs-page-bg live (no reload); a light host keeps black.
 */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SETTINGS } from '../src/lib/settings-schema.js'
import { mainSource } from './main-src.js'

const BORROWED_DOC = Object.getOwnPropertyDescriptor(globalThis, 'document')
afterAll(() => {
  if (BORROWED_DOC) Object.defineProperty(globalThis, 'document', BORROWED_DOC)
  else delete globalThis.document
})

const ROOT = join(import.meta.dir, '..')
const EN = JSON.parse(readFileSync(join(ROOT, 'src', '_locales', 'en', 'messages.json'), 'utf8'))

let settings
let root
let body
let container

/** A node with a parent chain, a class list and a computed background. */
function node(bg, parent = null, cls = []) {
  const classes = new Set(cls)
  return {
    parentElement: parent,
    bg,
    classList: {
      toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    },
  }
}

function page(hostBg) {
  root = node('rgba(0, 0, 0, 0)')
  body = node(hostBg, root)
  container = node('rgb(0, 0, 0)', body)
  globalThis.document = {
    documentElement: root,
    body,
    getElementById: (id) => (id === 'hs-mc-container' ? container : null),
  }
}

beforeEach(() => {
  settings = {}
  globalThis.getSetting = (k) => settings[k]
  globalThis.getComputedStyle = (n) => ({ backgroundColor: n.bg })
  globalThis.MutationObserver = undefined
  page('rgb(14, 14, 16)')
})

const { hsApplyPageBg, hsBgLuma, hsHostIsDark } = await import(`../src/multichat/page-bg.js?t=${Date.now()}`)

describe('page background setting', () => {
  test('a local bool, off by default, applied live and on load, with copy', () => {
    const def = SETTINGS.find((d) => d.key === 'hs_page_bg')
    expect(def.type).toBe('bool')
    expect(def.default).toBe(false)
    expect(def.scope).toBe('local')
    expect(def.control).toBe('pill')
    expect(def.apply).toBe('pageBg')
    expect(def.applyOnLoad).toBe(true)
    expect(EN[def.labelKey].message).toBe('page background')
    expect(EN[def.tipKey].message).toContain('instead of black')
    expect(mainSource()).toMatch(/pageBg: \(v\) => hsApplyPageBg\(v\)/)
  })

  test('on over a dark host wears the class, off removes it, no reload', () => {
    settings.hs_page_bg = true
    hsApplyPageBg(true)
    expect(root.classList.contains('hs-page-bg')).toBe(true)
    settings.hs_page_bg = false
    hsApplyPageBg(false)
    expect(root.classList.contains('hs-page-bg')).toBe(false)
  })

  test('a light host falls back to black: no class', () => {
    page('rgb(247, 247, 248)')
    settings.hs_page_bg = true
    hsApplyPageBg(true)
    expect(root.classList.contains('hs-page-bg')).toBe(false)
  })

  test('a host that paints nothing is the browser white: light', () => {
    page('rgba(0, 0, 0, 0)')
    expect(hsHostIsDark()).toBe(false)
  })

  test('our own hidden-native wrappers are skipped when measuring', () => {
    page('rgb(24, 24, 27)')
    const hidden = node('rgb(0, 0, 0)', body, ['hs-native-hidden'])
    container.parentElement = hidden
    expect(hsHostIsDark()).toBe(true)
    body.bg = 'rgb(255, 255, 255)'
    expect(hsHostIsDark()).toBe(false)
  })

  test('colour parsing: opaque and slash-alpha forms, transparent paints nothing', () => {
    expect(hsBgLuma('rgb(0, 0, 0)')).toBe(0)
    expect(hsBgLuma('rgb(255 255 255 / 1)')).toBeCloseTo(1, 5)
    expect(hsBgLuma('rgba(0, 0, 0, 0)')).toBe(-1)
    expect(hsBgLuma('transparent')).toBe(-1)
  })

  test('the stylesheet clears only the chat surfaces, never menus or filled rows', () => {
    const css = readFileSync(join(ROOT, 'src/multichat/styles/30-page-bg.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const id of ['#hs-mc-overlay', '#hs-mc-messages', '#hs-mc-tabbar', '#hs-mc-inputbar', '#hs-mc-input']) {
      expect(css).toContain(`html.hs-page-bg ${id}`)
    }
    expect(css).toContain('background: transparent !important')
    expect(css).not.toMatch(/menu|popover|card|picker|tooltip|notif/)
    expect(css).not.toMatch(/#[0-9a-f]{3,6}\b/i)
  })
})
