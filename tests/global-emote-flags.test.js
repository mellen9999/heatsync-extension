// A global emote heatsync flags (/api/emotes: cw_cats, 7tv's own flag folded in) carries its categories into the
// multichat pool, where the render gate (hsOwnCwHiddenCat) hides it until the viewer opts in. The loader's global
// block is carved by name and run with the real law helpers beside it.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cwHiddenCat } from '../src/lib/emote-cw.js'

const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'emotes.js'), 'utf8')
const carve = (from, to) => {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a)
  if (a < 0 || b < a) throw new Error(`emotes.js moved: ${from}`)
  return src.slice(a, b)
}
const keyFn = carve('function emoteAssetKey(', '// Does this picture move?')
const helpers = carve('const hsAnimatedPictures', '// Is this resolved emote the one the viewer owns')
const block = carve('      ;(stored.global_emotes || []).forEach((e) => {', '      // Add inventory emotes')
const run = new Function(
  'stored',
  'emoteCache',
  'getEmoteState',
  'detectEmoteSource',
  '_hsRegisterOversize',
  'resolveEmoteProviderWinner',
  'EMOTE_TIER_ORDER',
  'registerHash',
  `${keyFn}\n${helpers}\n${block}\nreturn emoteCache`,
)
const load = (global_emotes) =>
  run(
    { global_emotes },
    new Map(),
    () => 'global',
    () => '7tv',
    () => {},
    (_old, entry) => entry,
    {},
    () => {},
  )

test('a flagged global keeps its categories; the gate hides it until opted in; a clean one is untouched', () => {
  const cache = load([
    { name: 'spicy', url: 'https://cdn.7tv.app/emote/B/1x.webp', source: '7tv', hash: 'b', cw_cats: ['sexual'] },
    { name: 'clean', url: 'https://cdn.7tv.app/emote/A/1x.webp', source: '7tv', hash: 'a' },
  ])
  expect(cache.get('spicy').cwCats).toEqual(['sexual'])
  expect(cache.get('clean').cwCats).toBeNull()
  const off = () => false
  expect(cwHiddenCat(cache.get('spicy').cwCats, off)).toBe('sexual')
  expect(cwHiddenCat(cache.get('spicy').cwCats, (k) => k === 'viewer_show_sexual')).toBe('')
  expect(cwHiddenCat(cache.get('clean').cwCats, off)).toBe('')
})
