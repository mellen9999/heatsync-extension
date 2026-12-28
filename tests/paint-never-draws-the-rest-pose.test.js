/**
 * animatePaints = never means a still name: every effect at its rest pose, nothing running.
 *
 * It used to only PAUSE the animations at their first keyframe, and the first keyframe of a
 * swing is a tilted name, of a pulse a half-faded one. The site's own still setting
 * (showNamePaints 'static') compiles the paint again with no effects and the scene at rest;
 * the overlay's rules do the same, whichever way the switch is flipped.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { compilePaintCss, hashPaintSpec, paintNeedsSpans } from '../src/lib/paint-spec.js'
import * as paints from '../src/multichat/paints.js'

// a name that tilts, fades and breathes while it moves
const SPEC = {
  v: 2,
  base: { type: 'solid', angle: 0, stops: [{ pos: 0, color: '#ffb000' }] },
  glow: null,
  scene: { backdrop: { id: 'graveyard', tint: '#808080', speed: 1 } },
  effects: [
    { id: 'swing', speed: 0.85 },
    { id: 'pulse', speed: 1 },
  ],
}
const hash = hashPaintSpec(SPEC)
const full = () => compilePaintCss(SPEC, `.hsp-${hash}`, { hash })
const still = () => compilePaintCss(SPEC, `.hsp-${hash}`, { hash, static: true })

let nodes
let root

beforeEach(() => {
  nodes = []
  root = { dataset: {} }
  globalThis.cleanup = { setTimeout: () => 0, setPageTimeout: () => 0 }
  globalThis.hashPaintSpec = hashPaintSpec
  globalThis.compilePaintCss = compilePaintCss
  globalThis.paintNeedsSpans = paintNeedsSpans
  globalThis.document = {
    documentElement: root,
    getElementById: () => null,
    querySelectorAll: () => [],
    createElement: () => ({
      setAttribute() {},
      appendChild() {},
      sheet: null,
      textContent: '',
      dataset: {},
      parentNode: null,
    }),
    head: {
      appendChild(node) {
        node.parentNode = this
        nodes.push(node)
        return node
      },
      removeChild(node) {
        node.parentNode = null
      },
    },
  }
})
afterEach(() => {
  paints.clearHsPaintSheet()
  globalThis.cleanup = undefined
  globalThis.hashPaintSpec = undefined
  globalThis.compilePaintCss = undefined
  globalThis.paintNeedsSpans = undefined
  globalThis.document = undefined
})

const rule = () => nodes.find((n) => n.dataset.hsPaint === hash)

describe('a paint with its motion switched off', () => {
  test('the fixture really moves and really rests', () => {
    expect(full()).toContain('@keyframes')
    expect(still()).not.toContain('@keyframes')
    expect(still()).not.toContain('animation')
  })

  test('a paint that arrives while motion is never is compiled still', () => {
    root.dataset.hsPaintAnim = 'never'
    paints.setHsPaintEntry('u1', SPEC)
    expect(rule().textContent).toBe(still())
  })

  test('a paint that arrives while motion is on is compiled moving', () => {
    root.dataset.hsPaintAnim = 'always'
    paints.setHsPaintEntry('u1', SPEC)
    expect(rule().textContent).toBe(full())
  })

  test('flipping the switch redraws the names already on screen, both ways', () => {
    root.dataset.hsPaintAnim = 'always'
    paints.setHsPaintEntry('u1', SPEC)
    const before = rule()
    root.dataset.hsPaintAnim = 'never'
    paints.refreshHsPaintMotion()
    expect(rule()).toBe(before)
    expect(before.textContent).toBe(still())
    root.dataset.hsPaintAnim = 'always'
    paints.refreshHsPaintMotion()
    expect(before.textContent).toBe(full())
  })

  test('a refresh with the switch unchanged leaves every rule alone', () => {
    root.dataset.hsPaintAnim = 'always'
    paints.setHsPaintEntry('u1', SPEC)
    const css = rule().textContent
    let writes = 0
    Object.defineProperty(rule(), 'textContent', { get: () => css, set: () => writes++ })
    paints.refreshHsPaintMotion()
    expect(writes).toBe(0)
  })
})

// the native twitch / kick / youtube rows keep their own sheet in content.js and youtube-content.js:
// each compiles with the same switch and draws the sheet again when it flips
describe('the native rows follow the same switch', () => {
  for (const file of ['src/content/content.js', 'src/content/youtube-content.js']) {
    test(`${file} compiles still under never and watches the switch`, async () => {
      const { readFileSync } = await import('node:fs')
      const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
      expect(src).toMatch(/compilePaintCss\(spec, `\.hsp-\$\{hash\}`, \{ hash, static: \w+\(\) \}\)/)
      expect(src).toContain("attributeFilter: ['data-hs-paint-anim']")
      expect(src).toContain("dataset?.hsPaintAnim === 'never'")
    })
  }
})
