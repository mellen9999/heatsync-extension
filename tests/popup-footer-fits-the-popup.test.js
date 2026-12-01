// The toolbar popup is 300px wide. Its four footer links (site, privacy, errors, feedback) were one flex row
// with `flex: 1`: their text is ~410px, so the row ran 20px past the popup (a sideways scrollbar) and the privacy link
// wrapped to four lines. They sit in a two-column grid now, two rows.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(join(import.meta.dir, '..', 'chrome', 'popup.html'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rule = (sel) => {
  const i = css.indexOf(`${sel} {`)
  expect(i).toBeGreaterThan(-1)
  return css.slice(i, css.indexOf('}', i))
}

describe('the popup footer', () => {
  test('is a two-column grid, not one row of four', () => {
    expect(rule('.footer')).toMatch(/display:\s*grid/)
    expect(rule('.footer')).toMatch(/grid-template-columns:\s*1fr 1fr/)
  })
  test('a link may shrink below its text so a column cannot push the popup wider', () => {
    expect(rule('.footer a')).toMatch(/min-width:\s*0/)
  })
})
