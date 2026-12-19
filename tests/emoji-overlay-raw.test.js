/**
 * An emoji glyph with one 0 after it sits ON TOP of the picture before it, exactly like ":name:0".
 *
 * Three readers of the same line, each the real code: the multichat row (processEmotes), the
 * native row on twitch/kick (replaceEmotesWithStacking, carved from the content script) and the
 * composer's wire text (getInputText). Every case is asked of the glyph spelling and of the
 * ":shortcode:" spelling; the two must draw the same, apart from the title the shortcode carries.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { hsModBind } from '../src/content/native-emote-law.js'
import * as mods from '../src/lib/modifiers.js'
import { escapeHtml, unescapeHtml } from '../src/lib/utils.js'
import './emote-rungs-globals.js'

Object.assign(globalThis, mods)
globalThis.escapeHtml = escapeHtml
globalThis.unescapeHtml = unescapeHtml
globalThis.cleanup = { setIntervalIfVisible: () => {}, persistInterval: () => {} }
globalThis.HS_MOD_C_HEX_RE = /^c!#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
globalThis.currentTab = 'chan-a'
globalThis.getCurrentChannel = () => 'chan-a'
globalThis.getLiveChannel = () => 'chan-a'
globalThis.linksEnabled = false
globalThis.getSetting = () => undefined
globalThis.t = (k) => k
globalThis.hsXButtonHtml = () => ''
globalThis.hsModClassify = mods.hsModClassify
globalThis.hsModSide = mods.hsModSide

const { processEmotes, channelEmoteCaches } = await import('../src/multichat/emotes.js')

const EMOJI = new Map([
  ['fire', { emoji: '🔥' }],
  ['globe', { emoji: '🌐' }],
])
const CH = 'chan-emoji-overlay'
const kappa = {
  url: 'https://cdn.7tv.app/emote/kappa/1x.webp',
  source: '7tv',
  state: 'channel',
  zeroWidth: false,
  animated: false,
  width: 32,
  height: 32,
}

// ── the multichat row ───────────────────────────────────────────────────────
function draw(text, { yt = null } = {}) {
  channelEmoteCaches[CH] = new Map([
    ['Kappa', kappa],
    ['Rain', { ...kappa, zeroWidth: true }], // a true zero-width emote
  ])
  globalThis.EMOJI_BY_NAME = EMOJI
  try {
    const line = { read: [], big: false, yt }
    const html = processEmotes(escapeHtml(text), CH, null, null, null, true, null, null, 'twitch', line)
    return { html, read: line.read }
  } finally {
    delete channelEmoteCaches[CH]
    delete globalThis.EMOJI_BY_NAME
  }
}
const noTitles = (html) => html.replace(/ title=":[a-z]+:"/g, '')
// the stack a line drew: each member in order, base first
const members = (html) =>
  [...html.matchAll(/class="(hs-mc-emoji|hs-mc-emote-wrapper)[^"]*"[^>]*>([^<]*)/g)].map((m) => m[2])
const stacked = (html) => html.includes('hs-mc-emote-stack')

describe('the multichat row', () => {
  test('rule 2: a glyph + 0 right after an emoji sits on top of it', () => {
    const { html, read } = draw('🔥 🌐0')
    expect(stacked(html)).toBe(true)
    expect(members(html)).toEqual(['🔥', '🌐'])
    expect(html).not.toContain('0')
    expect(read).toEqual(['emoji', 'overlay'])
  })

  test('rule 2: it sits on top of an emote too', () => {
    const { html, read } = draw('Kappa 🌐0')
    expect(stacked(html)).toBe(true)
    expect(html).toContain('data-emote-name="Kappa"')
    expect(members(html).at(-1)).toBe('🌐')
    expect(read).toEqual(['emote', 'overlay'])
  })

  test('rule 2: more than one space between still stacks, as the shortcode does', () => {
    expect(stacked(draw('🔥   🌐0').html)).toBe(true)
    expect(stacked(draw(':fire:   :globe:0').html)).toBe(true)
  })

  test('rule 2: a stack takes a second overlay', () => {
    const { html, read } = draw('🔥 🌐0 🔥0')
    expect(members(html)).toEqual(['🔥', '🌐', '🔥'])
    expect(read).toEqual(['emoji', 'overlay', 'overlay'])
  })

  test('rule 3: alone, it draws inline as a fresh base without the 0', () => {
    const { html, read } = draw('🌐0')
    expect(html).toBe('<span class="hs-mc-emoji">🌐</span>')
    expect(read).toEqual(['emoji'])
  })

  test('rule 3: after a plain word, it draws inline without the 0', () => {
    const { html, read } = draw('hello 🌐0')
    expect(html).toBe('hello <span class="hs-mc-emoji">🌐</span>')
    expect(read).toEqual(['text', 'emoji'])
  })

  test('rule 3: a word of several emoji reads as several pictures, like the bare word', () => {
    expect(draw('🌐🔥0').read).toEqual(['emoji', 'emoji'])
    expect(draw('🌐🔥').read).toEqual(['emoji', 'emoji'])
  })

  test('rule 3: a base that ended before it is not reached across text', () => {
    const { html, read } = draw('🔥 hello 🌐0')
    expect(stacked(html)).toBe(false)
    expect(read).toEqual(['emoji', 'text', 'emoji'])
  })

  test('rule 3: an overlay marker first, a base after it: nothing to sit on, nothing stacks', () => {
    const { html, read } = draw('🌐0 🔥')
    expect(stacked(html)).toBe(false)
    expect(read).toEqual(['emoji', 'emoji'])
  })

  describe('rule 4: what stays as it was', () => {
    test('the keycap 0️⃣ is never "nothing + 0"', () => {
      const keycap = '0️⃣'
      const { html, read } = draw(keycap)
      expect(html).not.toContain('class="hs-mc-emoji"></span>')
      expect(stacked(html)).toBe(false)
      // one text word, whole: a space inside it (between its variation selector and its combining mark) breaks the keycap
      expect(read).toEqual(['text'])
      expect(html).toBe(keycap)
      const after = draw(`🔥 ${keycap}`)
      expect(after.read).not.toContain('overlay')
      expect(after.html.endsWith(` ${keycap}`)).toBe(true)
    })

    for (const [line, read] of [
      ['🔥00', ['emoji', 'text']],
      ['🔥10', ['emoji', 'text']],
      ['🔥0x', ['emoji', 'text']],
      ['x🔥0', ['text', 'emoji', 'text']],
      ['🔥 🌐00', ['emoji', 'emoji', 'text']],
      ['🔥 🌐 0', ['emoji', 'emoji', 'text']],
      ['🔥 00', ['emoji', 'text']],
      ['🔥 0', ['emoji', 'text']],
    ]) {
      test(`${JSON.stringify(line)} draws as it did`, () => {
        const d = draw(line)
        expect(d.read).toEqual(read)
        expect(stacked(d.html)).toBe(false)
      })
    }

    test('plain digits are not emoji', () => {
      expect(draw('0').read).toEqual(['text'])
      expect(draw('00').read).toEqual(['text'])
      expect(draw('10 0').read).toEqual(['text', 'text'])
      expect(draw('🔥 10').read).toEqual(['emoji', 'text'])
    })

    test('a platform token is never re-read', () => {
      const d = draw('🌐0', { yt: new Set(['🌐0']) })
      expect(d.read).toEqual(['emote'])
      expect(d.html).toBe('🌐0')
    })
  })

  describe('the glyph spelling draws what the shortcode spelling draws', () => {
    for (const [glyph, short] of [
      ['🔥 🌐0', ':fire: :globe:0'],
      ['🌐0', ':globe:0'],
      ['hello 🌐0', 'hello :globe:0'],
      ['🔥 🌐0 🔥0', ':fire: :globe:0 :fire:0'],
      ['🔥 hello 🌐0', ':fire: hello :globe:0'],
    ]) {
      test(`${glyph}  ==  ${short}`, () => {
        const g = draw(glyph)
        const s = draw(short)
        expect(noTitles(s.html)).toBe(g.html)
        expect(g.read).toEqual(s.read)
      })
    }
  })

  test('rule 5: the emote-only rule answers the same for both spellings', () => {
    for (const [glyph, short, size] of [
      ['🔥 🌐0', ':fire: :globe:0', 'big'],
      ['🌐0', ':globe:0', 'big'],
      ['hello 🌐0', 'hello :globe:0', 'normal'],
      ['🔥 🌐0 🔥0', ':fire: :globe:0 :fire:0', 'big'],
    ]) {
      const g = hsEmoteLaw.emoteOnly(draw(glyph).read)
      const s = hsEmoteLaw.emoteOnly(draw(short).read)
      expect(g).toEqual(s)
      expect(g.size).toBe(size)
    }
  })
})

// ── a platform's own emote as the base ──────────────────────────────────────
// a twitch token (resolved from the line's own tags) and a kick [emote:id:name] stack emote overlays
// today, so the emoji overlay stacks there too. A youtube token is text in this pass (its picture is
// drawn by a later one), so nothing stacks on it: emote overlay or emoji overlay.
describe('a platform emote as the base', () => {
  const room = () => {
    channelEmoteCaches[CH] = new Map([
      ['Rain', { ...kappa, zeroWidth: true }],
      ['Boo', kappa],
    ])
    globalThis.EMOJI_BY_NAME = EMOJI
  }
  const drawOn = (text, { tags = null, platform = 'twitch', yt = null } = {}) => {
    room()
    try {
      const line = { read: [], big: false, yt }
      const html = processEmotes(escapeHtml(text), CH, tags, null, null, true, null, null, platform, line)
      return { html, read: line.read }
    } finally {
      delete channelEmoteCaches[CH]
      delete globalThis.EMOJI_BY_NAME
    }
  }
  const twitchTags = new Map([
    ['Kappa', { ...kappa, source: 'twitch', url: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/1.0' }],
  ])

  for (const [kind, base, opts] of [
    ['twitch', 'Kappa', { tags: twitchTags }],
    ['kick', '[emote:123:KEKW]', { platform: 'kick' }],
  ]) {
    describe(`a ${kind} emote`, () => {
      test('takes an emote overlay today (zero-width, and name0)', () => {
        for (const over of ['Rain', 'Boo0']) {
          const d = drawOn(`${base} ${over}`, opts)
          expect(stacked(d.html)).toBe(true)
          expect(d.read).toEqual(['emote', 'overlay'])
        }
      })
      test('takes an emoji overlay too, glyph + 0 and :name:0 alike', () => {
        const g = drawOn(`${base} 🌐0`, opts)
        const s = drawOn(`${base} :globe:0`, opts)
        for (const d of [g, s]) {
          expect(stacked(d.html)).toBe(true)
          expect(d.read).toEqual(['emote', 'overlay'])
        }
        expect(noTitles(s.html)).toBe(g.html)
      })
    })
  }

  test('a youtube token takes no overlay of either kind: it is text in this pass', () => {
    const yt = new Set([':wave:'])
    for (const over of ['Rain', 'Boo0', '🌐0', ':globe:0']) {
      const d = drawOn(`:wave: ${over}`, { platform: 'youtube', yt })
      expect(stacked(d.html)).toBe(false)
      expect(d.read[0]).toBe('emote')
    }
  })
})

// ── the native row on twitch / kick ────────────────────────────────────────
const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'content.js'), 'utf8')
const start = SRC.indexOf('  function replaceEmotesWithStacking(')
const end = SRC.indexOf('\n  }\n', start)
if (start === -1 || end === -1) throw new Error('replaceEmotesWithStacking carve markers not found')
const win = new Window()
const doc = win.document
const nativeEmote = (emote, isOverlay) => {
  const el = doc.createElement('span')
  el.className = `heatsync-emote-wrapper${isOverlay ? ' heatsync-overlay' : ''}`
  el.dataset.name = emote.name
  return el
}
const drawNative = new Function(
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
  ${SRC.slice(start, end + 4)}\nreturn replaceEmotesWithStacking`,
)(
  doc,
  { emoteModifiers: true },
  /(\s+)/,
  /^[\p{Extended_Pictographic}\p{Emoji_Presentation}️‍]+$/u,
  EMOJI,
  hsModBind,
  mods.hsModClassify,
  mods.hsModComposeTransform,
  mods.hsModComposeFilter,
  (name, e, all) => e?.zeroWidth === true || (name.endsWith('0') && !all.has(name)),
  nativeEmote,
  (k) => k,
  () => {},
  undefined,
  () => {},
  () => {},
)
// what the row drew: the stack's members in order ("^" marks an overlay), the leftover words
function native(line) {
  const el = doc.createElement('span')
  el.textContent = line
  doc.body.appendChild(el)
  drawNative(el, new Map([['Kappa', { name: 'Kappa' }]]))
  const drawn = [...el.querySelectorAll('.heatsync-emoji, .heatsync-emote-wrapper')].map(
    (e) => (e.classList.contains('heatsync-overlay') ? '^' : '') + (e.textContent || e.dataset.name),
  )
  const stack = !!el.querySelector('.heatsync-emote-stack')
  for (const e of el.querySelectorAll('.heatsync-emote-stack, .heatsync-emoji, .heatsync-emote-wrapper')) e.remove()
  const text = (el.textContent || '').split(/\s+/).filter(Boolean)
  el.remove()
  return { drawn, stack, text }
}

describe('the native row', () => {
  test('a glyph + 0 sits on top of the emoji before it', () => {
    expect(native('🔥 🌐0')).toEqual({ drawn: ['🔥', '^🌐'], stack: true, text: [] })
  })
  test('and on an emote', () => {
    expect(native('Kappa 🌐0')).toEqual({ drawn: ['Kappa', '^🌐'], stack: true, text: [] })
  })
  test('alone or after a word it draws inline as a base, without the 0', () => {
    expect(native('🌐0')).toEqual({ drawn: ['🌐'], stack: false, text: [] })
    expect(native('hello 🌐0')).toEqual({ drawn: ['🌐'], stack: false, text: ['hello'] })
  })
  test('the glyph spelling draws what the shortcode spelling draws', () => {
    for (const [glyph, short] of [
      ['🔥 🌐0', ':fire: :globe:0'],
      ['🌐0', ':globe:0'],
      ['hello 🌐0', 'hello :globe:0'],
    ])
      expect(native(glyph)).toEqual(native(short))
  })
  test("a host emote's own picture is no base here: an emote overlay and an emoji overlay both draw alone", () => {
    // twitch / kick draw their own emote as a node beside the text this row reads, so the stack loop starts
    // fresh in the text run: the same for a zero-width emote, a name0, and the emoji overlay
    for (const over of ['Rain', 'Boo0', '🌐0', ':globe:0']) {
      const el = doc.createElement('span')
      el.innerHTML = '<img class="chat-image" alt="host"> '
      el.appendChild(doc.createTextNode(over))
      doc.body.appendChild(el)
      drawNative(
        el,
        new Map([
          ['Rain', { name: 'Rain', zeroWidth: true }],
          ['Boo', { name: 'Boo' }],
        ]),
      )
      expect(el.querySelector('.heatsync-emoji, .heatsync-emote-wrapper')).not.toBeNull() // it did draw
      expect(el.querySelector('.heatsync-emote-stack')).toBeNull()
      el.remove()
    }
  })
  test('what is not the marker stays as it was', () => {
    for (const line of ['🔥00', '🔥10', '🔥0x', 'x🔥0', '0', '00']) {
      const d = native(line)
      expect(d.stack).toBe(false)
      expect(d.drawn.some((x) => x.startsWith('^'))).toBe(false)
      expect(d.text).toEqual([line])
    }
    expect(native('0️⃣').drawn).toEqual([])
  })
})

// ── the composer's wire text ───────────────────────────────────────────────
const INPUT = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
function fn(src, name) {
  const s = src.indexOf(`function ${name}(`)
  if (s === -1) throw new Error(`"${name}" not found`)
  return src.slice(s, src.indexOf('\n}', s) + 2)
}
const getInputText = new Function(
  'document',
  'Node',
  'hsModChipText',
  `const wysiwygEnabled = true
const BLOCK_TAGS = new Set(['DIV', 'P', 'LI'])
const oneLine = (s) => s.replace(/\\s*\\n\\s*/g, ' ').trim()
${fn(INPUT, 'getInputText')}
return getInputText`,
)(doc, win.Node, mods.hsModChipText)
const emojiChip = (glyph, name = '') =>
  `<span class="hs-mc-emoji" contenteditable="false"${name ? ` data-emoji-name="${name}"` : ''}>${glyph}</span>`
function wire(html) {
  doc.body.innerHTML = `<div id="hs-mc-input" contenteditable="true">${html}</div>`
  return getInputText()
}

describe('the composer', () => {
  test('a stacked emoji with a shortcode goes out as :name:0, as it always did', () => {
    expect(wire(`<span class="hs-input-stack">${emojiChip('🔥', 'fire')}${emojiChip('🌐', 'globe')}</span>`)).toBe(
      '🔥 :globe:0',
    )
  })
  test('a stacked emoji with no shortcode goes out as the glyph + 0, so it stacks again', () => {
    const out = wire(`<span class="hs-input-stack">${emojiChip('🔥')}${emojiChip('🌐')}</span>`)
    expect(out).toBe('🔥 🌐0')
    expect(stacked(draw(out).html)).toBe(true)
  })
  test('a lone emoji chip is just the glyph', () => {
    expect(wire(emojiChip('🌐'))).toBe('🌐')
  })
  test('a typed glyph + 0 goes out as typed', () => {
    expect(wire('🔥 🌐0')).toBe('🔥 🌐0')
  })
})

// ── copy message ────────────────────────────────────────────────────────────
const { stripWireMarks } = await import('../src/lib/emote-ticket.js')
const MC_ROW_FURNITURE = INPUT.match(/const MC_ROW_FURNITURE =\s*'([^']*)'/)[1]
const extract = new Function(
  'document',
  'MC_ROW_FURNITURE',
  'stripWireMarks',
  `${fn(INPUT, '_extractMcMsgText')}\nreturn _extractMcMsgText`,
)(doc, MC_ROW_FURNITURE, stripWireMarks)
// the line as a copy gives it back, after the real renderer drew it into a row
function copied(line) {
  const row = doc.createElement('div')
  row.innerHTML = `<span class="hs-mc-user">name</span> <span class="hs-mc-text">${draw(line).html}</span>`
  return extract(row)
}

describe('copy message gives the line back as typed', () => {
  test('a stacked emoji keeps its 0, in both spellings', () => {
    expect(copied('🔥 🌐0')).toBe('🔥 🌐0')
    expect(copied(':fire: :globe:0')).toBe('🔥 :globe:0') // the base copies as its glyph, as before
  })
  test('an emoji stacked on an emote keeps its 0', () => {
    expect(copied('Kappa 🌐0')).toBe('Kappa 🌐0')
    expect(copied('Kappa :globe:0')).toBe('Kappa :globe:0')
  })
  test('a base emoji copies as it always did', () => {
    expect(copied('🌐')).toBe('🌐')
    expect(copied(':globe:')).toBe('🌐')
    expect(copied('🔥 hello')).toBe('🔥 hello')
  })
  test('an overlay marker with nothing to sit on drew a base, so it copies as the bare glyph', () => {
    expect(copied('🌐0')).toBe('🌐')
    expect(copied('hello 🌐0')).toBe('hello 🌐')
    expect(copied(':globe:0')).toBe('🌐')
  })
  test('an emote overlay copies exactly as before this change', () => {
    // a zero-width emote and a name0 both copy by their alt: whatever that is today stays
    const zw = copied('Kappa Rain')
    const name0 = copied('Kappa Kappa0')
    expect(zw).toBe('Kappa Rain')
    expect(name0).toBe('Kappa Kappa0') // name0 already keeps its 0
  })
})
