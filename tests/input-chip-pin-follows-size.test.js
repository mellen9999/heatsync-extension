// "typed an emote and it turned skinnier than native": hsSnapEmoteBox pins a box chip's width in px
// at the height it had; the picture is `width:auto` at --hs-emote-size, so a chip left pinned after
// the size changed (or after a blocked square placeholder gave way to the picture) was squeezed
// into the old width. Measured in chromium: 32px pin at size 64 drew 32x64 for a 32x32 emote.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const fn = (text, head) => {
  const i = text.indexOf(head)
  if (i < 0) throw new Error(`missing ${head}`)
  return text.slice(i, text.indexOf('\n}\n', i))
}

describe('a chip pin follows the picture', () => {
  test('a size change measures every chip in the box again', () => {
    const body = fn(src('main-overlay.js'), 'function applyEmoteSize()')
    expect(body).toMatch(/img\.hs-input-emote[\s\S]*hsSnapEmoteBox/)
  })

  test('a bare chip is measured unpinned, so a stale pin heals', () => {
    const body = fn(src('emote-rungs.js'), 'function hsEmoteBoxWidth')
    expect(body).toMatch(/box === img[\s\S]*style\.width = ''[\s\S]*offsetWidth[\s\S]*style\.width = pin/)
  })
})
