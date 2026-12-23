/**
 * A sender's pick reaches a viewer live. The server tells the room what a line was SENT with (`chat:refs`);
 * the background (the REAL bgIrcLivePick, bgIrcHeldPick, bgIrcAdoptPicks, bgIrcHistoryRefs carved out of the
 * parts) puts it on the ring's copy of the line and relays it, and the tab (the REAL hsLivePick) puts it on the
 * row it holds and redraws it. Signed in or not: nothing here reads a login. Before this a signed-out reader
 * drew the room's YEPPERS for a christmas pick until a reload (nl_kripp, 2026-12-07).
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bgSource } from './bg-src.js'
import { CW_LIB } from './helpers/ticket-lib.js'

const SRC = bgSource()
function fn(name, src = SRC) {
  const a = src.indexOf(`function ${name}(`)
  if (a === -1) throw new Error(`${name} not found`)
  return src.slice(a, src.indexOf('\n}\n', a) + 3)
}
const XMAS = '01FNXTBTSR0001BCZZ99DVHQN2'
const ROOM = '01F9QA364G000FDKMANSA0PZ5D'

function bg() {
  const sent = []
  const buf = []
  const make = new Function(
    'API_URL',
    'BG_IRC',
    'bgIrcBroadcast',
    'bgIrcPersistChannel',
    'bgIrcSafeChannel',
    `const bgPicksHeld = new Map(); const BG_PICKS_HELD_MAX = 300
const bgPendingPicks = new Map(); const BG_PENDING_MAX = 200; const BG_PENDING_TTL_MS = 30000
${CW_LIB}\n${fn('absUrl')}\n${fn('bgIrcHistoryRefs')}\n${fn('bgIrcAdoptPicks')}\n${fn('bgPendingTextKey')}\n${fn('bgPendingKeysOf')}\n${fn('bgPendingPickFor')}\n${fn('bgIrcHeldPick')}\n${fn('bgIrcPendingPick')}\n${fn('bgIrcLivePick')}
return { bgIrcLivePick, bgIrcHeldPick }`,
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
  )
  return { ...api, sent, buf }
}
const frame = (messageId, id = XMAS) => ({
  type: 'chat:refs',
  platform: 'twitch',
  channel: 'nl_kripp',
  messageId,
  refs: { YEPPERS: { p: '7tv', id } },
})

describe('background: chat:refs', () => {
  test('the line in the ring takes the pick over a name-match, and the open chats are told', () => {
    const { bgIrcLivePick, sent, buf } = bg()
    const row = {
      id: 'm1',
      hsEmotes: { YEPPERS: { url: `https://cdn.7tv.app/emote/${ROOM}/1x.webp`, provider: '7tv' } },
    }
    buf.push(row)
    bgIrcLivePick(frame('m1'))
    expect(row.hsEmotes.YEPPERS.url).toBe(`https://cdn.7tv.app/emote/${XMAS}/1x.webp`)
    expect(sent).toEqual([{ type: 'bg_irc_pick', channel: 'nl_kripp', id: 'm1', hsEmotes: row.hsEmotes }])
  })

  test('a line that has not come yet is born with the pick', () => {
    const { bgIrcLivePick, bgIrcHeldPick } = bg()
    bgIrcLivePick(frame('m2'))
    const later = { id: 'm2', channel: 'nl_kripp', text: 'YEPPERS' }
    bgIrcHeldPick(later)
    expect(later.hsEmotes.YEPPERS.url).toBe(`https://cdn.7tv.app/emote/${XMAS}/1x.webp`)
    const other = { id: 'm3', channel: 'nl_kripp', text: 'YEPPERS' }
    bgIrcHeldPick(other)
    expect(other.hsEmotes).toBeUndefined()
  })

  test('another platform, a missing id or junk refs change nothing', () => {
    const { bgIrcLivePick, sent } = bg()
    bgIrcLivePick({ ...frame('m1'), platform: 'kick' })
    bgIrcLivePick({ ...frame('m1'), messageId: '' })
    bgIrcLivePick({ ...frame('m1'), refs: [1] })
    expect(sent).toEqual([])
  })
})

describe('tab: bg_irc_pick', () => {
  const TAB = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'live-picks.js'), 'utf8')
  function tab(rows) {
    let reprocessed = 0
    const { hsLivePick } = new Function(
      'irc',
      'queueImmediateReprocess',
      `${fn('livePickAdopt', TAB)}\n${fn('hsLivePick', TAB)}\nreturn { hsLivePick }`,
    )({ getMessages: () => rows }, () => reprocessed++)
    return { hsLivePick, count: () => reprocessed }
  }
  const hs = { YEPPERS: { url: `https://cdn.7tv.app/emote/${XMAS}/1x.webp`, provider: '7tv', zeroWidth: false } }

  test("a kick row is found in the kick chat, not only twitch's", () => {
    let reprocessed = 0
    const { hsLivePick } = new Function(
      'irc',
      'kickChat',
      'queueImmediateReprocess',
      `${fn('livePickAdopt', TAB)}\n${fn('hsLivePick', TAB)}\nreturn { hsLivePick }`,
    )({ getMessages: () => [] }, { getMessages: (c) => (c === 'kickchan' ? [row] : []) }, () => reprocessed++)
    const row = {
      id: 'k1',
      _renderedHtml: '<b>x</b>',
      hsEmotes: { YEPPERS: { url: 'https://x/room.webp', provider: '7tv' } },
    }
    hsLivePick({ channel: 'KickChan', id: 'k1', hsEmotes: hs })
    expect(row.hsEmotes.YEPPERS.url).toBe(hs.YEPPERS.url)
    expect(row._renderedHtml).toBeNull()
    expect(reprocessed).toBe(1)
  })

  test('the row on screen takes the pick, drops its drawn html and is redrawn once', () => {
    const row = {
      id: 'm1',
      _renderedHtml: '<b>x</b>',
      hsEmotes: { YEPPERS: { url: 'https://x/room.webp', provider: '7tv' } },
    }
    const { hsLivePick, count } = tab([row])
    hsLivePick({ channel: 'nl_kripp', id: 'm1', hsEmotes: hs })
    expect(row.hsEmotes.YEPPERS.url).toContain(XMAS)
    expect(row._renderedHtml).toBeNull()
    expect(count()).toBe(1)
    hsLivePick({ channel: 'nl_kripp', id: 'm1', hsEmotes: hs })
    expect(count()).toBe(1)
  })

  test('a row with no refs at all gets them; another id is untouched', () => {
    const a = { id: 'm1' }
    const b = { id: 'm2' }
    const { hsLivePick } = tab([a, b])
    hsLivePick({ channel: 'nl_kripp', id: 'm1', hsEmotes: hs })
    expect(a.hsEmotes.YEPPERS.provider).toBe('7tv')
    expect(b.hsEmotes).toBeUndefined()
  })
})

test('the wiring: the background relays chat:refs and the tab hears bg_irc_pick, no login read on the way', () => {
  expect(SRC).toContain("case 'chat:refs':")
  expect(readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-storage.js'), 'utf8')).toContain(
    "msg.type === 'bg_irc_pick'",
  )
  expect(readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'live-picks.js'), 'utf8')).not.toContain(
    'hsAuthToken',
  )
})
