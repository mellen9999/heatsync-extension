/**
 * A filled row (the olive went-live / switched-to line, the red line aimed at you) draws its logo, badges and name where a
 * plain chat line does: logo, 2px, badge, 2px, name. The black cutout behind the name (and the badges a notice row keeps
 * inside it) had 4px of left pad on top of the logo's 2px, a strip of fill between the logo and the first badge. Its left pad is
 * 2px and it starts 2px early. The real layout is measured in scripts/render-notice-gap.ts (nightly); the rule is held here.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = (f) => readFileSync(join(import.meta.dir, '../src/multichat/styles', f), 'utf8')

test('the cutout on a filled row starts 2px early and pads 2px, on the row itself only', () => {
  const slots = css('21-site-slots.css')
  const at = slots.indexOf(':is(.hs-filled, .hs-row-mention) > .hs-name-cut {')
  expect(at).toBeGreaterThan(-1)
  const body = slots.slice(at, slots.indexOf('}', at))
  expect(body).toContain('margin-left: -2px')
  expect(body).toContain('padding-left: 2px')
})

test('the shared mirror keeps its 4px pad, and the logo leaves the 2px the cutout starts over', () => {
  expect(css('21-brand-rows.css')).toContain('padding: 0 var(--brand-cut-pad-x);')
  const logos = readFileSync(join(import.meta.dir, '../src/lib/palette.js'), 'utf8')
  expect(logos).toContain(
    "const LOGO_STYLE = 'display:inline-flex;align-items:center;vertical-align:middle;margin-right:2px;",
  )
})
