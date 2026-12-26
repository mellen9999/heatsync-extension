import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// the + that opens a new tab reads white, not the idle tabs' gray (his call, 12-26); hover still inverts it
const CSS = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', '02-tab-bar.css'), 'utf8')

test('the new-tab + is white at rest', () => {
  const rule = CSS.match(/\.hs-mc-tab\[data-tab="add"\]\s*\{([^}]*)\}/)?.[1] || ''
  expect(rule).toMatch(/color:\s*var\(--hs-fg\)\s*!important/)
})

// a + sits on the math axis, below the line's middle: the line is lifted 1px and the box keeps the
// other tabs' height (2px + 2px padding there, 1.25px + 2.75px here). measured at 100/125/150/200% scale: centred within a device pixel
test('the new-tab + is lifted 1px inside a box the same height as the other tabs', () => {
  const rule = CSS.match(/\.hs-mc-tab\[data-tab="add"\]\s*\{([^}]*)\}/)?.[1] || ''
  expect(rule).toMatch(/padding:\s*1\.25px 10px 2\.75px\s*!important/)
  expect(rule).toMatch(/font-size:\s*20px\s*!important/)
  expect(rule).toMatch(/line-height:\s*13px\s*!important/)
})
