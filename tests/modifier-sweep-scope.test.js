/**
 * Tab modifier-sweep scope (src/multichat/input.js scanAndApplyModifiersInInput).
 *
 * Regression anchor: "type Z between two emotes, Tab-complete the second —
 * does nothing but erase the Z." Bare letters prefix-resolve to modifier
 * tokens (Z → z! zeroWidth via hsModResolvePrefix's unique-prefix rule), and
 * the sweep ran over the WHOLE input with allowPrefix on every token — so a
 * letter typed as content, sitting after an emote chip, was consumed as a
 * modifier on an unrelated Tab press, and the sweep's early-return meant the
 * completion never ran.
 *
 * Now: bare-letter prefix forms only classify for the token the caret is in
 * or just left (the deliberate "Kappa w → Tab" gesture); distant tokens must
 * be unambiguous (w!, z!, chains, c!hex). Additionally the Tab handler skips
 * the sweep entirely when the caret sits on a completable (>=2 char) word.
 *
 * The sweep is carved from the content-script source and driven with a
 * minimal fake DOM (a pure function inside a non-module content script).
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hsModClassify, hsModSide } from '../src/lib/modifiers.js'

const INPUT_SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
const start = INPUT_SRC.indexOf('function scanAndApplyModifiersInInput(')
const end = INPUT_SRC.indexOf('// Block enforcement for tab-complete/mention candidates')
if (start === -1 || end === -1 || end <= start) throw new Error('scanAndApplyModifiersInInput carve markers not found')
const SWEEP_SRC = INPUT_SRC.slice(start, end)

// --- minimal fake DOM ---
const NodeStub = { ELEMENT_NODE: 1, TEXT_NODE: 3 }
const chip = (name = 'chip') => ({
  nodeType: 1,
  tagName: 'IMG',
  name,
  classList: { contains: (c) => c === 'hs-input-emote' },
})
const text = (s) => ({ nodeType: 3, textContent: s })

// Harness: build the sweep with stubbed collaborators. `applied` collects the
// modifier words consumed so tests can assert exactly what got eaten.
function makeSweep({ caretNode = null, caretOffset = -1 } = {}) {
  const applied = []
  // which chip took each word
  const onto = []
  const caret = { node: caretNode, offset: caretOffset }
  const windowStub = {
    getSelection: () => ({
      rangeCount: caretNode ? 1 : 0,
      getRangeAt: () => ({ collapsed: true, startContainer: caretNode, startOffset: caretOffset }),
      collapse: (node, offset) => Object.assign(caret, { node, offset }),
    }),
  }
  const sweep = new Function(
    'Node',
    'window',
    'hsModClassify',
    'hsModSide',
    'hsModAnchorEl',
    'hsModNextEl',
    'hsModApplyToImg',
    'hsFitComposerChips',
    `${SWEEP_SRC}; return scanAndApplyModifiersInInput`,
  )(
    NodeStub,
    windowStub,
    hsModClassify,
    hsModSide,
    (el) => el, // anchor resolves to the chip itself
    (textNode) => textNode.next || null, // the chip right after this text (makeInput links them)
    (img, _mods, _hue, words) => {
      applied.push(...(words || []))
      for (const w of words || []) onto.push(`${w}>${img.name}`)
    },
    () => {},
  )
  return { sweep, applied, onto, caret }
}

const makeInput = (children) => {
  children.forEach((n, i) => {
    if (n.nodeType === 3 && children[i + 1]?.nodeType === 1) n.next = children[i + 1]
  })
  return { childNodes: children, contains: () => true }
}

describe('modifier sweep — bare letters only consume at the caret', () => {
  test('literal "Z" after a chip, caret on a different word → survives (the bug)', () => {
    const zNode = text(' Z emopl')
    const input = makeInput([chip(), zNode])
    // caret at the end of "emopl"
    const { sweep, applied } = makeSweep({ caretNode: zNode, caretOffset: zNode.textContent.length })
    // caret token is "emopl" (plain) — "Z" must not prefix-resolve
    expect(sweep(input)).toBe(false)
    expect(applied).toEqual([])
    expect(zNode.textContent).toBe(' Z emopl')
  })

  test('"Kappa w" gesture — caret right after the w → consumed (feature intact)', () => {
    const wNode = text(' w')
    const input = makeInput([chip(), wNode])
    const { sweep, applied } = makeSweep({ caretNode: wNode, caretOffset: 2 })
    expect(sweep(input)).toBe(true)
    expect(applied).toEqual(['w!'])
  })

  test('gesture with a trailing space ("w ") still consumes', () => {
    const wNode = text(' w ')
    const input = makeInput([chip(), wNode])
    const { sweep, applied } = makeSweep({ caretNode: wNode, caretOffset: 3 })
    expect(sweep(input)).toBe(true)
    expect(applied).toEqual(['w!'])
  })

  test('bare letter with the caret in a DIFFERENT node → survives', () => {
    const zNode = text(' z')
    const otherNode = text(' hello')
    const input = makeInput([chip(), zNode, chip(), otherNode])
    const { sweep, applied } = makeSweep({ caretNode: otherNode, caretOffset: 6 })
    expect(sweep(input)).toBe(false)
    expect(applied).toEqual([])
    expect(zNode.textContent).toBe(' z')
  })

  test('unambiguous bang form ("z!") consumes anywhere, caret elsewhere', () => {
    const zNode = text(' z!')
    const otherNode = text(' typing')
    const input = makeInput([chip(), zNode, chip(), otherNode])
    const { sweep, applied } = makeSweep({ caretNode: otherNode, caretOffset: 7 })
    expect(sweep(input)).toBe(true)
    expect(applied).toEqual(['z!'])
  })

  test('no selection at all → only unambiguous forms consume', () => {
    // z! sits directly against the chip (it consumes); the bare "w" after it is
    // content with no caret to license the prefix form, so it survives as text.
    const node = text(' z! w ')
    const input = makeInput([chip(), node])
    const { sweep, applied } = makeSweep({})
    expect(sweep(input)).toBe(true)
    expect(applied).toEqual(['z!'])
    expect(node.textContent).toContain('w')
  })
})

describe('modifier sweep — a modifier attaches to the emote it touches', () => {
  test('a plain word between the emote and the token breaks the anchor', () => {
    const node = text(' lol w! ')
    const input = makeInput([chip(), node])
    const { sweep, applied } = makeSweep({})
    expect(sweep(input)).toBe(false)
    expect(applied).toEqual([])
    expect(node.textContent).toBe(' lol w! ')
  })

  test('tokens that directly follow the emote still chain', () => {
    const node = text(' w! h! ')
    const input = makeInput([chip(), node])
    const { sweep, applied } = makeSweep({})
    expect(sweep(input)).toBe(true)
    expect(applied).toEqual(['w!', 'h!'])
  })
})

// The row renderer's rule (lib/modifiers.js hsModSide; shared/emote-mods.vectors.json): a
// betterttv-shaped word changes the emote after it. The sweep only ever reached back, so
// `w! Kappa` drew a plain Kappa in the box and a wide one in chat.
describe('modifier sweep — the box binds by the rule the rows are drawn by', () => {
  test("a word typed before a chip is that chip's", () => {
    const node = text('w! ')
    const input = makeInput([node, chip('Kappa')])
    const { sweep, onto } = makeSweep({})
    expect(sweep(input)).toBe(true)
    expect(onto).toEqual(['w!>Kappa'])
    expect(node.textContent.trim()).toBe('')
  })

  test('between two chips a betterttv word takes the next, a frankerfacez word the last', () => {
    const { sweep, onto } = makeSweep({})
    expect(sweep(makeInput([chip('Kappa'), text(' w! '), chip('Keepo')]))).toBe(true)
    expect(sweep(makeInput([chip('Kappa'), text(' ffzX '), chip('Keepo')]))).toBe(true)
    expect(onto).toEqual(['w!>Keepo', 'ffzX>Kappa'])
  })

  test('with no chip before it a frankerfacez word falls ahead; with none after, a betterttv word falls back', () => {
    const { sweep, onto } = makeSweep({})
    sweep(makeInput([text('ffzX '), chip('Kappa')]))
    sweep(makeInput([chip('Kappa'), text(' w! ')]))
    expect(onto).toEqual(['ffzX>Kappa', 'w!>Kappa'])
  })

  test('never ahead over text, and the text is left as typed', () => {
    const node = text('w! lol ')
    const { sweep, onto } = makeSweep({})
    expect(sweep(makeInput([node, chip('Kappa')]))).toBe(false)
    expect(onto).toEqual([])
    expect(node.textContent).toBe('w! lol ')
  })

  test('a bare letter resolved at the caret only reaches back: typing a word before a chip eats nothing', () => {
    const node = text('w')
    const { sweep, onto } = makeSweep({ caretNode: node, caretOffset: 1 })
    expect(sweep(makeInput([node, chip('Kappa')]))).toBe(false)
    expect(onto).toEqual([])
    expect(node.textContent).toBe('w')
  })
})

// The same sweep runs on every change of the box (input.js, the 'input' listener), settled:
// a finished word is taken at once, the word still being written is not, and a bare
// letter is a letter.
describe('modifier sweep — settled, as you type', () => {
  test('a finished word beside a chip is taken', () => {
    const node = text(' w! ')
    const { sweep, onto } = makeSweep({ caretNode: node, caretOffset: 4 })
    expect(sweep(makeInput([chip('Kappa'), node]), { settled: true })).toBe(true)
    expect(onto).toEqual(['w!>Kappa'])
  })

  test('the word the caret is still in is left alone', () => {
    const node = text(' w!')
    const { sweep, onto } = makeSweep({ caretNode: node, caretOffset: 3 })
    expect(sweep(makeInput([chip('Kappa'), node]), { settled: true })).toBe(false)
    expect(onto).toEqual([])
    expect(node.textContent).toBe(' w!')
  })

  test('a bare letter after a chip is a letter, not its shorthand', () => {
    const node = text(' w ')
    const { sweep, onto } = makeSweep({ caretNode: node, caretOffset: 3 })
    expect(sweep(makeInput([chip('Kappa'), node]), { settled: true })).toBe(false)
    expect(onto).toEqual([])
    expect(node.textContent).toBe(' w ')
  })

  test('the caret keeps its place in the text that is left', () => {
    const node = text('w! hello')
    // caret at the end of "hello": the word before the chip... is over text, stays
    const a = makeSweep({ caretNode: node, caretOffset: 8 })
    expect(a.sweep(makeInput([node, chip('Kappa')]), { settled: true })).toBe(false)
    // `Kappa ffzX hello|`: ffzX goes, the caret stays after hello
    const tail = text(' ffzX hello')
    const b = makeSweep({ caretNode: tail, caretOffset: 11 })
    expect(b.sweep(makeInput([chip('Kappa'), tail]), { settled: true })).toBe(true)
    expect(tail.textContent).toBe(' hello')
    expect(b.caret).toEqual({ node: tail, offset: 6 })
  })
})

describe('hsModClassify contract the sweep relies on', () => {
  test('bare Z prefix-resolves to z! only with allowPrefix', () => {
    expect(hsModClassify('Z', { allowPrefix: true }).kind).toBe('modifier')
    expect(hsModClassify('Z').kind).toBe('plain')
    expect(hsModClassify('Z', { allowPrefix: false }).kind).toBe('plain')
  })

  test('bang forms are modifiers without allowPrefix', () => {
    expect(hsModClassify('z!').kind).toBe('modifier')
    expect(hsModClassify('w!').kind).toBe('modifier')
  })
})

/**
 * The Tab handler's gate on whether the sweep runs at all.
 *
 * Regression: "Kappa w! and tab the w! onto the kappa — used to work". The gate
 * was `getCurrentWord(input).length < 2`, added so Tab on a completable word
 * means "complete THIS word" instead of letting the sweep hijack the press. But
 * `w!` is exactly 2 chars, so the caret word fell on the completion side — and
 * findEmoteMatches refuses modifier tokens outright, so Tab became a dead key.
 * Every longer unambiguous form was swallowed the same way, `ffzLeave` included.
 *
 * A word that classifies as a modifier is never a completable emote name, so
 * letting it through costs no completion intent.
 */
describe('Tab gate — unambiguous modifiers run the sweep at any length', () => {
  // Mirrors the condition in input.js's Tab handler.
  const gateOpens = (word) => word.length < 2 || hsModClassify(word, { allowPrefix: false }).kind === 'modifier'

  test('the reported case: w! opens the gate', () => {
    expect(gateOpens('w!')).toBe(true)
  })

  test('every bang form and ffz effect emote opens it', () => {
    for (const tok of [
      'w!',
      'h!',
      'v!',
      'z!',
      'c!',
      'l!',
      'r!',
      'p!',
      's!',
      'x!',
      'y!',
      'ffzX',
      'ffzY',
      'ffzW',
      'ffzCursed',
      'ffzHyper',
      'ffzRainbow',
      'ffzBounce',
      'ffzJam',
      'ffzSlide',
      'ffzLeave',
      'ffzArrive',
      'ffzSpin',
    ]) {
      expect(gateOpens(tok)).toBe(true)
    }
  })

  test('chains and c!#hex open it too', () => {
    expect(gateOpens('w!h!')).toBe(true)
    expect(gateOpens('c!#ff8700')).toBe(true)
  })

  test('the bare-letter gesture still opens it (length rule)', () => {
    expect(gateOpens('w')).toBe(true)
    expect(gateOpens('Z')).toBe(true)
  })

  test('completable emote names still WIN the press', () => {
    for (const w of ['Kappa', 'PogChamp', 'emopl', 'wi', 'ffz']) expect(gateOpens(w)).toBe(false)
  })

  test('input.js actually uses this condition', () => {
    expect(INPUT_SRC).toMatch(
      /const _tabWordIsMod = hsModClassify\(_tabWord, \{ allowPrefix: false \}\)\.kind === 'modifier'/,
    )
    expect(INPUT_SRC).toContain('if (!acState.active && (_tabWord.length < 2 || _tabWordIsMod)) {')
  })
})

describe('modifier sweep — typed spacing survives', () => {
  test('only the token and one separator go, not every whitespace run', () => {
    // The composer preserves typed runs; collapsing them rewrote the line
    // somewhere the user was not even looking.
    const node = text(' w!  two   spaces  here')
    const input = makeInput([chip(), node])
    const { sweep, applied } = makeSweep({})
    expect(sweep(input)).toBe(true)
    expect(applied).toEqual(['w!'])
    expect(node.textContent).toBe('  two   spaces  here')
  })

  test('a token with nothing before it takes the separator after it', () => {
    const node = text('w!  rest')
    const input = makeInput([chip(), node])
    const { sweep } = makeSweep({})
    expect(sweep(input)).toBe(true)
    expect(node.textContent).toBe('rest')
  })
})
