// A profile card that could not load (a network blip) shows one "couldn't load - retry" button. The card's
// action cell is `flex: 1 1 auto` for the action bar, so in the failed view it stretched over the whole pane and
// showed as a full-height white slab on hover (measured at 340px). It is one button there.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(
  join(import.meta.dir, '..', 'src', 'multichat', 'styles', '12-profile-card.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '')

describe('the failed card view', () => {
  test("its retry does not take the action cell's flex-grow", () => {
    const i = css.indexOf('#hs-mc-messages > .hs-card-empty .hs-card-action')
    expect(i).toBeGreaterThan(-1)
    const r = css.slice(i, css.indexOf('}', i))
    expect(r).toMatch(/flex:\s*none/)
  })
})
