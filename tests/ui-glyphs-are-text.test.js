// A mark the extension draws itself must be a text glyph, never a colour emoji: a coloured picture is off the
// palette, ignores the row's ink and cannot be inverted on hover. Two ways a mark goes wrong:
//   - a char with default emoji presentation (padlock, cross, magnifier ...): use a text-only char or a word
//   - a char that CAN be an emoji (arrows, play, gear, warning, heart) with no U+FE0E after it: the font
//     stack picks the coloured form (measured in chromium for the warning sign, gear and hook arrow)
// Scans every ui string in src/ and the shipped locale files. Console lines and comments are skipped.
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..', 'src')

// Real exceptions, each with its reason. A file is skipped whole; a char is allowed anywhere.
const ALLOW_FILES = {
  'data/emoji-data.js': 'the emoji dataset: they are the content the picker offers',
  'background/10-kick-yt.js':
    'one fallback alt text of an emote picture (the picture is what shows), not a mark we draw',
  'multichat/emoji-tab.js': 'the emoji picker tab: emoji are what it offers',
  'multichat/name-marks.js':
    "the leaf holds the four heat emoji (spark, warm, hot, blowing up) a hot chatter's badge is, vendored byte for byte from the site (the owner's call, 12-31)",
}
// a line allowed inside one file, with its reason
const ALLOW_LINES = {
  'multichat/tour.js': [
    /TOUR_GLYPH = /,
    'the tour arrow is drawn in Cozette (tour-arrow.test.js pins the four glyphs it has), so the text form is the only one on offer',
  ],
}
const ALLOW_CHARS = {
  '🔥': 'the heat flame: the product mark, it has no text form',
  '🌋': "the chat-is-exploding row leads with the one volcano every heatsync app draws (the owner's call)",
}

// a line that spells out the emoji property is a regex that READS a person's typed emoji (the picker's "is this only
// emoji" test, the space after one), not a mark we draw; its \uFE0F is part of the pattern
const READS_EMOJI = /\\p\{(?:Extended_Pictographic|Emoji_Presentation)\}/

const BAD = /\p{Emoji_Presentation}|\p{Extended_Pictographic}(?!︎)|️/gu
const CONSOLE_ARG = /^\s*[`'"]\s*\p{Extended_Pictographic}/u // ' 🔍 Result element:' — a debug line's prefix

function walk(dir, out = []) {
  for (const f of readdirSync(dir)) {
    if (f.startsWith('.') || f === 'node_modules' || f === '_locales') continue
    const p = join(dir, f)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(js|css)$/.test(f)) out.push(p)
  }
  return out
}

// a mark written as a js escape (✨, a surrogate pair, \\u{1F525}) is the same mark: decode before the scan
const ESCAPE = /\\u\{([0-9a-fA-F]{1,6})\}|\\u([0-9a-fA-F]{4})/g
const decode = (line) => line.replace(ESCAPE, (_, cp, u4) => String.fromCodePoint(parseInt(cp || u4, 16)))

function badIn(text, filter, rel) {
  const found = []
  let block = false
  text.split('\n').forEach((line, i) => {
    if (filter) {
      if (block) {
        if (line.includes('*/')) block = false
        return
      }
      if (/^\s*\/\*/.test(line) && !line.includes('*/')) {
        block = true
        return
      }
      if (
        /^\s*(\/\/|\*|\/\*)/.test(line) ||
        /\bconsole\.\w+|\b(?:log|warn|error)\(/.test(line) ||
        CONSOLE_ARG.test(line)
      )
        return
      line = line.replace(/\s\/\/.*$/, '').replace(/\/\*.*?\*\//g, '')
    }
    if (READS_EMOJI.test(line)) return
    if (rel && ALLOW_LINES[rel]?.[0].test(line)) return
    for (const m of decode(line).matchAll(BAD))
      if (!ALLOW_CHARS[m[0]]) found.push(`${i + 1}: ${m[0]} (U+${m[0].codePointAt(0).toString(16)})`)
  })
  return found
}

describe('every mark the extension draws is a text glyph', () => {
  test('no ui source draws a colour-emoji mark', () => {
    const bad = []
    for (const p of walk(SRC)) {
      const rel = p.slice(SRC.length + 1)
      if (ALLOW_FILES[rel]) continue
      const hits = badIn(readFileSync(p, 'utf8'), true, rel)
      if (hits.length) bad.push(`${rel} ${hits.slice(0, 3).join(', ')}`)
    }
    expect(bad).toEqual([])
  })
  test('no shipped locale string draws a colour-emoji mark', () => {
    const bad = []
    const root = join(SRC, '_locales')
    for (const l of readdirSync(root)) {
      const j = JSON.parse(readFileSync(join(root, l, 'messages.json'), 'utf8'))
      for (const [k, v] of Object.entries(j)) if (badIn(v.message || '', false).length) bad.push(`${l} ${k}`)
    }
    expect(bad).toEqual([])
  })
  test('a mark written as a js escape is the same mark: \\u2728, \\u{1F682} and a surrogate pair are caught, a text-form gear is not', () => {
    expect(badIn("label = '\\u2728 x'", false).length).toBe(1)
    expect(badIn("label = '\\u{1F682}'", false).length).toBe(1)
    expect(badIn("label = '\\ud83d\\ude82'", false).length).toBe(1)
    expect(badIn("label = '\\u2694'", false).length).toBe(1)
    expect(badIn("label = '\\u2699\\ufe0e'", false).length).toBe(0)
  })
  test('every exception names its reason', () => {
    for (const r of [
      ...Object.values(ALLOW_FILES),
      ...Object.values(ALLOW_CHARS),
      ...Object.values(ALLOW_LINES).map((x) => x[1]),
    ])
      expect(r.length).toBeGreaterThan(10)
  })
})
