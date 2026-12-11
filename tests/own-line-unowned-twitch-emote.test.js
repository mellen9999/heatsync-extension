/**
 * Twitch's collectible emotes (KappaUncommon, WhoaFaceUncommon...) are unlocked per user from chests:
 * twitch hands one to everyone else as plain text unless the sender owns it. A click on one in
 * someone else's line puts the word in your box. It must not make the word yours: not in your own
 * set (seedClickedEmote), not as this message's pick (the law), so your own line draws it as text
 * exactly as twitch delivers it, and draws the emote only when twitch tags the word.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { draftPicks, pinPickedEmote, refOf } from '../src/lib/emote-refs.js'
import { normalizeEmoteRefsForSend } from '../src/lib/emote-refs-normalize.js'
import './emote-law-globals.js'

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const INPUT = read('input.js')
const a = INPUT.indexOf('function seedClickedEmote')
const b = INPUT.indexOf('// Native twitch chat parity:', a)
if (a === -1 || b === -1) throw new Error('seedClickedEmote carve markers not found')

const personal = new Map()
const rig = { legs: { twitch: 'chan' }, box: {} }
const scope = {
  document: { getElementById: () => rig.box },
  hsEmoteLaw: globalThis.hsEmoteLaw,
  viewerPersonalEmotes: personal,
  emoteCache: new Map(),
  channelEmoteCaches: { chan: new Map() },
  channelRoomNames: globalThis.channelRoomNames,
  draftPicks,
  pinPickedEmote,
  refOf,
  normalizeEmoteRefsForSend,
}
const names = Object.keys(scope)
const { lawShip, lawPin, lawSendCtx } = new Function(
  ...names,
  'rig',
  `${read('emote-law-send.js')}\nlawOpenLegs = () => rig.legs\nreturn { lawShip, lawPin, lawSendCtx }`,
)(...names.map((k) => scope[k]), rig)

const SEEN = 'https://static-cdn.jtvnw.net/emoticons/v2/u1/default/dark/1.0'

const seed = (url, source, state) => {
  const mine = new Map()
  const { seedClickedEmote } = new Function(
    'viewerPersonalEmotes',
    'lookupEmoteWithOverlay',
    `${INPUT.slice(a, b)}\nreturn { seedClickedEmote }`,
  )(mine, () => null)
  seedClickedEmote('Word', url, source, state)
  return mine.get('Word') ?? null
}

test('a click on a twitch (or kick, youtube) emote seeds nothing into your own set', () => {
  expect(seed(SEEN, 'twitch', 'global')).toBeNull()
  expect(seed('https://files.kick.com/emotes/1/fullsize', 'kick', 'global')).toBeNull()
  expect(seed('https://yt3.ggpht.com/x', 'youtube', 'global')).toBeNull()
})

test('a third-party emote still seeds, so the box and your echo show what you pasted', () => {
  const url = 'https://cdn.7tv.app/emote/AAA/2x.webp'
  expect(seed(url, '7tv', 'unadded')).toMatchObject({ url, source: '7tv', state: 'owned' })
  expect(seed('', '7tv', 'owned')).toBeNull()
  expect(seed('data:image/png;base64,AA', '7tv', 'owned')).toBeNull()
})

test("a twitch emote learned from someone else's tags is text on my own line, even as this message's pick", () => {
  rig.box = {}
  lawPin('KappaUncommon', { url: SEEN, source: 'twitch' })
  expect(draftPicks(rig.box).picked.size, 'the click did pin it: the law is what refuses').toBe(1)
  const sent = lawShip('KappaUncommon hi', { twitch: 'chan' }, rig.box)
  expect(sent.refs).toBeUndefined()
  expect(sent.wire.twitch).toBe('KappaUncommon hi')
})

test('a chip of it left in the box ships nothing either', () => {
  const chip = { dataset: { emoteName: 'KappaUncommon', hsUrl: SEEN, source: 'twitch' } }
  const box = { querySelectorAll: () => [chip] }
  expect(lawShip('KappaUncommon', { twitch: 'chan' }, box).refs).toBeUndefined()
})

test("twitch's own emote you can use still ships natively", () => {
  personal.set('streamerLove', { source: 'twitch', url: SEEN, state: 'owned', subscription: true })
  const ctx = lawSendCtx({
    legs: { twitch: 'chan' },
    mine: personal,
    globals: new Map(),
    caches: { chan: new Map() },
    picks: null,
  })
  expect(hsEmoteLaw.sendLine('streamerLove', ctx).tokens).toHaveLength(1)
  personal.clear()
})
