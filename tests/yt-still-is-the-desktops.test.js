// the youtube still in chat is the desktop app's: 320x180 at most, 16:9 kept as the column narrows,
// a small black square with a white edge dead centre (never a plate over the picture), and the box
// holds its height before the picture loads so the chat scroll never jumps
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const CSS = readFileSync(
  join(import.meta.dir, '..', 'src', 'multichat', 'styles', '08-message-rows.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '')
const ruleFor = (selector) => {
  const i = CSS.indexOf(`${selector} {`)
  if (i === -1) throw new Error(`rule not found: ${selector}`)
  return CSS.slice(i, CSS.indexOf('}', i))
}
const CARD = '.hs-mc-media.hs-feed-embed-yt-thumb'

describe('the youtube still in chat is the desktop size and look', () => {
  test('the box is 320 wide at most, never wider than the column, 16:9', () => {
    const r = ruleFor(CARD)
    expect(r).toMatch(/width:\s*min\(320px,\s*100%\)/)
    expect(r).toMatch(/max-width:\s*100%/)
    expect(r).toMatch(/aspect-ratio:\s*16\s*\/\s*9/)
  })

  test('the box owns its height, so the row is full size before the picture loads', () => {
    const r = ruleFor(CARD)
    expect(r).toMatch(/aspect-ratio/)
    expect(r).not.toMatch(/width:\s*max-content/)
    const img = ruleFor(`${CARD} img`)
    expect(img).toMatch(/width:\s*100%/)
    expect(img).toMatch(/height:\s*100%/)
    expect(img).not.toMatch(/max-height:\s*\d+px/)
    expect(CSS).not.toMatch(/yt-thumb img \{[^}]*max-height:\s*72px/)
  })

  test('a short keeps the same 180 height, portrait', () => {
    const r = ruleFor(`${CARD}.hs-yt-portrait`)
    expect(r).toMatch(/width:\s*min\(101px,\s*100%\)/)
    expect(r).toMatch(/aspect-ratio:\s*9\s*\/\s*16/)
  })

  test('the play mark is a small centred square, 48px at most, not a plate over the picture', () => {
    const r = ruleFor(`${CARD} .hs-feed-embed-yt-play`)
    expect(r).toMatch(/top:\s*50%/)
    expect(r).toMatch(/left:\s*50%/)
    expect(r).toMatch(/width:\s*clamp\(12px,[^,]+,\s*48px\)/)
    expect(r).toMatch(/border:\s*1px solid var\(--hs-fg\)/)
    expect(r).toMatch(/background:\s*var\(--hs-bg\)/)
    expect(r).not.toMatch(/inset:\s*0/)
  })

  test('no rounded corners, shadows or gradients on the still', () => {
    const block = [CARD, `${CARD} img`, `${CARD} .hs-feed-embed-yt-play`].map(ruleFor).join('')
    expect(block).not.toMatch(/border-radius|box-shadow|text-shadow|gradient/)
  })
})
