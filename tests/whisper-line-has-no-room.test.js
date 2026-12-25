// A /w, /dm or /r line goes to a person: it has no room (docs/emote-law.md, "no room, no room rule":
// pick -> yours -> globals). 12-25: `/r oh` + Tab put the open tab's own plain `oh` in the box, the line
// went out roomless, and the whisper row drew YOUR `oh` (a christmas one), because a twitch whisper carries
// text only and its row reads your set. What Tab shows is what the sent line draws, so the box reads the
// line's room, not the open tab's. Holiday emotes first plays no part: it is checked off and on.
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const e = (id, more = {}) => ({
  url: `https://cdn.7tv.app/emote/${id}/1x.webp`,
  source: '7tv',
  id,
  state: 'global',
  ...more,
})
const m = (o) => new Map(Object.entries(o))
const PLAIN = e('room-plain')
const MINE = e('mine-xmas', { state: 'owned' })
const GLOBAL = e('glob')
afterEach(() => setSystemTime())

const rig = (settings = {}, mine = { oh: MINE }) => {
  setSystemTime(new Date('2026-12-25T12:00:00'))
  const r = lawOfferRig({
    viewerPersonalEmotes: m(mine),
    emoteCache: m({ oh: GLOBAL }),
    channelEmoteCaches: { 'chan-a': m({ oh: PLAIN, roomonly: e('ro') }) },
  })
  r.settings = settings
  return r
}
// what the sent whisper row draws for the word: no refs travel with a twitch whisper, so your own set, then the globals
const drawn = (r, word) => (r.viewerPersonalEmotes.get(word) ?? r.emoteCache.get(word))?.url

for (const settings of [{}, { holidayEmotesFirst: true }]) {
  describe(`holiday emotes first ${settings.holidayEmotesFirst ? 'on' : 'off'}`, () => {
    for (const cmd of ['/r', '/w ennortix', '/whisper ennortix', '/dm ennortix']) {
      test(`${cmd} oh: Tab, the chip and the sent line are one picture`, () => {
        const r = rig(settings)
        r.box.textContent = `${cmd} oh`
        const offered = r.findEmoteMatches('oh')
        expect(offered[0].url).toBe(drawn(r, 'oh'))
        expect(offered.map((x) => x.url)).not.toContain(PLAIN.url)
        expect(r.lawChip('oh').e.url).toBe(drawn(r, 'oh'))
      })
    }

    test('a word only the room has is not offered to a whisper', () => {
      const r = rig(settings)
      r.box.textContent = '/r roomon'
      expect(r.findEmoteMatches('roomon')).toEqual([])
    })

    test('with none of yours, the whisper offers the globals, never the room', () => {
      const r = rig(settings, {})
      r.box.textContent = '/r oh'
      expect(r.findEmoteMatches('oh').map((x) => x.url)).toEqual([GLOBAL.url])
    })

    test('a chat line, and a /me line, still read the open tab room', () => {
      for (const text of ['oh', '/me oh', '//r oh']) {
        const r = rig(settings)
        r.box.textContent = text
        expect(r.findEmoteMatches('oh')[0].url).toBe(PLAIN.url)
      }
    })
  })
}
