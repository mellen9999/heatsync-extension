// A live youtube page carries a "Live chat / open panel" card under the player. While our panel is
// up the native chat frame is hidden, and the card's button does nothing then, so it is hidden with
// the frame. The rule was keyed on data-hs-hidden, a marker only the mount sets, and since 11-17 the
// mount stands down under hs-offline (the state every youtube page boots in): on a live page the
// marker never came and the card stood on every stream (real pages, 12-27, 1.7.231 too). The card
// now rides the frame's own hide rule, so the two cannot disagree.

import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(
  join(import.meta.dir, '..', 'src', 'multichat', 'styles', '17-platform-position.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '')
const lines = css.split('\n').map((l) => l.trim())
const line = (subject) => lines.find((l) => l.endsWith(`${subject},`) || l.endsWith(`${subject} {`))

test('the live-chat card goes with the frame, under every gate the frame hide has', () => {
  const frame = line('ytd-live-chat-frame#chat')
  const card = line('#teaser-carousel')
  expect(card).toBeTruthy()
  expect(card).not.toContain('data-hs-hidden')
  const gates = frame.match(/:not\([.\w-]+\)/g)
  expect(gates).toContain(':not(.hs-offline)')
  for (const g of gates) expect(card).toContain(g)
  expect(card).toContain(':has(#hs-mc-container)')
  expect(lines.indexOf(frame)).toBeLessThan(lines.indexOf(card)) // the same list, the frame's first
})
