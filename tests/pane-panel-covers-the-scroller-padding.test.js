// A pane panel (follows, saved, mod suite, blocked terms) is sticky inside #hs-mc-messages, which has 6px of
// padding. Stuck at `top: 0` it sat 6px below the pane's edge, and the bottom of the oldest chat row showed
// through the strip above the panel's title. It reaches over that padding now.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = (f) =>
  readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rule = (src, sel) => {
  const i = src.indexOf(`${sel} {`)
  expect(i).toBeGreaterThan(-1)
  return src.slice(i, src.indexOf('}', i))
}

describe('the pane panel', () => {
  test('reaches over the scroller padding at the top and the bottom', () => {
    const pad = /padding:\s*(\d+)px/.exec(rule(css('03-overlay-container.css'), '#hs-mc-messages'))
    expect(pad).not.toBeNull()
    const panel = rule(css('12-profile-card.css'), '#hs-mc-messages > .hs-pane-panel')
    expect(panel).toMatch(new RegExp(`top:\\s*-${pad[1]}px`))
    expect(panel).toMatch(new RegExp(`height:\\s*calc\\(100% \\+ ${Number(pad[1]) * 2}px\\)`))
    expect(panel).toMatch(new RegExp(`margin-block:\\s*-${pad[1]}px`))
  })
})
