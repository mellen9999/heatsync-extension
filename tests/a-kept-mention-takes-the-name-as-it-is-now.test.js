/**
 * A line's text is drawn once and kept (m._renderedHtml), so an @mention in it kept the colour and
 * paint its name had on first draw. Every later row built from that line (a tab whose cache was
 * dropped, a re-render) put the old look back: a mention drawn before the tagged chatter's colour or
 * paint was known stayed on the palette colour with no paint, and one that an in-place update had
 * painted lost it again (ext 1.7.221, "paints keep breaking", @name not in the person's colour).
 * buildMessageDiv now reads what is known at build time, the way it already did for emote states.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { CONTRAST_EPS, UNDERLAY_NAME_MIN_LUM } from '../src/lib/paint-core.js'
import * as PS from '../src/lib/paint-spec.js'
import { escapeHtml } from '../src/lib/utils.js'

const SPEC = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', 'hs-paint-diorama-solid-amber.json'), 'utf8'))
const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-messages.js'), 'utf8')
function sliceFn(name) {
  const s = SRC.indexOf(`function ${name}(`)
  if (s === -1) throw new Error(`function not found: ${name}`)
  return SRC.slice(s, SRC.indexOf('\n}\n', s) + 3)
}

let P
let doc
// every global this file sets, put back as it was (absent stays absent), so a leaked document does not
// change what other files see when the suite runs in one process
const saved = new Map()
const setGlobal = (k, v) => {
  if (!saved.has(k)) saved.set(k, Object.hasOwn(globalThis, k) ? { v: globalThis[k] } : null)
  globalThis[k] = v
}
beforeEach(async () => {
  const win = new Window()
  doc = win.document
  for (const [k, v] of Object.entries({
    document: doc,
    window: win,
    escapeHtml,
    UNDERLAY_NAME_MIN_LUM,
    CONTRAST_EPS,
    compilePaintCss: PS.compilePaintCss,
    hashPaintSpec: PS.hashPaintSpec,
    paintNeedsSpans: PS.paintNeedsSpans,
    paintMarkupMode: PS.paintMarkupMode,
    paintNameHtmlFor: PS.paintNameHtmlFor,
    NAME_BOX_CLASS: PS.NAME_BOX_CLASS,
    paintPhaseNow: PS.paintPhaseNow,
    cleanup: { setTimeout: () => 0, setPageTimeout: () => 0, raf: () => 0 },
    log: () => {},
  }))
    setGlobal(k, v)
  P = await import('../src/multichat/paints.js')
})
afterEach(() => {
  for (const [k, was] of saved) {
    if (was) globalThis[k] = was.v
    else delete globalThis[k]
  }
  saved.clear()
  for (const g of Object.keys(globalThis)) if (g.startsWith('__hs')) delete globalThis[g]
})

function setup({ colours = new Map(), uids = new Map(), stv = () => '' } = {}) {
  const root = doc.createElement('div')
  const fn = new Function(
    'knownColors',
    'knownUserIds',
    'userKey',
    '_hsUserIdCache',
    '_hsUserColorCache',
    'hasResolvedHsPaint',
    'applyHsPaintToElement',
    'clearHsPaintFromElement',
    'hsPaintLeftCache',
    'queuePaintLookup',
    'getMcPaintStyle',
    'sanitizeColor',
    `${sliceFn('reconcileMentionNames')}\nreturn reconcileMentionNames`,
  )(
    colours,
    uids,
    (lower, platform) => `${platform}:${lower}`,
    new Map(),
    new Map(),
    P.hasResolvedHsPaint,
    P.applyHsPaintToElement,
    P.clearHsPaintFromElement,
    P.hsPaintLeftCache,
    () => {},
    stv,
    (c) => c,
  )
  const mention = (name, extra = '') => {
    root.insertAdjacentHTML(
      'beforeend',
      `<a class="hs-mc-user hs-mc-mention hs-mention" data-username="${name}" data-platform="twitch"${extra} style="color:#a675ff">@${name}</a>`,
    )
    return root.lastElementChild
  }
  return { root, fn, mention }
}

describe('reconcileMentionNames', () => {
  test('a mention drawn before the colour was known takes it now', () => {
    const { root, fn, mention } = setup({ colours: new Map([['ennortix', '#ff4444']]) })
    const a = mention('ennortix')
    fn(root)
    expect(a.style.color).toBe('#ff4444')
  })

  test('a mention drawn before the paint was known takes the paint, and finds the id on the way', () => {
    P.setHsPaintEntry('37005319', SPEC)
    const { root, fn, mention } = setup({ uids: new Map([['twitch:ennortix', '37005319']]) })
    const a = mention('ennortix')
    fn(root)
    expect(a.className).toContain(P.getHsPaintClass('37005319'))
    expect(a.dataset.uid).toBe('37005319')
  })

  test('a mention that still wears a paint its owner no longer has loses it', () => {
    P.setHsPaintEntry('u-gone', SPEC)
    const cls = P.getHsPaintClass('u-gone')
    const { root, fn, mention } = setup({ uids: new Map([['twitch:gone', 'u-gone']]) })
    const a = mention('gone')
    P.applyHsPaintToElement(a, 'u-gone')
    expect(a.className).toContain(cls)
    P.setHsPaintEntry('u-gone', null)
    fn(root)
    expect(a.className).not.toContain('hsp-')
  })

  test('a mention nothing is known about is left as it was drawn', () => {
    const { root, fn, mention } = setup()
    const a = mention('stranger')
    fn(root)
    expect(a.style.color).toBe('#a675ff')
    expect(a.className).not.toContain('hsp-')
  })
})
