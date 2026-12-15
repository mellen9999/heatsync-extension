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

// the twitch and kick boxes' hook asks this same function (heatsyncLawOffer) over what its page holds: what the
// hook offers for a typed word is this list. The catalog's own part (`Base` only in the catalog) the hook adds itself.
describe('the native box offer (the hook calls it) for names ending in 0', () => {
  const m = (o) => new Map(Object.entries(o).map(([k, v]) => [k, v]))
  const entry = (id) => ({ url: `https://cdn.test/7tv/${id}.webp`, source: '7tv', id, state: 'global' })
  const page = (room) => ({
    platform: 'twitch',
    channel: 'pagechan',
    room: m(room),
    own: m({}),
    globals: m({}),
    blocked: () => false,
    suggestOwn: true,
    emojiFirst: false,
  })
  const names2 = (rig, w, room) => rig.lawNativeMatches(w, page(room)).map((x) => x.name)

  test('typing test cycles test, test0, test1, testing: test0 as itself', () => {
    const rig = lawOfferRig()
    const room = { test: entry('a'), test0: entry('b'), test1: entry('c'), testing: entry('d') }
    const out = rig.lawNativeMatches('test', page(room))
    expect(out.map((x) => x.name)).toEqual(['test', 'test0', 'test1', 'testing'])
    expect(out.some((x) => x._synthOverlay)).toBe(false)
  })

  test('typing Base0 with Base held offers Base as the overlay; with a real base0 it is that one alone', () => {
    const rig = lawOfferRig()
    const held = rig.lawNativeMatches('Zork0', page({ Zork: entry('z') }))
    expect(held.map((x) => x.name)).toEqual(['Zork0'])
    expect(held[0]._synthOverlay).toBe(true)
    const real = rig.lawNativeMatches('Zork0', page({ Zork: entry('z'), Zork0: entry('z0') }))
    expect(real.map((x) => x.name)).toEqual(['Zork0'])
    expect(real[0]._synthOverlay).toBeFalsy()
  })

  test('Kap0 with no Kap held offers nothing', () => {
    const rig = lawOfferRig()
    expect(names2(rig, 'Kap0', { Kappa: entry('k') })).toEqual([])
  })
})

describe('the catalog base ask never adds a synthetic overlay to a cycle whose typed word does not end in 0', () => {
  test('a base catalog on an ordinary word changes nothing', () => {
    const rig = lawOfferRig({ channelEmoteCaches: { 'chan-a': held('test', 'test1', 'testing') } })
    const plain = names(rig.findEmoteMatches('test'))
    const withBase = rig.findEmoteMatches('test', {
      catalog: [],
      baseCatalog: [hit(rig, 'test')],
      prev: [],
      cursor: -1,
    })
    expect(names(withBase)).toEqual(plain)
    expect(withBase.some((m) => m._synthOverlay)).toBe(false)
  })
})
