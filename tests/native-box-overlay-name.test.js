/**
 * The native twitch box draws an emote span named `name0` over the emote before it (the overlay stacking
 * preview). An emote REALLY named `test0` is standalone (the law: the literal name wins), and a name nothing in
 * the cache knows is "not known yet", never an overlay: guessing from the last character pulled a real `test0`
 * back over the emote before it, so it drew as nothing. The overlay reading needs the base to be known, the
 * same condition the chat row draws by (isZeroWidthEmote).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { hsModBind } from '../src/content/native-emote-law.js'
import * as mods from '../src/lib/modifiers.js'

globalThis.hsModClassify = mods.hsModClassify
globalThis.hsModSide = mods.hsModSide

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'content.js'), 'utf8')
const cut = (from, to) => {
  const a = SRC.indexOf(from)
  const b = SRC.indexOf(to, a)
  if (a === -1 || b === -1) throw new Error(`carve markers not found: ${from}`)
  return SRC.slice(a, b)
}
const SETS = cut('  const HS_KNOWN_OVERLAY_NAMES', '  function applyInputModifiersToAllEditors')
const ZW = cut('  function isZeroWidthEmote(', '  // Post-process message to stack overlay emotes')

const make = (names, extra = {}, marked = '') => {
  const all = new Map(names.map((n) => [n, { name: n, ...extra[n] }]))
  const document = { getElementById: () => ({ dataset: { overlayNames: marked } }) }
  return new Function('cachedAllEmotes', 'document', `${ZW}\n${SETS}\nreturn _hsIsLikelyOverlayName`)(all, document)
}

describe('the native box reads a word as an overlay by the law, not by its last character', () => {
  test('a real test0 beside a real test is standalone', () => {
    expect(make(['test', 'test0'])('test0')).toBe(false)
  })
  test('a real test0 with no test is standalone', () => {
    expect(make(['test0'])('test0')).toBe(false)
  })
  test('test0 that nothing has cached yet, with no test known, is not an overlay', () => {
    expect(make([])('test0')).toBe(false)
    expect(make(['Kappa'])('test0')).toBe(false)
  })
  test('test0 not cached while test is: the overlay reading of test (no emote has that exact name)', () => {
    expect(make(['test'])('test0')).toBe(true)
  })
  test('a real zero-width test0 is an overlay by its own flag', () => {
    expect(make(['test0'], { test0: { zeroWidth: true } })('test0')).toBe(true)
  })
  test('an overlay only the catalog has, which the hook completed and marked, is an overlay with its base uncached', () => {
    expect(make([], {}, 'Zork0 other0')('Zork0')).toBe(true)
    expect(make([], {}, 'other0')('Zork0')).toBe(false)
  })
  test('a real cached test0 stays standalone even if a name was marked', () => {
    expect(make(['test0'], {}, 'test0')('test0')).toBe(false)
  })
  test('the known overlay names stay overlays', () => {
    expect(make([])('RainTime')).toBe(true)
  })
})

// the chat row (replaceEmotesWithStacking, the real function and the real isZeroWidthEmote): what a line holding a real
// `test0` draws, and as what
const RS = SRC.indexOf('  function replaceEmotesWithStacking(')
const RE = SRC.indexOf('\n  }\n', RS)
const doc = new Window().document
const emoteEl = (emote, isOverlay) => {
  const el = doc.createElement('span')
  el.className = `heatsync-emote-wrapper${isOverlay ? ' heatsync-overlay' : ''}`
  el.dataset.name = emote.name
  return el
}
const draw = () =>
  new Function(
    'document',
    '_uiPrefs',
    'HS_WS_SPLIT',
    'UNICODE_EMOJI_RE',
    'EMOJI_BY_NAME',
    'hsModBind',
    'hsModClassify',
    'hsModComposeTransform',
    'hsModComposeFilter',
    'isZeroWidthEmote',
    'generateEmoteElement',
    't',
    'hsXify',
    'signal',
    'log',
    'requestAnimationFrame',
    `// the hidden-emote stub reads (native-cw-hidden-stub.test.js covers them)
  const nativeCwStubs = new Map()
  let rowCwStubs = null
  const cwStubNode = () => null
  ${ZW}\n${SRC.slice(RS, RE + 4)}\nreturn replaceEmotesWithStacking`,
  )(
    doc,
    { emoteModifiers: true },
    /(\s+)/,
    /^$/,
    new Map(),
    hsModBind,
    mods.hsModClassify,
    mods.hsModComposeTransform,
    mods.hsModComposeFilter,
    null,
    emoteEl,
    (k) => k,
    () => {},
    undefined,
    () => {},
    () => {},
  )
const line = (text, names) => {
  const all = new Map(names.map((n) => [n, { name: n }]))
  const el = doc.createElement('span')
  el.textContent = text
  doc.body.appendChild(el)
  draw()(el, all)
  const out = [...el.querySelectorAll('.heatsync-emote-wrapper')].map(
    (e) => `${e.dataset.name}${e.classList.contains('heatsync-overlay') ? '+' : ''}`,
  )
  el.remove()
  return out
}
describe('a chat line holding a real test0 beside a real test', () => {
  const room = ['test', 'test0']
  test('test0 alone is test0', () => expect(line('test0', room)).toEqual(['test0']))
  test('test test0 draws both, test0 standalone', () => expect(line('test test0', room)).toEqual(['test', 'test0']))
  test('Kappa test0 draws both, test0 standalone', () =>
    expect(line('Kappa test0', [...room, 'Kappa'])).toEqual(['Kappa', 'test0']))
  test('before the cache has test0 the word reads as the overlay of test (the law: nothing is named so yet)', () => {
    expect(line('Kappa test0', ['test', 'Kappa'])).toEqual(['Kappa', 'test+'])
  })
})

// the hook's side: completing a catalog-only overlay writes its name on the bridge, a real emote or a plain one does not
describe('the hook marks a catalog-only overlay it completed', () => {
  const HOOK = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'autocomplete-hook.js'), 'utf8')
  const a = HOOK.indexOf('  const _remoteCompletions = new Map()')
  const b = HOOK.indexOf('  function flushRemoteCompletionsOnSend')
  const make2 = () => {
    const bridge = { dataset: {} }
    const document = { getElementById: () => bridge }
    const track = new Function('document', `${HOOK.slice(a, b)}\nreturn trackRemoteCompletion`)(document)
    return { bridge, track }
  }
  const m = (name, zeroWidth) => ({
    name,
    url: 'https://cdn.7tv.app/emote/x/1x.webp',
    remote: true,
    source: '7tv',
    zeroWidth,
  })
  test('a zero-width catalog completion is marked, once, newest last', () => {
    const { bridge, track } = make2()
    track(m('Zork0', true))
    track(m('Mog0', true))
    track(m('Zork0', true))
    expect(bridge.dataset.overlayNames).toBe('Mog0 Zork0')
  })
  test('a plain catalog emote is not marked', () => {
    const { bridge, track } = make2()
    track(m('test0', false))
    expect(bridge.dataset.overlayNames).toBeUndefined()
  })
})
