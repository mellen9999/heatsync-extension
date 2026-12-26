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
    expect(body).toMatch(/getElementById\('hs-mc-container'\)\?\.classList\.add\('hs-hover-off'\)/)
    expect(body).toMatch(/window\.addEventListener\('blur', hoverOff/)
    expect(body).toMatch(/documentElement\.addEventListener\('mouseleave', hoverOff/)
    expect(body).toMatch(/'pointermove',[\s\S]*if \(!_hoverOff\) return[\s\S]*classList\.remove\('hs-hover-off'\)/)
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
