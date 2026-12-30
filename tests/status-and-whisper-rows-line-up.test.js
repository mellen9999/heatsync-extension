/**
 * The youtube status row and the inline whisper row start where every other chat row does (6px in, 4px out, the
 * desktop app's edge), not 10px / 8px; and "you" in a whisper is the whisper's cyan like the terminal's and the
 * desktop app's, never white.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', f), 'utf8')
const rule = (text, selector) => {
  const at = text.indexOf(selector)
  return at < 0 ? '' : text.slice(at, text.indexOf('}', at))
}

test('every row kind a chat shows shares one left edge', () => {
  const slots = css('21-site-slots.css')
  const edge = rule(slots, '#hs-mc-container .hs-mc-msg,')
  for (const sel of [
    '#hs-mc-container .hs-mc-msg',
    '#hs-mc-container .hs-filled',
    '#hs-mc-container .hs-mc-empty[data-hs-yt-status]',
    '#hs-mc-container .hs-mc-feed-inline.hs-mc-moment-inline',
    '#hs-mc-container .hs-mc-feed-inline.hs-mc-dm-inline',
  ])
    expect(edge, sel).toContain(sel)
  expect(edge).toContain('padding-inline: 6px 4px')
})

test('"you" in a whisper row is the whisper cyan', () => {
  const you = rule(css('02-tab-bar.css'), '.hs-whisper-you {')
  expect(you).toContain('color: var(--hs-reply)')
  expect(you).not.toContain('var(--hs-fg)')
})
