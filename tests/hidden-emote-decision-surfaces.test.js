import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { cwHiddenCat } from '../src/lib/emote-cw.js'

// A flagged emote the viewer's filters hide must not put its image on screen
// anywhere: not in chat (cw stub), and not in the picker / composer chip /
// tab-complete either — a border around a visible image is still the image.
const SRC = readFileSync(new URL('../src/multichat/emotes.js', import.meta.url), 'utf8')
const a = SRC.indexOf('const hsCwSetting')
const d = SRC.indexOf('// "Why does this name not draw in THIS tab?"')
const make = (settings) =>
  new Function('getSetting', 'cwHiddenCat', `${SRC.slice(a, d)}; return hsEmoteHiddenForViewer`)(
    (k) => settings[k],
    cwHiddenCat,
  )

describe('hsEmoteHiddenForViewer', () => {
  test('channel emote flagged sexual is hidden while the toggle is off', () => {
    expect(make({ viewer_show_sexual: false })({ nsfw: true })).toBe('sexual')
  })
  test('own-inventory category is hidden by its own toggle', () => {
    expect(make({ viewer_show_gore: false })({ cwCats: ['gore'] })).toBe('gore')
  })
  test('shown once the viewer opted in', () => {
    expect(make({ viewer_show_sexual: true })({ nsfw: true })).toBe('')
  })
  test('a toggle never read (undefined) hides: only true opts in', () => {
    expect(make({})({ nsfw: true })).toBe('sexual')
    expect(make({})({ cwCats: ['drugs'] })).toBe('drugs')
  })
  test('a category no toggle covers is hidden even with every toggle on', () => {
    const all = { viewer_show_sexual: true, viewer_show_gore: true, viewer_show_weapon: true }
    expect(make(all)({ cwCats: ['csam'] })).toBe('csam')
  })
  test('unflagged emotes are never hidden', () => {
    expect(make({ viewer_show_sexual: false })({})).toBe('')
  })
  test('the picker and chip builders ask the same question', () => {
    expect(
      /function emoteImgHtml[\s\S]*?hsEmoteHiddenForViewer\(emote\)\n\s*if \(hiddenCat\) return _hsCwBoxHtml/.test(SRC),
    ).toBe(true)
    expect(/function createInputEmoteImg[\s\S]*?hsEmoteHiddenForViewer\(emote\)\) return null/.test(SRC)).toBe(true)
  })
})
