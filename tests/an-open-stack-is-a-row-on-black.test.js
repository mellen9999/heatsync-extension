// Right-click on a zero-width stack opens it in place. It drew a tall one-per-row column on a WHITE fill
// (mellen, 12-21): the closed stack's width is pinned inline by hsSnapEmoteBox (one cell wide), the open
// box is a wrapping flex row, and a row held to one layer's width wraps after every layer; the fill was a
// grey (#808080) the palette pass turned into var(--hs-border), which is the foreground, white. The site's
// popout is a row on black with a 1px white line. scripts/render-emote-stack-open.ts measures it in a real
// browser (a 336px panel, emote base, emoji base, mid-line, an eight-layer nest); this pins the two rules.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const CSS = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', '10-emotes.css'), 'utf8')
const rule = (sel) => {
  const at = CSS.indexOf(`${sel} {`)
  if (at === -1) throw new Error(`rule not found: ${sel}`)
  return CSS.slice(at, CSS.indexOf('}', at))
}

describe('an open stack', () => {
  test('lets go of the width the closed stack was pinned to (the sheet beats the inline pin only with !important)', () => {
    expect(rule('.hs-mc-emote-stack.expanded')).toMatch(/width:\s*auto\s*!important/)
  })

  test('is black with a 1px white line, never a white fill', () => {
    const after = rule('.hs-mc-emote-stack.expanded .hs-mc-emote-stack-emotes::after')
    expect(after).toMatch(/background:\s*var\(--hs-bg\)/)
    expect(after).toMatch(/border:\s*1px solid var\(--hs-fg\)/)
    expect(after).not.toMatch(/--hs-border/)
  })

  test('the closed stack still pins its width inline, so the lock above is load-bearing', () => {
    const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'emotes.js'), 'utf8')
    expect(src).toContain('it.box.style.width = px')
  })
})
