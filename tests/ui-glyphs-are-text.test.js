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
}
const ALLOW_CHARS = { '🔥': 'the heat flame: the product mark, it has no text form' }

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

function badIn(text, filter) {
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
    for (const m of line.matchAll(BAD))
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
      const hits = badIn(readFileSync(p, 'utf8'), true)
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
  test('every exception names its reason', () => {
    for (const r of [...Object.values(ALLOW_FILES), ...Object.values(ALLOW_CHARS)]) expect(r.length).toBeGreaterThan(10)
  })
})
