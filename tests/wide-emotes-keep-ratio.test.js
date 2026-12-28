// a wide emote keeps its real ratio on every surface: a thumb slot fixes the HEIGHT and lets the
// width follow (never a square box that letterboxes a 3:1 emote to a sliver). Reads the real rules.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..', 'src')
const read = (f) => readFileSync(join(SRC, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const FILES = {
  'multichat/styles/11-input-composer.css': ['.hs-mc-emote-preview'],
  'multichat/styles/10-emotes.css': ['.hs-mc-emote', '.hs-mc-picker-emote'],
  'content/kick-autocomplete-hook.js': ['.hs-ac-img'],
  'content/heatsync-button.js': ['.heatsync-history-thumb', '.hs-discover-thumb', '.heatsync-import-preview img'],
}
const body = (src, sel) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`^\\s*(?:#\\$\\{EMOTE_DROPDOWN_ID\\} )?${esc}\\s*\\{([^}]*)\\}`, 'm').exec(src)
  return m ? m[1] : null
}

describe('wide emotes keep their ratio', () => {
  for (const [file, sels] of Object.entries(FILES)) {
    for (const sel of sels) {
      test(`${sel}`, () => {
        const b = body(read(file), sel)
        expect(b).not.toBeNull()
        expect(b).not.toMatch(/aspect-ratio\s*:\s*1/)
        expect(b).not.toMatch(/object-fit\s*:\s*(fill|cover)/)
        // a fixed width beside a fixed height is the square box that slivers a wide emote
        const w = /(?:^|[;\s])width\s*:\s*([^;]+)/.exec(b)?.[1].trim()
        expect(w === undefined || /^auto/.test(w)).toBe(true)
        expect(b).toMatch(/(?:^|[;\s])height\s*:/)
        // a list slot is clamped, so an absurdly wide file cannot blow out its row
        if (!/hs-mc-emote$|hs-mc-picker-emote/.test(sel)) expect(b).toMatch(/max-width\s*:\s*\d+px/)
      })
    }
  }
})

// a channel's `classic` (7tv 01GBPSCGR00007Q17796BDN5AJ): animated, 41x32 at 1x. At the 32px row it
// is a 45x36 box (2px padding a side). A wrapper pinned to a width learned at another emote size
// (31, say) read back as itself, never healed, and the animated strip's window (the wrapper's box)
// drew it 27x32, squeezed 34%. The pin must be the picture's own width.
import { hsEmoteBoxWidth } from './emote-rungs-src.js'

const box = (w, cls = 'hs-mc-emote-wrapper', data = {}) => ({
  offsetWidth: w,
  classList: { contains: (c) => cls.split(' ').includes(c) },
  dataset: data,
})
describe('a stale pinned box heals to the picture', () => {
  test('wide animated emote: pin 31 reads as the picture 45', () => {
    const wrap = box(31)
    expect(hsEmoteBoxWidth(wrap, { parentElement: wrap, offsetWidth: 45 })).toBe(45)
  })
  test('a picture with no width yet keeps the box width', () => {
    const wrap = box(36)
    expect(hsEmoteBoxWidth(wrap, { parentElement: wrap, offsetWidth: 0 })).toBe(36)
  })
  test('a stack, a modifier scale and a kick crop keep their own box', () => {
    const stack = box(60, 'hs-mc-emote-stack')
    expect(hsEmoteBoxWidth(stack, { parentElement: stack, offsetWidth: 45 })).toBe(60)
    const mod = box(60, 'hs-mc-emote-wrapper', { hsModSx: '2' })
    expect(hsEmoteBoxWidth(mod, { parentElement: mod, offsetWidth: 45 })).toBe(60)
    const crop = box(60, 'hs-mc-emote-wrapper hs-kick-crop')
    expect(hsEmoteBoxWidth(crop, { parentElement: crop, offsetWidth: 45 })).toBe(60)
    const inner = box(60)
    expect(hsEmoteBoxWidth(stack, { parentElement: inner, offsetWidth: 45 })).toBe(60)
  })
})

describe('the row picture draws at its true width, and every load re-snaps', () => {
  test('.hs-mc-emote sets its own width cap (never the host page 100%) and width auto', () => {
    const b = body(read('multichat/styles/10-emotes.css'), '.hs-mc-emote')
    expect(b).toMatch(/max-width\s*:\s*calc\(/)
    expect(b).toMatch(/(?:^|[;\s])width\s*:\s*auto/)
  })
  // 7tv's alphabet-named emote is a 96x1 white line (aspect 96:1). At the row's height with width auto it
  // drew a 3072x32 bar. The picture is fitted inside a box the site's cap wide (3:1, 96 x 32) and never
  // stretched, so the line draws 96x1 and every 3:1-or-narrower emote is unchanged.
  test('a picture too wide for the box is fitted inside it, not stretched to the row height', () => {
    const b = body(read('multichat/styles/10-emotes.css'), '.hs-mc-emote')
    expect(b).toMatch(/object-fit\s*:\s*contain/)
    // the cap is the row's emote size x3, scaled by the same --hs-os and --hs-big as the height
    expect(b).toContain('max-width: calc(var(--hs-emote-size, 32px) * 3 * var(--hs-os, 1) * var(--hs-big, 1));')
  })
  test('the chip snap listener is not once: a swapped src (avif to webp) snaps again', () => {
    const src = readFileSync(join(SRC, 'multichat', 'emotes.js'), 'utf8')
    const fn = src.slice(src.indexOf('function hsAttachInputEmoteSnap'))
    expect(fn.slice(0, 400)).toMatch(/addEventListener\('load', \(\) => hsSnapEmoteBox\(img\)\)/)
  })
})
