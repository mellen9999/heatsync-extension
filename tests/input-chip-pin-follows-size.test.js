// "typed an emote and it turned skinnier than native": hsSnapEmoteBox pins a box chip's width in px
// at the height it had; the picture is `width:auto` at --hs-emote-size, so a chip left pinned after
// the size changed (or after a blocked square placeholder gave way to the picture) was squeezed
// into the old width. Measured in chromium: 32px pin at size 64 drew 32x64 for a 32x32 emote.
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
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
    expect(body).toMatch(/closest\('\.hs-emote-big, \.hs-card-log-body, /)
  })
})

// the class, held: every css rule that sizes a chat emote at a height other than a row's, under a container,
// names that container in the snap's skip rule, so a new small or big emote surface cannot quietly teach the
// chat rows a width again. A rule that does this and is not listed here fails the scan below.
describe('every off-row emote surface is skipped by the snap', () => {
  const css = readdirSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles'))
    .filter((f) => f.endsWith('.css'))
    .map((f) =>
      readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', f), 'utf8').replace(
        /\/\*[\s\S]*?\*\//g,
        '',
      ),
    )
    .join('\n')
  const skip = /closest\('([^']*hs-emote-big[^']*)'\)/.exec(fn(src('emotes.js'), 'function hsSnapEmoteBox'))?.[1] || ''
  // `<container> ... img.hs-mc-emote ... { height: <fixed> !important }`: a fixed height on a chat emote
  const found = new Set()
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/\bheight:\s*[^;]*!important/.test(m[2]) || /var\(--hs-emote-size/.test(m[2])) continue
    for (const sel of m[1].split(',')) {
      if (!/(^|[\s>])(img\.)?hs-mc-emote\b|img\.hs-mc-emote\b|\.hs-mc-emote-wrapper[^,]*\bimg\b/.test(sel)) continue
      const box = /(\.hs-(?:card-log-body|mc-gigantified|emote-big))\b/.exec(sel)?.[1]
      found.add(box || sel.trim())
    }
  }
  test('the scan finds the surfaces we know', () => {
    expect([...found].sort()).toEqual(['.hs-card-log-body', '.hs-emote-big', '.hs-mc-gigantified'])
  })
  test('each is in the skip rule', () => {
    for (const box of found) expect(skip).toContain(box)
  })
})
