// A feed post's emote_refs carry each ref's content warning (the server attaches `cw_cats`, 7tv's own flag as
// `nsfw`, or sends a `{ cw }` stub in the picture's place). The post's ref pass hands it to the viewer's own toggles,
// so a flagged ref is the labelled box for a viewer who has not opted in. Real code: the ref pass of
// renderFeedContent (social.js), the real gate (emotes.js hsOwnCwHiddenCat over lib/emote-cw.js).
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cwCatsOf, cwHiddenCat } from '../src/lib/emote-cw.js'
import { escapeHtml } from '../src/lib/utils.js'

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const carve = (src, a, b) => {
  const s = src.indexOf(a)
  const e = src.indexOf(b, s)
  if (s === -1 || e === -1) throw new Error(`carve markers moved: ${a} .. ${b}`)
  return src.slice(s, e)
}
const SOCIAL = readFileSync(join(MC, 'social.js'), 'utf8')
const EMOTES = readFileSync(join(MC, 'emotes.js'), 'utf8')
const REFS = carve(SOCIAL, '// Render emote refs as inline images', '// A word the post shipped no ref for.')
const GATE = carve(EMOTES, 'const hsCwSetting', '// Channel 7TV sets are fetched directly')

const render = (html, emoteRefs, settings = {}) =>
  new Function(
    'html',
    'emoteRefs',
    'getSetting',
    'cwHiddenCat',
    'cwCatsOf',
    'escapeHtml',
    `${GATE}
const _feedEmoteRegexCache = new Map()
const safeUrl = (u) => (typeof u === 'string' && u.startsWith('https://') ? u : '')
const renderFeedEmote = (name, url, source, hash, cwCat) => (cwCat ? '[box:' + cwCat + ']' : '[img:' + url + ']')
${REFS}
return html`,
  )(html, emoteRefs, (k) => settings[k], cwHiddenCat, cwCatsOf, escapeHtml)

const url = 'https://cdn.7tv.app/emote/01LEWD/1x.webp'

describe("a feed post's flagged ref", () => {
  test('is the box while the toggle is off: cw_cats, nsfw, or a stub', () => {
    expect(render('a Lewd b', { Lewd: { url, provider: '7tv', cw_cats: ['sexual'] } })).toBe('a [box:sexual] b')
    expect(render('Lewd', { Lewd: { url, provider: '7tv', nsfw: true } })).toBe('[box:sexual]')
    expect(render('Lewd', { Lewd: { cw: 'gore' } })).toBe('[box:gore]')
  })

  test('draws once the viewer opted in; a clean ref always draws', () => {
    expect(render('Lewd', { Lewd: { url, cw_cats: ['sexual'] } }, { viewer_show_sexual: true })).toBe(`[img:${url}]`)
    expect(render('Fine', { Fine: { url } })).toBe(`[img:${url}]`)
  })
})
