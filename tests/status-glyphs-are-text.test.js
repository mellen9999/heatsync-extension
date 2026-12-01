// Inside the overlay's font stack a bare U+26A0 (warning), U+2699 (gear) and U+21A9 (hook arrow) draw as colour
// emoji pictures (measured in chromium: 155 / 144 / 189 coloured pixels per glyph), off the palette and ignoring
// the row's ink. U+FE0E asks for the text form. Chrome marks must carry it.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (f) =>
  readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8').replace(/^\s*\/\/.*$/gm, '')
const bare = (src, ch) => [...src.matchAll(new RegExp(`${ch}(?!\\ufe0e|\\ufe0f)`, 'g'))].length

describe('status and chrome glyphs ask for the text form', () => {
  test('whisper status marks and the reply hook', () => {
    const s = read('whispers.js')
    expect(bare(s, '⚠')).toBe(0)
    expect(bare(s, '↩')).toBe(0)
  })
  test('the reply bar hook and the tab bar gear, written as escapes', () => {
    const esc = (src, code) => [...src.matchAll(new RegExp(`\\\\u${code}(?!\\\\ufe0e)`, 'g'))].length
    expect(esc(read('input.js'), '21a9')).toBe(0)
    expect(esc(read('main-overlay.js'), '2699')).toBe(0)
    expect(esc(read('main-tabs.js'), '2699')).toBe(0)
  })
  test('the settings gear', () => {
    expect(bare(read('settings-ui.js'), '⚙')).toBe(0)
    expect(bare(read('twitch-api.js'), '⚙')).toBe(0)
  })
})
