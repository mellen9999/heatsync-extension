/**
 * A sender's pick is told to the room ahead of its line (`chat:refs` keyed by the sender's login and a hash of the
 * exact text, no message id yet) and a viewer draws the line right the first time: born with the pick when the pick
 * came first, the row redrawn when the line did. A pick never lands on another line. The twin of the server's
 * shared/pending-refs-key.ts (the same vectors), and the sender files it before the write.
 *
 * Real code: 09-irc.js (bgIrcLivePick, bgIrcPendingPick, bgIrcHeldPick, the key), hs-origins.js (hsPendingRefsSend).
 */
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripWireMarks } from '../src/lib/emote-ticket.js'
import { bgSource } from './bg-src.js'
import { CW_LIB } from './helpers/ticket-lib.js'

const SRC = bgSource()
const fn = (name, src = SRC) => {
  const a = src.indexOf(`function ${name}(`)
  if (a === -1) throw new Error(`${name} not found`)
  return src.slice(a, src.indexOf('\n}\n', a) + 3)
}
const XMAS = '01FNXTBTSR0001BCZZ99DVHQN2'
const XMAS_URL = `https://cdn.7tv.app/emote/${XMAS}/1x.webp`
const ROOM_URL = 'https://cdn.7tv.app/emote/01F9QA364G000FDKMANSA0PZ5D/1x.webp'

function bg() {
  const sent = []
  const buf = []
  const kbuf = []
  const make = new Function(
    'API_URL',
    'BG_IRC',
    'bgIrcBroadcast',
    'bgIrcPersistChannel',
    'bgIrcSafeChannel',
    'BG_KICK',
    'bgKickPersistChannel',
    'stripWireMarks',
    `const bgPicksHeld = new Map(); const BG_PICKS_HELD_MAX = 300
const bgPendingPicks = new Map(); const BG_PENDING_MAX = 200; const BG_PENDING_TTL_MS = 30000
${CW_LIB}\n${fn('absUrl')}\n${fn('bgIrcHistoryRefs')}\n${fn('bgIrcAdoptPicks')}\n${fn('bgPendingTextKey')}\n${fn('bgPendingKeysOf')}\n${fn('bgPendingPickFor')}\n${fn('bgIrcHeldPick')}\n${fn('bgIrcPendingPick')}\n${fn('bgIrcLivePick')}\n${fn('bgKickPendingPick')}\n${fn('bgKickBornWithPick')}
return { bgIrcLivePick, bgIrcHeldPick, bgKickBornWithPick, bgPendingTextKey, bgPendingPicks }`,
  )
  const api = make(
    'https://heatsync.org',
    { channels: new Map([['nl_kripp', { getAll: () => buf }]]) },
    (p) => sent.push(p),
    () => {},
    (c) =>
      String(c)
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, ''),
    { channels: new Map([['kickchan', { getAll: () => kbuf }]]) },
    () => {},
    stripWireMarks,
  )
  return { ...api, sent, buf, kbuf }
}

const frame = (text, over = {}) => ({
  type: 'chat:refs',
  platform: 'twitch',
  channel: 'nl_kripp',
  user: 'zed',
  th: bg().bgPendingTextKey(text),
  refs: { YEPPERS: { p: '7tv', id: XMAS } },
  ...over,
})
const line = (text, over = {}) => ({
  id: 'm1',
  channel: 'nl_kripp',
  login: 'zed',
  user: 'Zed',
  text,
  time: Date.now(),
  ...over,
})

beforeEach(() => setSystemTime(new Date('2026-12-23T12:00:00Z')))
// the real clock back: a frozen one starves every later file's timeout (edge-addons' poll loop never gave up)
afterEach(() => setSystemTime())

describe('the key', () => {
  test('is the server vector', () => {
    expect(bg().bgPendingTextKey('KEKW gm')).toBe('7.1f225w9')
    expect(bg().bgPendingTextKey('')).toBe(`0.${(0x811c9dc5).toString(36)}`)
  })
})

describe('the pick first: the line is born with it, its first picture is the pick', () => {
  test('a line of that sender with that exact text', () => {
    const r = bg()
    r.bgIrcLivePick(frame('hi YEPPERS'))
    expect(r.sent).toEqual([]) // no row to redraw yet
    const m = line('hi YEPPERS')
    r.bgIrcHeldPick(m)
    expect(m.hsEmotes.YEPPERS.url).toBe(XMAS_URL)
  })

  test('a reply carries "@parent " before the text: the typed body is the key', () => {
    const r = bg()
    r.bgIrcLivePick(frame('hi YEPPERS'))
    const m = line('@kripp hi YEPPERS')
    r.bgIrcHeldPick(m)
    expect(m.hsEmotes.YEPPERS.url).toBe(XMAS_URL)
  })

  test('another sender, another room, other text, an old pick: none of them take it', () => {
    const r = bg()
    r.bgIrcLivePick(frame('hi YEPPERS'))
    for (const other of [
      line('hi YEPPERS', { login: 'ann', user: 'ann' }),
      line('hi YEPPERS!'),
      line('hi YEPPERS', { channel: 'other' }),
    ]) {
      r.bgIrcHeldPick(other)
      expect(other.hsEmotes).toBeUndefined()
    }
    setSystemTime(new Date(Date.now() + 31_000))
    const late = line('hi YEPPERS')
    r.bgIrcHeldPick(late)
    expect(late.hsEmotes).toBeUndefined()
  })
})

describe('the line first: its row is redrawn once the pick lands', () => {
  test('the held copy takes the pick and the open chats are told by id', () => {
    const r = bg()
    const m = line('hi YEPPERS', { hsEmotes: { YEPPERS: { url: ROOM_URL, provider: '7tv' } } })
    r.buf.push(m)
    r.bgIrcLivePick(frame('hi YEPPERS'))
    expect(m.hsEmotes.YEPPERS.url).toBe(XMAS_URL)
    expect(r.sent).toEqual([{ type: 'bg_irc_pick', channel: 'nl_kripp', id: 'm1', hsEmotes: m.hsEmotes }])
  })

  test("someone else's line of the same words is left alone", () => {
    const r = bg()
    const m = line('hi YEPPERS', { login: 'ann', user: 'ann' })
    r.buf.push(m)
    r.bgIrcLivePick(frame('hi YEPPERS'))
    expect(m.hsEmotes).toBeUndefined()
  })
})

test('junk frames hold nothing: no login, no hash, a bad hash, a pick of nothing, another platform', () => {
  const r = bg()
  r.bgIrcLivePick(frame('x', { user: '' }))
  r.bgIrcLivePick(frame('x', { th: '' }))
  r.bgIrcLivePick(frame('x', { th: 'a'.repeat(40) }))
  r.bgIrcLivePick(frame('x', { refs: [1] }))
  r.bgIrcLivePick(frame('x', { platform: 'youtube' }))
  expect(r.bgPendingPicks.size).toBe(0)
})

test('the pending cache is bounded', () => {
  const r = bg()
  for (let i = 0; i < 260; i++) r.bgIrcLivePick(frame(`t${i} YEPPERS`))
  expect(r.bgPendingPicks.size).toBeLessThanOrEqual(200)
})

describe('the sender files it before the write', () => {
  const MC = join(import.meta.dir, '..', 'src', 'multichat')
  const ORIGINS = readFileSync(join(MC, 'hs-origins.js'), 'utf8')
  const INPUT = readFileSync(join(MC, 'input.js'), 'utf8')

  test('hsPendingRefsSend says it once, in the allowed frame, and says nothing for a line with no picks', () => {
    const sent = []
    const { hsPendingRefsSend } = new Function(
      'safeSendMessage',
      'lawStored',
      `${fn('hsPendingRefsSend', ORIGINS)}\nreturn { hsPendingRefsSend }`,
    )(
      (m) => sent.push(m),
      (r) => r, // the composer's lawStored: the refs as filed
    )
    hsPendingRefsSend('hi YEPPERS', 'NL_Kripp', { YEPPERS: { p: '7tv', id: XMAS } })
    hsPendingRefsSend('hi', 'nl_kripp', undefined)
    expect(sent).toEqual([
      {
        type: 'ws_send',
        data: {
          type: 'chat:pending_refs',
          text: 'hi YEPPERS',
          channel: 'nl_kripp',
          refs: { YEPPERS: { p: '7tv', id: XMAS } },
        },
      },
    ])
  })

  test('every twitch write in the composer is preceded by it', () => {
    const calls = (re) => [...INPUT.matchAll(re)].length
    // every twitch write and every kick write has its filing ahead (the third filing is the second twitch door's)
    expect(calls(/hsPendingRefsSend\(/g)).toBe(
      calls(/(?<!function )sendIrcMessage\(/g) + calls(/(?<!function )sendKickMessage\(/g),
    )
  })
})

describe('a kick line: the same, in the kick ring', () => {
  const kframe = (text, over = {}) => frame(text, { platform: 'kick', channel: 'kickchan', ...over })
  const kdata = (text, over = {}) => ({ id: 'k1', channel: 'kickchan', username: 'Zed', content: text, ...over })

  test('the pick first: the relayed line is born with it', () => {
    const r = bg()
    r.bgIrcLivePick(kframe('hi YEPPERS'))
    const d = kdata('hi YEPPERS')
    r.bgKickBornWithPick(d)
    expect(d.hsEmotes.YEPPERS.url).toBe(XMAS_URL)
  })

  test('a twitch pick is not a kick pick, and another sender, text or room takes none of it', () => {
    const r = bg()
    r.bgIrcLivePick(kframe('hi YEPPERS'))
    for (const other of [
      kdata('hi YEPPERS', { username: 'ann' }),
      kdata('hi YEPPERS!'),
      kdata('hi YEPPERS', { channel: 'other' }),
    ]) {
      r.bgKickBornWithPick(other)
      expect(other.hsEmotes).toBeUndefined()
    }
    const t = line('hi YEPPERS', { channel: 'kickchan' })
    r.bgIrcHeldPick(t)
    expect(t.hsEmotes).toBeUndefined()
  })

  test('the line first: the held kick copy takes the pick and the open chats are told by id', () => {
    const r = bg()
    const m = {
      id: 'k1',
      user: 'Zed',
      text: 'hi YEPPERS',
      time: Date.now(),
      hsEmotes: { YEPPERS: { url: ROOM_URL, provider: '7tv' } },
    }
    r.kbuf.push(m)
    r.bgIrcLivePick(kframe('hi YEPPERS'))
    expect(m.hsEmotes.YEPPERS.url).toBe(XMAS_URL)
    expect(r.sent).toEqual([{ type: 'bg_irc_pick', channel: 'kickchan', id: 'k1', hsEmotes: m.hsEmotes }])
  })

  test('a kick room name keeps its hyphen, a bad one holds nothing', () => {
    const r = bg()
    r.bgIrcLivePick(kframe('hi YEPPERS', { channel: 'kick-chan' }))
    const d = kdata('hi YEPPERS', { channel: 'kick-chan' })
    r.bgKickBornWithPick(d)
    expect(d.hsEmotes.YEPPERS.url).toBe(XMAS_URL)
  })

  test('the sender files it as kick: platform on the frame, the wire text, the slug', () => {
    const sent = []
    const { hsPendingRefsSend } = new Function(
      'safeSendMessage',
      'lawStored',
      `${fn('hsPendingRefsSend', readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'hs-origins.js'), 'utf8'))}\nreturn { hsPendingRefsSend }`,
    )(
      (m) => sent.push(m),
      (r) => r,
    )
    hsPendingRefsSend('hi YEPPERS', 'Kick-Chan', { YEPPERS: { p: '7tv', id: XMAS } }, 'kick')
    expect(sent[0].data).toEqual({
      type: 'chat:pending_refs',
      text: 'hi YEPPERS',
      channel: 'kick-chan',
      platform: 'kick',
      refs: { YEPPERS: { p: '7tv', id: XMAS } },
    })
  })
})
