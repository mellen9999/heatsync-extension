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
    expect(body).toMatch(/box === img\) img\.style\.width = ''/)
  })
})

// the profile card's log draws emotes at 24px; snapped there, a width of ~28 was cached under the url the
// 32px chat row reads, and the next row of that emote was pinned 28 wide: its animated strip (the box
// minus 4px) drew squeezed until the picture loaded. Measured: 24x32 strip for a 32x32 emote.
describe('a width learned at another height never reaches the chat row cache', () => {
  test('the snap leaves the card log out', () => {
    const body = fn(src('emotes.js'), 'function hsSnapEmoteBox')
    expect(body).toMatch(/closest\('\.hs-emote-big, \.hs-card-log-body'\)/)
  })
})
