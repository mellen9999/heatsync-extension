// A youtube watch page scrolls (the description sits under the player). Wheeling the chat list down
// while it tails, which is its resting state, chained to the page behind it and moved the whole
// player up by the page's 68px (real page, 12-27, 1.7.231 too). The list holds its own wheel.

import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', '03-overlay-container.css'), 'utf8')

test('the chat list does not chain its wheel to the page', () => {
  const at = css.indexOf('    #hs-mc-messages {')
  expect(at).toBeGreaterThan(-1)
  const rule = css.slice(at, css.indexOf('}', at))
  expect(rule).toMatch(/overflow-y:\s*auto/)
  expect(rule).toMatch(/overscroll-behavior-y:\s*contain/)
})
