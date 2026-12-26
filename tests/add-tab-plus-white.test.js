import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// the + that opens a new tab reads white, not the idle tabs' gray (his call, 12-26); hover still inverts it
const CSS = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', '02-tab-bar.css'), 'utf8')

test('the new-tab + is white at rest', () => {
  const rule = CSS.match(/\.hs-mc-tab\[data-tab="add"\]\s*\{([^}]*)\}/)?.[1] || ''
  expect(rule).toMatch(/color:\s*var\(--hs-fg\)\s*!important/)
})
