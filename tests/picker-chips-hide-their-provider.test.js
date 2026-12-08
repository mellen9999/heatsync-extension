// mellen 12-06: unchecking hs in the emote picker's search still showed H emotes. The chips only gated the remote
// result buckets; the matches you already hold (the room's set, your inventory, your own uploads) were "always
// included", so a held [H] emote stayed with hs off. A chip that is off now hides every tile of its provider,
// local or remote, in any section. Native emotes (twitch/kick/youtube) have no chip and always show.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const cdn = (p, id) => `https://cdn.test/${p}/${id}.webp`
const e = (id, source, more = {}) => ({ url: cdn(source, id), source, id, state: 'global', ...more })
const m = (o) => new Map(Object.entries(o))
const hit = (name, provider) => ({ name, url: cdn(provider, `r-${name}`), id: `r-${name}`, provider })

// one of everything, all matching "pog": a held [H] emote, your 7tv one, the room's 7tv / bttv / ffz / [H] / twitch ones, and a
// remote result from each of the four buckets
const rig = lawOfferRig({
  viewerPersonalEmotes: m({
    PogHeld: e('held', 'heatsync', { hash: 'h-held', id: undefined, state: 'owned' }),
    PogMine7: e('mine7', '7tv', { state: 'owned' }),
  }),
  emoteCache: m({}),
  channelEmoteCaches: {
    'chan-a': m({
      PogRoom7: e('room7', '7tv'),
      PogRoomB: e('roomb', 'bttv'),
      PogRoomF: e('roomf', 'ffz'),
      PogRoomH: e('roomh', 'heatsync'),
      PogNative: e('native', 'twitch'),
    }),
  },
})
const found = [hit('PogRem7', '7tv'), hit('PogRemB', 'bttv'), hit('PogRemF', 'ffz'), hit('PogRemH', 'heatsync')]
const ALL = ['7tv', 'bttv', 'ffz', 'hs']
const NATIVE = ['PogNative']
const H = ['PogHeld', 'PogRoomH', 'PogRemH']
const S7 = ['PogMine7', 'PogRoom7', 'PogRem7']
const B = ['PogRoomB', 'PogRemB']
const F = ['PogRoomF', 'PogRemF']
const shown = (on, exact = false, q = 'pog') =>
  rig
    .lawPickerSearch(q, found, exact, new Set(on))
    .map((x) => x.name)
    .sort()
const want = (...lists) => [...NATIVE, ...lists.flat()].sort()

describe('picker search chips hide their own provider, local or remote', () => {
  test('all chips on: every tile', () => {
    expect(shown(ALL)).toEqual(want(H, S7, B, F))
  })
  test('hs off: no [H] tile, the held one and the room one included; every other provider stays', () => {
    expect(shown(['7tv', 'bttv', 'ffz'])).toEqual(want(S7, B, F))
  })
  test('7tv off: your 7tv, the room 7tv and the remote 7tv go; the rest stay', () => {
    expect(shown(['bttv', 'ffz', 'hs'])).toEqual(want(H, B, F))
  })
  test('bttv off', () => {
    expect(shown(['7tv', 'ffz', 'hs'])).toEqual(want(H, S7, F))
  })
  test('ffz off', () => {
    expect(shown(['7tv', 'bttv', 'hs'])).toEqual(want(H, S7, B))
  })
  test('each chip alone shows only its provider and the native emote', () => {
    expect(shown(['hs'])).toEqual(want(H))
    expect(shown(['7tv'])).toEqual(want(S7))
    expect(shown(['bttv'])).toEqual(want(B))
    expect(shown(['ffz'])).toEqual(want(F))
  })
  test('all chips off: only the native emote is left', () => {
    expect(shown([])).toEqual(NATIVE)
  })
  test('no chips handed over (Tab, untouched callers): nothing is filtered', () => {
    expect(
      rig
        .lawPickerSearch('pog', found, false)
        .map((x) => x.name)
        .sort(),
    ).toEqual(want(H, S7, B, F))
  })
  test('the directory result spelled "hs" is the hs chip too', () => {
    const r = lawOfferRig({ viewerPersonalEmotes: m({}), emoteCache: m({}), channelEmoteCaches: { 'chan-a': m({}) } })
    const hs = [{ name: 'Pogdir', url: cdn('hs', 'd'), id: 'd', provider: 'hs' }]
    expect(r.lawPickerSearch('pog', hs, false, new Set(['7tv'])).map((x) => x.name)).toEqual([])
    expect(r.lawPickerSearch('pog', hs, false, new Set(['hs'])).map((x) => x.name)).toEqual(['Pogdir'])
  })
  test('a hidden tile does not take its picture from a visible twin', () => {
    const r = lawOfferRig({
      viewerPersonalEmotes: m({}),
      emoteCache: m({}),
      channelEmoteCaches: { 'chan-a': m({ PogX: e('same', 'heatsync') }) },
    })
    const twin = [{ name: 'PogX', url: cdn('heatsync', 'same'), id: 'same', provider: '7tv' }]
    // the 7tv copy of the same picture shows when the [H] one is hidden
    expect(r.lawPickerSearch('pog', twin, false, new Set(['7tv'])).map((x) => x.raw.source)).toEqual(['7tv'])
  })
})

describe('exact still means the exact name, with the chips', () => {
  test('exact: only the name typed, and a chip off still hides it', () => {
    expect(shown(ALL, true, 'pogheld')).toEqual(['PogHeld'])
    expect(shown(['7tv', 'bttv', 'ffz'], true, 'pogheld')).toEqual([])
    expect(shown(ALL, true, 'pogroom7')).toEqual(['PogRoom7'])
    expect(shown(['bttv', 'ffz', 'hs'], true, 'pogroom7')).toEqual([])
  })
  test('exact with a name no tile has: nothing', () => {
    expect(shown(ALL, true, 'pog')).toEqual([])
  })
  test('exact keeps a native emote whatever the chips say', () => {
    expect(shown([], true, 'pognative')).toEqual(['PogNative'])
  })
})

describe('the picker hands its chips to the search', () => {
  const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'emotes.js'), 'utf8')
  test('mcRerenderSearch passes the chips that are on', () => {
    expect(src).toContain('lawPickerSearch(typed, found, mcExactMatch, roomOnly ? null : mcPickerSources, roomOnly)')
  })
  test('the untyped picker is not filtered by the chips', () => {
    const untyped = src.slice(src.indexOf('if (!query) {'), src.indexOf('// The emote law'))
    expect(untyped).not.toContain('mcPickerSources')
  })
})
