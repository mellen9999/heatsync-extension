/**
 * The first Tab on a word asks the whole room, yours and the globals (findEmoteMatches). It checked its kept copy of
 * each set against the live set once PER CANDIDATE (the blocked test of every emote went through `at`, which went through
 * lawAll's whole-map check), so a room of a few thousand emotes cost a pass over the sets per emote: a tenth of a
 * second and more before the first emote appeared, on every new word. Real code: emote-law-send.js + emote-law-offer.js.
 */
import { describe, expect, test } from 'bun:test'
import { lawOfferRig } from './helpers/law-offer-rig.js'

/** a map that counts how often it is read by name (the kept copy's check is one read per emote) */
class CountedMap extends Map {
  reads = 0
  get(k) {
    this.reads++
    return super.get(k)
  }
}
const fill = (map, pre, n, source = '7tv') => {
  for (let i = 0; i < n; i++)
    map.set(`${pre}${i}`, { url: `https://cdn.7tv.app/emote/${pre}${i}/1x.webp`, source, id: `${pre}${i}` })
  return map
}

describe('an offer reads each set once, not once per emote', () => {
  test('the reads of a first Tab grow with the sets, not with their square', () => {
    const room = fill(new CountedMap(), 'Zork', 1500)
    const globals = fill(new CountedMap(), 'Glob', 1500, 'twitch')
    const rig = lawOfferRig({ emoteCache: globals, channelEmoteCaches: { 'chan-a': room } })
    const list = rig.findEmoteMatches('glob7')
    expect(list[0].name).toBe('Glob7')
    const reads = room.reads + globals.reads
    // one check of each kept list (a read per emote), plus a few: 3000 emotes, never millions
    expect(reads).toBeLessThan(4 * 3000)
  })

  test('a second word reads each set once more, not once per emote either', () => {
    const room = fill(new CountedMap(), 'Zork', 800)
    const rig = lawOfferRig({ channelEmoteCaches: { 'chan-a': room } })
    rig.findEmoteMatches('zork1')
    const first = room.reads
    rig.findEmoteMatches('zork2')
    expect(room.reads - first).toBeLessThan(4 * 800)
  })

  test("a picture swapped under an old name is still the next Tab's answer", () => {
    const room = fill(new Map(), 'Zork', 50)
    const rig = lawOfferRig({ channelEmoteCaches: { 'chan-a': room } })
    expect(rig.findEmoteMatches('zork5')[0].url).toBe('https://cdn.7tv.app/emote/Zork5/1x.webp')
    room.set('Zork5', { url: 'https://cdn.7tv.app/emote/NEWPIC/1x.webp', source: '7tv', id: 'NEWPIC' })
    expect(rig.findEmoteMatches('zork5')[0].url).toBe('https://cdn.7tv.app/emote/NEWPIC/1x.webp')
  })

  test('an emote you blocked is still never offered', () => {
    const room = fill(new Map(), 'Zork', 50)
    const rig = lawOfferRig({ channelEmoteCaches: { 'chan-a': room } })
    rig.blocked = (name) => name === 'Zork5'
    expect(rig.findEmoteMatches('zork5').map((m) => m.name)).not.toContain('Zork5')
    expect(rig.findEmoteMatches('zork4').map((m) => m.name)).toContain('Zork4')
  })
})
