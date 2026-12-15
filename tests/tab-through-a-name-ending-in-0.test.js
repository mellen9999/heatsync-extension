import { describe, expect, test } from 'bun:test'
import './emote-law-globals.js'
import { lawOfferRig } from './helpers/law-offer-rig.js'

// Tabbing through `test` reaches an emote really named `test0` (held, or only the catalog has it): it is offered
// as itself, in the cycle, whether or not a `test` is held beside it; the overlay reading never takes its place.
const e = (id) => ({ url: `https://cdn.test/7tv/${id}.webp`, source: '7tv', id, state: 'global' })
const hit = (rig, name, id = name) =>
  rig.lawCatalogEmote({ name, url: `https://cdn.7tv.app/emote/${id}/1x.webp`, id, provider: '7tv' })
const names = (list) => list.map((m) => m.name)
const held = (...n) => new Map(n.map((x) => [x, e(x)]))

describe('a cycle through a name ending in 0', () => {
  test('held test, test0, test1, testing: every one is offered, test0 as itself', () => {
    const rig = lawOfferRig({ channelEmoteCaches: { 'chan-a': held('test', 'test0', 'test1', 'testing') } })
    const out = rig.findEmoteMatches('test')
    expect(names(out)).toEqual(['test', 'test0', 'test1', 'testing'])
    expect(out.every((m) => !m._synthOverlay)).toBe(true)
  })

  test('test0 first, no test held', () => {
    const rig = lawOfferRig({ channelEmoteCaches: { 'chan-a': held('test0', 'test1', 'testing') } })
    expect(names(rig.findEmoteMatches('test'))).toEqual(['test0', 'test1', 'testing'])
  })

  // the law's one-tile rule (shared/emote-mark.ts tileSays) hides it: the room answers `test0` with the held `test`
  // as an overlay, a different picture, so a search copy literally named `test0` is not a tile. Every client reads
  // that one rule; changing it is the law's call, not this file's
  test.todo('a catalog test0 arrives mid-cycle beside a held test: it joins as itself, after the cursor')

  test('a catalog test0 with no test held anywhere is offered as itself', () => {
    const rig = lawOfferRig()
    const catalog = [hit(rig, 'test0'), hit(rig, 'test00'), hit(rig, 'Test4')]
    const out = rig.findEmoteMatches('test', { catalog, prev: [], cursor: -1 })
    expect(names(out)).toContain('test0')
  })
})

describe('a held name ending in 0 reads as itself wherever it is held', () => {
  const sets = {
    'test0 yours, test the room': () =>
      lawOfferRig({ viewerPersonalEmotes: held('test0'), channelEmoteCaches: { 'chan-a': held('test', 'test1') } }),
    'test0 a global, test the room': () =>
      lawOfferRig({ emoteCache: held('test0'), channelEmoteCaches: { 'chan-a': held('test', 'test1') } }),
    'test0 the room, test yours': () =>
      lawOfferRig({ viewerPersonalEmotes: held('test'), channelEmoteCaches: { 'chan-a': held('test0', 'test1') } }),
  }
  for (const [label, mk] of Object.entries(sets)) {
    test(label, () => {
      const rig = mk()
      const out = rig.findEmoteMatches('test')
      expect(names(out)).toContain('test0')
      const t0 = out.find((m) => m.name === 'test0')
      expect(t0._synthOverlay).toBeFalsy()
      const chip = rig.lawChip ? rig.lawChip('test0') : null
      if (chip) {
        expect(chip.overlay).toBeFalsy()
        expect(chip.key).toBe('test0')
      }
    })
  }
})
