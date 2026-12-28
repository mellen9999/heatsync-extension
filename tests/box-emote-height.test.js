/** what you type is what is sent: an emote in the box is drawn at the chat row's height, and the box never cuts it. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = (f) =>
  readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const decls = (sheet, sel) => {
  const at = sheet.indexOf(`${sel} {`)
  if (at === -1) throw new Error(`no rule ${sel}`)
  return sheet.slice(at, sheet.indexOf('}', at))
}
const input = css('11-input-composer.css')

test('a chip in the box and an emote in a chat row take their height from the same numbers', () => {
  const chip = decls(input, '#hs-mc-input .hs-input-emote')
  expect(chip).toContain('height: calc(var(--hs-emote-size, 32px) * var(--hs-os, 1));')
  expect(decls(css('10-emotes.css'), '.hs-mc-emote')).toContain(
    'height: calc(var(--hs-emote-size, 32px) * var(--hs-os, 1) * var(--hs-big, 1));',
  )
  expect(chip).toMatch(/vertical-align: round\(nearest, calc\(var\(--hs-mc-base-size, 15px\) \* 0\.33 - /)
})

test('the box is never shorter than a line holding an emote, and its cap follows the emote size', () => {
  expect(decls(input, '#hs-mc-inputbar')).toContain('--hs-box-row: calc(var(--hs-emote-size, 32px) + 4px)')
  const box = decls(input, '#hs-mc-input')
  expect(box).toContain('min-height: var(--hs-box-row)')
  expect(box).toContain('max-height: max(80px, calc(2 * var(--hs-box-row) + 8px))')
  // no later rule shrinks it back (a finger's used to say 32px)
  expect(input).not.toMatch(/#hs-mc-input \{[^}]*min-height:\s*\d/)
})

test('the + and the heatsync button fill the box: squares of its height, the glyphs big against it, hover and press white', () => {
  const both = decls(input, '#hs-mc-attach-btn, #hs-mc-emote-btn')
  expect(both).toContain('width: var(--hs-box-row);')
  expect(both).toContain('height: var(--hs-box-row);')
  expect(decls(input, '#hs-mc-attach-btn:is(:hover, :active), #hs-mc-emote-btn:is(:hover, :active)')).toContain(
    'background: var(--hs-fg);',
  )
  expect(decls(input, '#hs-mc-attach-btn')).toContain(
    'font: 700 calc(var(--hs-box-row) * var(--hs-plus-k, 1.8)) / 1 monospace;',
  )
  expect(decls(input, '#hs-mc-emote-btn img')).toContain('width: calc(var(--hs-box-row) * 7 / 9);')
  // no later rule pins either back to a fixed size
  expect(input).not.toMatch(/#hs-mc-(attach|emote)-btn \{[^}]*width:\s*\d/)
})
