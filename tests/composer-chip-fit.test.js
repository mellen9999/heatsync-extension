/**
 * A modified chip keeps room for the box it paints (src/multichat/composer-chip-fit.js).
 * `LICK w!` painted twice as wide over a box laid out at its old size: past the composer's edge,
 * over the caret. Geometry itself is proved in a real browser (scripts/render/composer-chip.ts);
 * here the arithmetic, every modifier word at the start, middle and end of a line, and the wiring.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as mods from '../src/lib/modifiers.js'

Object.assign(globalThis, mods)
const ROOT = join(import.meta.dir, '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const SRC = read('src/multichat/composer-chip-fit.js')
const { hsChipPaintBox, hsFitChip, HS_CHIP_GAP } = new Function(
  `${SRC}; return { hsChipPaintBox, hsFitChip, HS_CHIP_GAP }`,
)()

function chip(words, parent = {}) {
  const style = new Map()
  const { mods: m, hue } = mods.hsModClassify(words)
  return {
    parentElement: { classList: { contains: () => !!parent.stack } },
    dataset: { hsMods: m.join(','), ...(hue != null ? { hsHue: String(hue) } : {}) },
    style: {
      getPropertyValue: (k) => style.get(k) || '',
      setProperty: (k, v) => style.set(k, v),
      removeProperty: (k) => style.delete(k),
    },
    style_: style,
  }
}
const num = (s) => Number.parseFloat(s)

describe('the box a chip paints', () => {
  test('wide doubles the width about the centre', () => {
    expect(hsChipPaintBox(96, 32, 2, 1, 0)).toEqual({ w: 192, h: 32 })
  })
  test('a quarter turn swaps the extents, then scales', () => {
    const b = hsChipPaintBox(96, 32, 2, 1, -90)
    expect(Math.round(b.w)).toBe(64)
    expect(Math.round(b.h)).toBe(96)
  })
})

describe('every modifier word: the margin box is the painted box, inside the composer', () => {
  const WORDS = [
    'w!',
    'h!',
    'v!',
    'z!',
    'c!',
    'p!',
    'l!',
    'r!',
    's!',
    'x!',
    'y!',
    'ffzWide',
    'ffzTall',
    'ffzX',
    'w!h!',
    'w!w!w!',
    'l!w!',
    'r!ffzTall',
    'ffzTallffzTall',
  ]
  const MAX = 238 - 2 * HS_CHIP_GAP
  for (const [w, h] of [
    [96, 32],
    [32, 32],
    [16, 32],
    [192, 32],
  ]) {
    for (const word of WORDS) {
      test(`${w}x${h} ${word}`, () => {
        const img = chip(word)
        hsFitChip(img, w, h, MAX)
        const fx = hsModComposeAll(img.dataset.hsMods.split(',').filter(Boolean), null)
        if (fx.sx === 1 && fx.sy === 1 && !fx.rotate) return
        const t = img.style_.get('transform')
        // a pure turn writes no scale at all
        const m = /scale\((-?[\d.]+), (-?[\d.]+)\)/.exec(t) || [0, 1, 1]
        const paint = hsChipPaintBox(w, h, num(m[1]), num(m[2]), fx.rotate)
        const [my, mx] = (img.style_.get('margin') || `0px ${HS_CHIP_GAP}px`).split(' ').map(num)
        // what the line holds: the layout box plus its margins, less the base gap
        const held = { w: w + 2 * (mx - HS_CHIP_GAP), h: h + 2 * my }
        expect(paint.w).toBeLessThanOrEqual(MAX + 1e-6)
        expect(held.w).toBeGreaterThanOrEqual(paint.w - 1e-6)
        expect(held.h).toBeGreaterThanOrEqual(paint.h - 1e-6)
      })
    }
  }
  test('LICK w! in a 238px box: 96 -> 192 painted, 48px each side', () => {
    const img = chip('w!')
    hsFitChip(img, 96, 32, MAX)
    expect(img.style_.get('margin')).toBe(`0px ${HS_CHIP_GAP + 48}px`)
  })
  test('a picture too wide to double shrinks in proportion and still fits', () => {
    const img = chip('w!')
    hsFitChip(img, 192, 32, MAX)
    const s = num(/scale\(([\d.]+)/.exec(img.style_.get('transform'))[1])
    expect(s).toBeGreaterThan(1)
    expect(192 * s).toBeLessThanOrEqual(MAX + 1e-6)
  })
  test('a flip has no overhang: no margin of its own', () => {
    const img = chip('h!')
    hsFitChip(img, 96, 32, MAX)
    expect(img.style_.has('margin')).toBe(false)
  })
  test('inside a stack the cell has no gap', () => {
    const img = chip('w!', { stack: true })
    hsFitChip(img, 96, 32, MAX)
    expect(img.style_.get('margin')).toBe('0px 48px')
  })
  test('widening the box again gives the original scale back', () => {
    const img = chip('w!')
    hsFitChip(img, 192, 32, MAX)
    hsFitChip(img, 192, 32, 1000)
    expect(img.style_.get('transform')).toContain('scale(2, 1)')
  })
})

describe('wiring', () => {
  test('the gap is the stylesheet chip margin', () => {
    expect(read('src/multichat/styles/11-input-composer.css')).toContain(`margin: 0 ${HS_CHIP_GAP}px;`)
  })
  test('the file is built, and the scan, the snap and the box resize all fit', () => {
    expect(read('build.js')).toContain("'composer-chip-fit.js'")
    expect(read('src/multichat/input.js')).toContain('if (appliedAny) hsFitComposerChips(input)')
    expect(read('src/multichat/input.js')).toContain('hsFitComposerChips(input)))')
    expect(read('src/multichat/emotes.js')).toContain('if (fitBox) hsFitComposerChips(fitBox)')
  })
})
