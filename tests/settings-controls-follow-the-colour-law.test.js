// One colour law for the settings controls, the same as the site's settings page: a black cell with a white border
// and white ink; hover, press, keyboard focus and the chosen one are a white plate with black ink; disabled is #808080
// ink on a #444444 border, no fill. Before, the panel's buttons were filled #808080 plates and the popup's button a
// white plate at rest.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '')
const read = (...p) => strip(readFileSync(join(ROOT, ...p), 'utf8'))
const styles = read('src', 'multichat', 'styles', '14-interactive-controls.css')
const law = read('src', 'multichat', 'styles', '28-settings-controls.css')
const popup = read('chrome', 'popup.html')

// the declaration block of the rule whose selector list is exactly `sel`
const rule = (css, sel) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/,\s*/g, ',\\s*')
  const m = new RegExp(`(?:^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`).exec(css)
  return m ? m[1] : null
}
const FAMILY = ['.hs-mc-size-btn', '.hs-mc-set-subtab']

describe('settings buttons rest as a black cell, never a grey plate', () => {
  for (const sel of [...FAMILY, '.hs-mc-set-scope-btn,\n    .hs-mc-pagedefaults-btn']) {
    test(sel.replace(/\s+/g, ' '), () => {
      const b = rule(styles, sel)
      expect(b).not.toBeNull()
      expect(b).toMatch(/background:\s*var\(--hs-bg\)/)
      expect(b).toMatch(/color:\s*var\(--hs-fg\)/)
      expect(b).toMatch(/border:\s*1px solid var\(--hs-fg\)/)
      expect(b).not.toMatch(/--hs-dim|#808080/)
    })
  }
  test('no settings button is filled with the dim grey', () => {
    for (const cls of ['size-btn', 'set-scope-btn', 'pagedefaults-btn', 'set-subtab'])
      expect(styles).not.toMatch(new RegExp(`\\.hs-mc-${cls}\\s*\\{[^}]*background:\\s*var\\(--hs-dim\\)`))
  })
})

describe('hover, press and keyboard focus are the white plate; disabled is dim ink on a zebra border', () => {
  test('every family member has the focus/press plate', () => {
    for (const cls of ['size-btn', 'set-scope-btn', 'pagedefaults-btn', 'set-subtab']) {
      expect(law).toContain(`.hs-mc-${cls}:focus-visible`)
      expect(law).toContain(`.hs-mc-${cls}:active`)
    }
  })
  test('the disabled rule', () => {
    const b = /\.hs-mc-size-btn:disabled,[^{]*\{([^}]*)\}/.exec(law)?.[1]
    expect(law).toContain('.hs-mc-chform :is(button, select):disabled')
    expect(law).toContain('.hs-mc-set-subtab-body :is(button, select):disabled')
    expect(b).toMatch(/background:\s*var\(--hs-bg\)/)
    expect(b).toMatch(/color:\s*var\(--hs-dim\)/)
    expect(b).toMatch(/border:\s*1px solid var\(--hs-zebra\)/)
  })
  test('a settings select is the same cell and a white plate on hover and focus', () => {
    expect(law).toMatch(
      /\.hs-mc-set-subtab-body select\s*,\s*\.hs-mc-locale-select\s*\{[^}]*background:\s*var\(--hs-bg\) !important/,
    )
    expect(law).toMatch(
      /\.hs-mc-set-subtab-body select:hover[\s\S]*?\.hs-mc-locale-select:active\s*\{[^}]*background:\s*var\(--hs-fg\) !important;\s*color:\s*var\(--hs-bg\) !important/,
    )
  })
})

describe('the popup button', () => {
  test('rests as a black cell with a white border', () => {
    const b = /\n\s*\.btn\s*\{([^}]*)\}/.exec(popup)?.[1]
    expect(b).toMatch(/background:\s*var\(--hs-bg\)/)
    expect(b).toMatch(/color:\s*var\(--hs-fg\)/)
    expect(b).toMatch(/border:\s*1px solid var\(--hs-fg\)/)
  })
  test('hover, press and focus are the white plate; disabled is dim', () => {
    expect(popup).toMatch(
      /\.btn:hover,\s*\.btn:active,\s*\.btn:focus-visible[^{]*\{\s*background:\s*var\(--hs-fg\);\s*color:\s*var\(--hs-bg\)/,
    )
    expect(popup).toMatch(
      /\.btn:disabled[^{]*\{[^}]*color:\s*var\(--brand-dim\);\s*border-color:\s*var\(--brand-zebra\)/,
    )
  })
})
