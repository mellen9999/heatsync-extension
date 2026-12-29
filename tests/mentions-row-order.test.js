/**
 * A line in the mentions tab reads like the terminal's: time, platform chip, channel, badges, name: text.
 * The channel used to come after the name ("18:26[T]Piplupwollipnl_kripp: ...") and read as part of it.
 * The row template is carved from source and its parts must run in that order, for a said line and a /me line.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const MSGS = readFileSync(new URL('../src/multichat/main-messages.js', import.meta.url), 'utf8')
const bodies = MSGS.split('\n').filter((l) => l.includes('${tsHtml}${systemLine}${platformBadge}'))

const ORDER = [
  '${tsHtml}',
  '${platformBadge}',
  '${channelSpan}',
  '${badges}',
  '${userLink}',
  '<span class="hs-mc-text"',
]

test('both row templates (said, /me) are found', () => {
  expect(bodies).toHaveLength(2)
})

for (const [i, body] of bodies.entries()) {
  test(`template ${i + 1} runs time, chip, channel, badges, name, words`, () => {
    const at = ORDER.map((p) => body.indexOf(p))
    expect(at.every((n) => n >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })
  test(`template ${i + 1} draws the channel once, before the name`, () => {
    expect(body.split('${channelSpan}')).toHaveLength(2)
  })
}

test('the channel sits left of what follows it, not right of what precedes it', () => {
  const css = readFileSync(new URL('../src/multichat/styles/09-tooltips-menus.css', import.meta.url), 'utf8')
  const rule = css.slice(css.indexOf('.hs-mc-channel {'), css.indexOf('}', css.indexOf('.hs-mc-channel {')))
  expect(rule).toContain('margin-right: 4px')
  expect(rule).not.toContain('margin-left')
})
