import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The browser keeps :hover on the element the pointer last sat on after the window loses focus,
// so a tab under a resting pointer stayed white beside the active tab: two tabs read as selected
// (seen on twitch with mentions + a channel tab). The panel drops hover on blur and takes it back
// on the next pointer move. Measured live: after blur the hovered mentions tab went white -> black.
const dir = join(import.meta.dir, '..', 'src', 'multichat')
const OVERLAY = readFileSync(join(dir, 'main-overlay.js'), 'utf8')
const TABS_CSS = readFileSync(join(dir, 'styles', '02-tab-bar.css'), 'utf8')
const UNIVERSAL_CSS = readFileSync(join(dir, 'styles', '17-platform-position.css'), 'utf8')

const selectorsOf = (css) =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('}')
    .map((block) => block.split('{')[0])
    .flatMap((sel) => sel.split(/,(?![^(]*\))/))
    .map((s) => s.trim())
    .filter(Boolean)

describe('a tab under a resting pointer is not a second selected tab once the window loses focus', () => {
  test('window blur and the pointer leaving the page turn panel hover off; a pointer move turns it back on', () => {
    const start = OVERLAY.indexOf('let _hoverOff = false')
    expect(start).toBeGreaterThan(-1)
    const body = OVERLAY.slice(start, OVERLAY.indexOf('function createTabBar()', start))
    expect(body).toMatch(/box\.classList\.add\('hs-hover-off'\)/)
    expect(body).toMatch(/window\.addEventListener\('blur', hoverOff/)
    expect(body).toMatch(/documentElement\.addEventListener\('mouseleave', hoverOff/)
    expect(body).toMatch(/'pointermove',[\s\S]*if \(!_hoverOff\) return[\s\S]*classList\.remove\('hs-hover-off'\)/)
  })

  test('the class is only set while the pointer is on the panel: setting it restyles every element under the panel', () => {
    const start = OVERLAY.indexOf('function hoverOff()')
    const fn = OVERLAY.slice(start, OVERLAY.indexOf('\n}\n', start))
    expect(fn).toContain("matches(':hover')")
    expect(fn.indexOf("matches(':hover')")).toBeLessThan(fn.indexOf('classList.add'))
    expect(fn.indexOf("matches(':hover')")).toBeLessThan(fn.indexOf('_hoverOff = true'))
  })

  test('with the pointer off the panel hoverOff touches nothing; on it, the class goes on, once', () => {
    const start = OVERLAY.indexOf('function hoverOff()')
    const src = OVERLAY.slice(start, OVERLAY.indexOf('\n}\n', start) + 2)
    const run = (hovered, already) => {
      const adds = []
      const box = { matches: (q) => q === ':hover' && hovered, classList: { add: (c) => adds.push(c) } }
      const make = new Function('document', `let _hoverOff = ${already}\n${src}\nreturn [hoverOff, () => _hoverOff]`)
      const [hoverOff, flag] = make({ getElementById: () => box })
      hoverOff()
      hoverOff()
      return { adds, flag: flag() }
    }
    expect(run(false, false)).toEqual({ adds: [], flag: false })
    expect(run(true, false)).toEqual({ adds: ['hs-hover-off'], flag: true })
    expect(run(true, true)).toEqual({ adds: [], flag: true })
  })

  test('every tab hover that changes the look is off while the panel has hs-hover-off', () => {
    const hovers = selectorsOf(TABS_CSS).filter(
      (s) => /\.hs-mc-tab\b/.test(s) && /:hover(?!\))/.test(s.replace(/:not\([^)]*:hover\)/g, '')),
    )
    expect(hovers.length).toBeGreaterThan(5)
    // the active tab looks the same hovered or not, so it needs no gate
    for (const s of hovers.filter((x) => !/\.active:hover/.test(x))) expect(s).toContain('hs-hover-off')
  })

  test('the panel-wide hover invert is gated too, keyboard focus is not', () => {
    const sels = selectorsOf(UNIVERSAL_CSS).filter((s) => s.startsWith('#hs-mc-container'))
    const hover = sels.filter((s) => s.includes(':hover') && !s.includes(':not(:hover)'))
    expect(hover.length).toBeGreaterThan(3)
    for (const s of hover) expect(s.startsWith('#hs-mc-container:where(:not(.hs-hover-off))')).toBe(true)
    const focus = sels.filter((s) => s.includes(':focus-visible'))
    expect(focus.length).toBeGreaterThan(0)
    for (const s of focus) expect(s).not.toContain('hs-hover-off')
  })
})
