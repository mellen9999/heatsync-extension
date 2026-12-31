/**
 * A line you just sent never flashes its emote (mobile site, 12-31: "when i send a message with an emote the
 * emote flashes once"). Two ways the extension drew a picture, took it away and drew it again:
 *
 * 1. a send to twitch and kick: kick's copy lands first and stands for the line, and kick's room has no 7tv set where
 *    twitch's does, so the typed word drew as text until twitch's copy folded in, then turned into the picture. The
 *    send knows it went to twitch: the fold lends the row twitch's room from its first draw.
 * 2. a row redrawn in place for a leg or a mark (the fold, the [H] mark) rebuilt its pictures as new nodes.
 *    They are the old nodes now, when nothing about how pictures look changed.
 *
 * The real echo dedup (input.js, carved) and the real fold (merged-tab.js) run.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const read = (f) => readFileSync(join(MC, f), 'utf8')
const INPUT = read('input.js')
const IRC = read('irc.js')
const between = (src, a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a) + a.length))
const ECHO_DEDUP = between(INPUT, '// Echo dedup — suppress own message echoes', '// Own-reply echo bar.')
const fn = (src, name) => {
  const start = src.indexOf(`function ${name}(`)
  return src.slice(start, src.indexOf('\n}\n', start) + 2)
}
const STRIP = `const DUP_BYPASS_CHAR = '\\u{E0000}'\n${fn(IRC, 'stripDupBypass')}`

const GLOBALS = [
  'stripDupBypass',
  '_unkickEmotes',
  'isSelf',
  'selfNamesFor',
  'hsOriginStamp',
  'stampSentHost',
  'peekSentRefs',
  'getChannelLookup',
  'document',
]
const saved = {}
let lib
let mk
let linked

beforeAll(async () => {
  for (const k of GLOBALS) saved[k] = globalThis[k]
  const { stripDupBypass } = new Function(`${STRIP}\nreturn { stripDupBypass }`)()
  globalThis.stripDupBypass = stripDupBypass
  globalThis._unkickEmotes = (s) => String(s ?? '')
  globalThis.isSelf = () => true
  globalThis.selfNamesFor = () => ['me']
  globalThis.stampSentHost = () => {}
  globalThis.peekSentRefs = () => null
  globalThis.hsOriginStamp = () => {}
  globalThis.document = { getElementById: () => null }
  globalThis.getChannelLookup = () => ({ kick: new Map(Object.entries(linked)) })
  lib = await import('../src/multichat/merged-tab.js')
  mk = new Function(
    'scope',
    `with (scope) {
      const _onceGuardsInput = {}
      ${STRIP}
      ${ECHO_DEDUP}
      return { trackSentMessage, isSentEcho }
    }`,
  )
})
afterAll(() => {
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete globalThis[k]
    else globalThis[k] = saved[k]
  }
})

const T0 = 1_795_880_948_000
const kickRow = (over = {}) => ({
  platform: 'kick',
  user: 'me',
  text: 'MANOFSTEEL',
  time: T0,
  id: 'k1',
  channel: 'nl-vorbo',
  ...over,
})

beforeEach(() => {
  linked = { 'nl-vorbo': { id: 'tab1', twitch: 'NL_Vorbo', kick: 'nl-vorbo' } }
  lib.clearLegBadges()
})

const send = (legs) => {
  const own = mk({
    hostPlatform: 'twitch',
    RECENT_SENT_KEY: 'x',
    chrome: { storage: { local: { set() {} }, onChanged: { addListener() {} } } },
  })
  own.trackSentMessage('MANOFSTEEL', 'twitch', null, legs.length, false, 'send-1', undefined, legs)
  return own
}

test("a send to twitch too: kick's echo, landing first, is named with the twitch room it goes to", () => {
  const own = send(['twitch', 'kick'])
  const m = kickRow()
  expect(own.isSentEcho(m.text, 'kick', m)).toBe(false)
  expect(m.hsSentRoom).toBe('nl_vorbo')
})

test('a send that never went to twitch names no room', () => {
  const own = send(['kick'])
  const m = kickRow()
  expect(own.isSentEcho(m.text, 'kick', m)).toBe(false)
  expect(m.hsSentRoom).toBeUndefined()
})

test("somebody else's line (no send of yours) names no room", () => {
  const m = kickRow({ user: 'stranger' })
  const own = mk({
    hostPlatform: 'twitch',
    chrome: { storage: { local: { set() {} }, onChanged: { addListener() {} } } },
  })
  expect(own.isSentEcho(m.text, 'kick', m)).toBe(false)
  expect(m.hsSentRoom).toBeUndefined()
})

test('a kick channel with no twitch link names no room', () => {
  linked = { 'nl-vorbo': { id: 'tab1', kick: 'nl-vorbo' } }
  const own = send(['twitch', 'kick'])
  const m = kickRow()
  own.isSentEcho(m.text, 'kick', m)
  expect(m.hsSentRoom).toBeUndefined()
})

test("the merged fold lends a named row twitch's room before any twitch copy lands", () => {
  const m = kickRow({ hsSentRoom: 'nl_vorbo' })
  lib.foldSimulcastLegs([m])
  expect(lib.legBadgesOf(m)?.room).toEqual({ channel: 'nl_vorbo', platform: 'twitch' })
  // drawn once, first time: nothing to redraw
  expect(lib.legBadgesChanged(m)).toBe(false)
})

test('a row with no name is lent nothing, and a view that never folds reads kick as it always did', () => {
  const m = kickRow()
  lib.foldSimulcastLegs([m])
  expect(lib.legBadgesOf(m)).toBeNull()
})

test("the twitch copy landing after still lends its badges and colour over the send's room, the room is no redraw", () => {
  const m = kickRow({ hsSentRoom: 'nl_vorbo', hsSendId: 'send-1' })
  lib.foldSimulcastLegs([m])
  lib.legBadgesChanged(m)
  const tw = {
    user: 'me',
    text: 'MANOFSTEEL',
    time: T0 + 400,
    id: 't1',
    channel: 'nl_vorbo',
    hsSendId: 'send-1',
    badges: 'moderator/1',
    color: '#ff0000',
  }
  lib.foldSimulcastLegs([m, tw])
  const lent = lib.legBadgesOf(m)
  expect(lent.badges).toBe('moderator/1')
  expect(lent.color).toBe('#ff0000')
  expect(lent.room).toEqual({ channel: 'nl_vorbo', platform: 'twitch' })
  expect(lent.sent).toBeUndefined()
  // the badges are new to the drawn row: one redraw
  expect(lib.legBadgesChanged(m)).toBe(true)
  lib.foldSimulcastLegs([m, tw])
  expect(lib.legBadgesChanged(m)).toBe(false)
})

// a row's pictures, as the bare nodes the carry reads
const img = (html) => ({
  outerHTML: html,
  swappedFor: null,
  replaceWith(n) {
    this.swappedFor = n
  },
})
const rowOf = (...imgs) => ({ querySelectorAll: (sel) => (sel === '.hs-mc-text img' ? imgs : []) })

test('a row drawn again in place takes the old pictures when they are the same byte for byte', () => {
  const a = img('<img src="x/1">')
  const b = img('<img src="x/2">')
  const a2 = img('<img src="x/1">')
  const b2 = img('<img src="x/2">')
  lib.carryEmoteImgs(rowOf(a, b), rowOf(a2, b2))
  expect(a2.swappedFor).toBe(a)
  expect(b2.swappedFor).toBe(b)
})

test('a picture that changed, or a different count, keeps every new node', () => {
  const a = img('<img src="x/1">')
  const a2 = img('<img src="x/2">')
  lib.carryEmoteImgs(rowOf(a), rowOf(a2))
  expect(a2.swappedFor).toBeNull()
  const c2 = img('<img src="x/1">')
  const d2 = img('<img src="x/1">')
  lib.carryEmoteImgs(rowOf(a), rowOf(c2, d2))
  expect(c2.swappedFor).toBeNull()
  expect(d2.swappedFor).toBeNull()
})

test('a row with no pictures changes nothing', () => {
  expect(() => lib.carryEmoteImgs(rowOf(), rowOf())).not.toThrow()
  expect(() => lib.carryEmoteImgs(null, null)).not.toThrow()
})

test('the in-place redraw carries pictures only when no setting changed how they look', () => {
  const live = read('main-live.js')
  const at = live.indexOf('carryEmoteImgs(existing, nd)')
  expect(at).toBeGreaterThan(0)
  expect(live.slice(at - 200, at)).toContain('existing.dataset.hsEpoch === String(_renderEpoch)')
})

test("the merged append path leaves a named row to the fold's render", () => {
  expect(read('main-messages.js')).toContain('msg.hsSentRoom ||')
})
