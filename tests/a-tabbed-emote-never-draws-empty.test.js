/**
 * A Tab that lands on an emote whose picture has not arrived holds its square, and shows the emote's name once the
 * picture has kept it waiting a moment (sooner, the name was a flash of text before the emote), never an empty box.
 *
 * "a lot of searched emotes are blank when tabbing thru because they take so long to load": a 7tv search
 * result nobody has fetched yet is a file a slow connection waits on for seconds, and an <img> whose file is
 * still coming is zero wide, so the chip a Tab landed on drew nothing. src/lib/picture-ready.js is the site's
 * stand-in (the name, drawn behind the real src); these are the same pins the site holds on its copy
 * (tests/client/a-tabbed-emote-never-draws-empty.test.js there), so the two cannot drift apart silently, plus
 * the extension's own chip builders going through it. tab-cycle-overlay-transition.test.js runs the Tab step itself.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { scopeSiteModule } from '../scripts/lib/scope-site-module.mjs'

const ROOT = join(import.meta.dir, '..')
const READY = readFileSync(join(ROOT, 'src', 'lib', 'picture-ready.js'), 'utf8')
const EMOTES = readFileSync(join(ROOT, 'src', 'multichat', 'emotes.js'), 'utf8')
const INPUT = readFileSync(join(ROOT, 'src', 'multichat', 'input.js'), 'utf8')
const URL_A = 'https://cdn.7tv.app/emote/E2ESLOW/1x.webp'

/** the module as the bundle runs it, on a happy-dom page whose canvas is a recording stand-in */
function rig() {
  const win = new Window()
  const doc = win.document
  const drawn = []
  const corner = { data: [0, 0, 0, 0] }
  const ctx2d = {
    getImageData: () => corner,
    scale() {},
    fillText: (t) => drawn.push(t),
  }
  const canvas = { getContext: () => ctx2d, toDataURL: () => `data:image/png;base64,${drawn.length}` }
  const document = { createElement: (t) => (t === 'canvas' ? canvas : doc.createElement(t)) }
  // a manual clock: `wait()` runs out the stand-in's wait (STAND_IN_AFTER_MS)
  let timers = []
  const ready = new Function(
    'document',
    'getComputedStyle',
    'setTimeout',
    'clearTimeout',
    `${scopeSiteModule(READY, 'hsPictureReady')}\nreturn hsPictureReady`,
  )(
    document,
    () => ({ color: 'rgb(255, 255, 255)' }),
    (fn) => {
      const t = { fn }
      timers.push(t)
      return t
    },
    (t) => {
      timers = timers.filter((x) => x !== t)
    },
  )
  const wait = () => {
    const due = timers
    timers = []
    for (const t of due) t.fn()
  }
  return { win, doc, drawn, corner, ready, canvas, ctx2d, wait }
}
// an img whose file is still on its way: not complete, nothing decoded
const waiting = (doc, alt) => {
  const img = doc.createElement('img')
  img.alt = alt
  Object.defineProperty(img, 'complete', { get: () => false })
  return img
}

describe('the picture stands in by name until it can paint', () => {
  test('a picture that lands within the wait never shows its name: the box holds a square, then the emote', () => {
    const { doc, drawn, ready, wait } = rig()
    const img = waiting(doc, 'ZanyfrogDance')
    ready.pictureWhenReady(img, URL_A)
    expect(img.dataset.pending).toBe('')
    expect(img.style.backgroundImage, 'no name on the press').toBe('')
    expect(img.style.minWidth, 'an emote square held').toBe('28px')
    img.dispatchEvent(new doc.defaultView.Event('load'))
    wait()
    expect(drawn, 'the name was never drawn').not.toContain('ZanyfrogDance')
    expect(img.style.minWidth).toBe('')
  })

  test('the real source is set at once; past the wait the name is drawn behind it until the picture loads', () => {
    const { doc, drawn, ready, wait } = rig()
    const img = waiting(doc, 'ZanyfrogDance')
    ready.pictureWhenReady(img, URL_A)
    expect(img.getAttribute('src'), 'identity: the src is the real emote from the first frame').toBe(URL_A)
    expect(img.dataset.pending).toBe('')
    wait()
    expect(img.style.backgroundImage, 'the name, as a background: no broken-image glyph').toContain('data:image/png')
    expect(drawn).toContain('ZanyfrogDance')
    expect(Number.parseInt(img.style.minWidth, 10), 'room for the name').toBeGreaterThan(40)
    expect(img.style.objectPosition, "the last step's file is pushed out of the box").toContain('-99999px')
    img.dispatchEvent(new doc.defaultView.Event('load'))
    expect(img.dataset.pending).toBeUndefined()
    expect(img.style.backgroundImage).toBe('')
    expect(img.style.minWidth).toBe('')
  })

  test("a failed file clears the stand-in too, so the caller's retry and fallback run on a plain img", () => {
    const { doc, ready } = rig()
    const img = waiting(doc, 'ZanyfrogDance')
    ready.pictureWhenReady(img, URL_A)
    img.dispatchEvent(new doc.defaultView.Event('error'))
    expect(img.dataset.pending).toBeUndefined()
  })

  test('a cycle step in place swaps the name and the file together', () => {
    const { doc, drawn, ready, wait } = rig()
    const img = waiting(doc, 'First')
    ready.pictureWhenReady(img, URL_A)
    img.alt = 'Second'
    ready.pictureWhenReady(img, 'https://cdn.7tv.app/emote/E2EOTHER/1x.webp')
    wait()
    expect(img.getAttribute('src')).toBe('https://cdn.7tv.app/emote/E2EOTHER/1x.webp')
    expect(drawn.at(-1)).toBe('Second')
  })

  test('a long name is cut, not a long card', () => {
    const { drawn, ready } = rig()
    expect(ready.nameCard('x'.repeat(40), 'white')).toMatch(/^data:image\/png/)
    expect(drawn.at(-1)).toHaveLength(24)
  })
})

describe('a browser that spoofs canvas readback (firefox with resistFingerprinting)', () => {
  test('draws no card (it would be a white box), still reserves the width, and a normal canvas still gets one', () => {
    const { doc, corner, ready, wait } = rig()
    corner.data = [255, 255, 255, 255]
    expect(ready.nameCard('ZanyfrogDance')).toBe('')
    expect(ready.nameCard('Other'), 'asked once per session, not per name').toBe('')
    const img = waiting(doc, 'ZanyfrogDance')
    ready.pictureWhenReady(img, URL_A)
    wait()
    expect(img.style.backgroundImage).toBe('')
    expect(Number.parseInt(img.style.minWidth, 10), 'the gap is still held').toBeGreaterThan(40)
    expect(img.getAttribute('src')).toBe(URL_A)
    ready.forgetCards()
    corner.data = [0, 0, 0, 0]
    expect(ready.nameCard('ZanyfrogDance')).toMatch(/^data:image\/png/)
  })

  test('a readback that throws is spoofed too', () => {
    const { ctx2d, ready } = rig()
    ctx2d.getImageData = () => {
      throw new Error('blocked')
    }
    expect(ready.nameCard('ZanyfrogDance')).toBe('')
  })
})

describe('every chip the box draws goes through it', () => {
  const fn = (src, name) => {
    const start = src.indexOf(`function ${name}(`)
    return src.slice(start, src.indexOf('\n}', start) + 2)
  }

  test('a chip built for a picture not in yet keeps its identity and carries the name', () => {
    const { doc, ready, wait } = rig()
    const real = new Function(
      'document',
      'hsPictureReady',
      'lookupEmoteWithOverlay',
      'hsEmoteHiddenForViewer',
      'boxEmoteSrc',
      'detectEmoteSource',
      'hsChipIs',
      'isViewerEmote',
      'attachInputEmoteErrorRecovery',
      'emoteIsBlocked',
      'lookupEmoteRenderOrder',
      'blockedEmoteNames',
      'markInputEmoteBlocked',
      'hsAttachInputEmoteSnap',
      'lawScopeOf',
      'activeTabEmotePools',
      'emoteCache',
      '_hsEmoteOversize',
      `${fn(EMOTES, 'createInputEmoteImg')}\nreturn createInputEmoteImg`,
    )(
      doc,
      ready,
      () => ({ emote: { name: 'SlowFrog', url: URL_A, source: '7tv' }, isOverlay: false, key: 'SlowFrog' }),
      () => false,
      (e) => e.url,
      () => '7tv',
      () => {},
      () => false,
      () => {},
      () => false,
      () => null,
      new Set(),
      () => {},
      () => {},
      () => '',
      () => [],
      new Map(),
      () => 0,
    )
    // the chip is built detached and not yet loaded
    Object.defineProperty(doc.defaultView.HTMLImageElement.prototype, 'complete', {
      get: () => false,
      configurable: true,
    })
    const chip = real('SlowFrog')
    expect(chip.alt).toBe('SlowFrog')
    expect(chip.dataset.emoteName).toBe('SlowFrog')
    expect(chip.getAttribute('src')).toBe(URL_A)
    expect(chip.dataset.pending).toBe('')
    wait()
    expect(Number.parseInt(chip.style.minWidth, 10)).toBeGreaterThan(40)
  })

  test('the Tab step sets the name before the picture, on a new chip and a reused one, and no step writes src by hand', () => {
    const step = INPUT.slice(INPUT.indexOf('const stepSrc ='), INPUT.indexOf('function placeCaretAfter('))
    expect(step.match(/hsPictureReady\.pictureWhenReady\(/g)).toHaveLength(2)
    expect(step).not.toMatch(/\.src = stepSrc/)
    expect(step).toMatch(/img\.alt = match\.name\n\s*\/\/[^\n]*\n\s*hsPictureReady\.pictureWhenReady\(img, stepSrc\)/)
    expect(step).toMatch(
      /existingEmote\.alt = match\.name\n\s*hsPictureReady\.pictureWhenReady\(existingEmote, stepSrc\)/,
    )
  })

  test('the box chip reads the name from alt, so alt is set before the stand-in is asked', () => {
    const build = fn(EMOTES, 'createInputEmoteImg')
    expect(build.indexOf('img.alt = emoteName')).toBeGreaterThan(-1)
    expect(build.indexOf('img.alt = emoteName')).toBeLessThan(build.indexOf('hsPictureReady.pictureWhenReady('))
    expect(build).not.toMatch(/img\.src = getChatResUrl/)
  })
})
