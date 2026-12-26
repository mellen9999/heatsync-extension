// one line, two platforms: the emote law (docs/emote-law.md in the site repo) gives each leg its own wire. A kick emote
// typed in a merged tab goes to kick as kick's own [emote:id:name] token and to the twitch / youtube leg as the plain word
// (a platform's own emote is drawn only on that platform); a 7tv / bttv word of the room travels as a ref every heatsync
// viewer on either leg can draw. No heatsync account is read: the signed-out path. Real source: emote-law-send.js.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { draftPicks, refOf } from '../src/lib/emote-refs.js'
import { normalizeEmoteRefsForSend } from '../src/lib/emote-refs-normalize.js'
import './emote-law-globals.js'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'emote-law-send.js'), 'utf8')
const scope = {
  refOf,
  normalizeEmoteRefsForSend,
  draftPicks,
  hsEmoteLaw: globalThis.hsEmoteLaw,
  viewerPersonalEmotes: new Map(),
  emoteCache: new Map(),
  channelEmoteCaches: {},
  channelRoomNames: globalThis.channelRoomNames,
  hsSignedOutKnown: () => true, // signed out
}
const { lawSendCtx } = new Function(...Object.keys(scope), `${SRC}\nreturn { lawSendCtx }`)(...Object.values(scope))
const law = globalThis.hsEmoteLaw

const KEKW = { source: 'kick', url: 'https://files.kick.com/emotes/37226/fullsize' }
const JAM = {
  source: '7tv',
  url: 'https://cdn.7tv.app/emote/60ae958e229664e8667aea38/2x.webp',
  hash: '60ae958e229664e8667aea38',
}
const ctx = (legs, caches) => lawSendCtx({ legs, mine: new Map(), globals: new Map(), caches, picks: null })

test('a kick emote in a kick+twitch tab: kick gets its token, twitch gets the plain word', () => {
  const out = law.sendLine(
    'hi KEKW',
    ctx({ kick: 'ks', twitch: 'tw' }, { ks: new Map([['KEKW', KEKW]]), tw: new Map() }),
  )
  expect(out.wire.kick).toBe('hi [emote:37226:KEKW]')
  expect(out.wire.twitch).toBe('hi KEKW')
  expect(out.sent).toBe('hi KEKW') // the echo and the history keep what was typed
})

test('a kick emote in a kick+youtube tab: youtube gets the plain word, no token and no ref a youtube viewer could not draw', () => {
  const out = law.sendLine('hi KEKW', ctx({ kick: 'ks', youtube: 'yt' }, { ks: new Map([['KEKW', KEKW]]) }))
  expect(out.wire.kick).toBe('hi [emote:37226:KEKW]')
  expect(out.wire.youtube).toBe('hi KEKW')
  expect(out.refs).toEqual({})
})

test('a 7tv word of the room in a kick+twitch tab: both legs say the word, and the ref rides so a heatsync viewer on either leg draws it', () => {
  const out = law.sendLine(
    'catJAM',
    ctx({ kick: 'ks', twitch: 'tw' }, { tw: new Map([['catJAM', JAM]]), ks: new Map() }),
  )
  expect(out.wire.twitch).toBe('catJAM')
  expect(out.wire.kick).toBe('catJAM')
  expect(refOf(out.refs.catJAM)).toMatchObject({ name: 'catJAM', provider: '7tv', id: JAM.hash })
})

test("a kick-only line over kick's 500 as tokens goes out as plain words, never refused whole", () => {
  const text = 'KEKW '.repeat(90).trim()
  const out = law.sendLine(text, ctx({ kick: 'ks', twitch: 'tw' }, { ks: new Map([['KEKW', KEKW]]), tw: new Map() }))
  expect(out.wire.kick).toBe(text)
  expect(out.wire.twitch).toBe(text)
})
