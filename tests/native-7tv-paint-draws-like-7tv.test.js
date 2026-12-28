// the native twitch/kick/youtube rows draw a 7TV paint with the one compiler the overlay uses
// (lib/stv-paint-css.js): 7TV hands `function` over as LINEAR_GRADIENT, which the old hand-written
// copy compared against `linear-gradient` and so never painted a gradient at all, and it stretched
// pictures with `cover` where 7TV stretches them 100% 100%
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stvPaintCss } from '../src/lib/stv-paint-css.js'

const ROOT = join(import.meta.dir, '..')

function applier(file) {
  const src = readFileSync(join(ROOT, file), 'utf8')
  const i = src.indexOf('function applyPaintToElement')
  let depth = 0
  let end = src.indexOf('{', i)
  for (let k = end; k < src.length; k++) {
    if (src[k] === '{') depth++
    else if (src[k] === '}' && --depth === 0) {
      end = k + 1
      break
    }
  }
  return new Function('stvPaintCss', `${src.slice(i, end)}; return applyPaintToElement`)(stvPaintCss)
}

const el = () => ({ classList: [], dataset: {}, style: { cssText: 'color: rgb(1, 2, 3);' } })
const GRAVE = {
  function: 'LINEAR_GRADIENT',
  angle: 90,
  repeat: false,
  shadows: [],
  stops: [
    { at: 0, color: 286596351 },
    { at: 0.2, color: 286596351 },
    { at: 0, color: 556613887 },
    { at: 0.4, color: 556613887 },
  ],
}
const PIC = {
  function: 'URL',
  image_url: 'https://cdn.7tv.app/paint/01ABC/layer/01DEF/1x.webp',
  shadows: [{ x_offset: 1, y_offset: 2, radius: 3, color: 255 }],
}

describe('native rows draw a 7TV paint the way 7TV does', () => {
  for (const file of ['src/content/content.js', 'src/content/youtube-content.js']) {
    const apply = applier(file)
    test(`${file}: a gradient arrives as 7TV spells it and paints`, () => {
      const e = el()
      apply(e, GRAVE)
      expect(e.style.cssText).toContain('color: rgb(1, 2, 3)')
      expect(e.style.cssText).toContain('linear-gradient(90deg')
      expect(e.style.cssText).toContain('background-color:currentColor')
      expect(e.dataset.hsPaintApplied).toBe('1')
    })
    test(`${file}: a picture stretches 100% 100%, never cover, with the shadow chain`, () => {
      const e = el()
      apply(e, PIC)
      expect(e.style.cssText).toContain('background-size:100% 100%')
      expect(e.style.cssText).not.toContain('cover')
      expect(e.style.cssText).toContain('drop-shadow(1px 2px 3px')
    })
    test(`${file}: a picture off 7TV's own cdn is not drawn`, () => {
      const e = el()
      apply(e, { ...PIC, image_url: 'https://evil.example/x.webp', shadows: [] })
      expect(e.dataset.hsPaintApplied).toBeUndefined()
    })
    test(`${file}: a flat colour paint is only a colour`, () => {
      const e = el()
      apply(e, { color: 0xff0000ff | 0 })
      expect(e.style.cssText).toContain('color:rgba(255, 0, 0, 1.000)')
      expect(e.dataset.hsPaintApplied).toBeUndefined()
    })
    test(`${file}: a saved heatsync paint is left alone`, () => {
      const e = el()
      e.classList = ['hsp-abc']
      apply(e, GRAVE)
      expect(e.dataset.hsPaintApplied).toBeUndefined()
    })
  }
})
