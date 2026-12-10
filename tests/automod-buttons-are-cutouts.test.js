import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', '08-message-rows.css'), 'utf8')
const rule = (sel) => {
  const esc = sel.replace(/[.[\]"=]/g, '\\$&')
  return [...css.matchAll(new RegExp(`${esc}\\s*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join(';')
}

test('allow / deny are black cutouts with no outline, the word in its meaning colour', () => {
  const b = rule('.hs-mc-automod-btn')
  expect(b).toMatch(/border:\s*0/)
  expect(b).toMatch(/background:\s*var\(--hs-bg\)/)
  expect(b).toMatch(/color:\s*var\(--hs-ok\)/)
  expect(rule('.hs-mc-automod-deny')).toMatch(/color:\s*var\(--hs-danger\)/)
})

test('hover, focus and press invert to white with black text', () => {
  const m = css.match(
    /\.hs-mc-automod-btn:hover,\s*\.hs-mc-automod-btn:active,\s*\.hs-mc-automod-btn:focus-visible\s*\{([^}]*)\}/,
  )
  expect(m).not.toBeNull()
  expect(m[1]).toMatch(/background:\s*var\(--hs-fg\)/)
  expect(m[1]).toMatch(/color:\s*var\(--hs-bg\)/)
})

test('the reason chip and the failed word are cutouts, not outlines or red on red', () => {
  expect(rule('.hs-mc-automod-chip')).not.toMatch(/border:\s*1px/)
  expect(rule('.hs-mc-automod-status.hs-mc-automod-err')).toMatch(/background:\s*var\(--hs-bg\)/)
})

test('a finger gets a 32px button', () => {
  expect(css).toMatch(/@media \(pointer: coarse\) \{ \.hs-mc-automod-btn \{ min-height: 32px/)
})
