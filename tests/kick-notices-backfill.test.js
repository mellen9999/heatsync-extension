/**
 * a kick room's history shows the server's day of celebrations. on joining a room the server
 * sends one `kick-notices-backfill` frame (the last day's subs, gifts and KICKs, oldest first).
 * the extension dropped it, so a room opened after a gift showed none of that day's gifts, and the
 * site did. the worker bounds the frame and files rows in history; the page draws them in time
 * order and a notice that also came live is one line, not two.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..', 'src')
const WIRE = readFileSync(join(SRC, 'lib', 'kick-send-wire.js'), 'utf8')
const KICKYT = readFileSync(join(SRC, 'background', '10-kick-yt.js'), 'utf8')
const WS = readFileSync(join(SRC, 'background', '05-ws.js'), 'utf8')
const IRC = readFileSync(join(SRC, 'multichat', 'irc.js'), 'utf8')

const cut = (src, from, to) => {
  const i = src.indexOf(from)
  const j = src.indexOf(to, i)
  if (i < 0 || j < 0) throw new Error(`cannot carve ${from}`)
  return src.slice(i, j)
}

const worker = new Function(`${WIRE.replace(/^export\s+/gm, '')}
${cut(KICKYT, 'function kpStr(', 'function _kpEventParse(')}
${cut(KICKYT, 'function giftNames(', 'function kickNoticesMerge(')}
${cut(KICKYT, 'function kickNoticesMerge(', '\n}\n') + '\n}'}
return { kickNoticeRows, kickNoticesMerge, kickNoticeKey }`)()

// the pieces above sit in irc.js in this order: kickNoteText, kickSubLine, KICK_SUB_NOTICE_ID, kickKicksLine, kickNoticeFill
const pageFill = (() => {
  const body = `${cut(IRC, 'function kickNoteText(', 'function parseTags(')}\nreturn { kickNoticeFill }`
  return new Function('t', body)((k, a) => `${k}:${(a || []).join('|')}`)
})()

const NOW = 1_800_000_000_000
const ring = (rows = []) => {
  const items = [...rows]
  return {
    getAll: () => items.slice(),
    clear: () => {
      items.length = 0
    },
    push: (m) => items.push(m),
  }
}
const sub = (o = {}) => ({
  type: 'kick-sub-event',
  platform: 'kick',
  channel: 'room',
  id: 'kn-1',
  timestamp: NOW - 60_000,
  username: 'alice',
  eventType: 'new',
  months: 1,
  message: 'alice subscribed',
  ...o,
})
const kicks = (o = {}) => ({
  type: 'kick-kicks-event',
  platform: 'kick',
  channel: 'room',
  id: 'kn-2',
  timestamp: NOW - 30_000,
  username: 'bob',
  amount: 100,
  giftName: 'Rage Quit',
  message: 'gg',
  ...o,
})

describe('the worker takes the frame', () => {
  test('05-ws.js handles the frame type and files it in the kick ring', () => {
    const at = WS.indexOf("case 'kick-notices-backfill':")
    expect(at).toBeGreaterThan(0)
    const body = WS.slice(at, WS.indexOf("case 'chat:origin':", at))
    expect(body).toContain('kickNoticeRows(msg, Date.now())')
    expect(body).toContain('kickNoticesMerge(')
    expect(body).toContain("type: 'bg_kick_history_merged'")
    expect(body).toContain('bgKickPersistChannel(')
  })
  test('one history row per notice, oldest first kept, carrying a plain descriptor', () => {
    const rows = worker.kickNoticeRows({ channel: 'Room', notices: [sub(), kicks()] }, NOW)
    expect(rows.map((r) => [r.id, r.channel, r.type, r.isHistory, r.kickNotice.kind])).toEqual([
      ['kn-1', 'room', 'usernotice', true, 'sub'],
      ['kn-2', 'room', 'usernotice', true, 'kicks'],
    ])
    expect(rows[0].time).toBe(NOW - 60_000)
  })
})

describe('every string and count is bounded', () => {
  test('a channel name is cut at 50 and lowercased', () => {
    const rows = worker.kickNoticeRows({ channel: `R${'x'.repeat(5000)}`, notices: [sub()] }, NOW)
    expect(rows[0].channel).toBe(`r${'x'.repeat(49)}`)
  })
  test('a real channel with oversized fields', () => {
    const big = 'x'.repeat(5000)
    const [s, k] = worker.kickNoticeRows(
      {
        channel: 'room',
        notices: [
          sub({
            id: big,
            username: big,
            message: big,
            eventType: big,
            gifter: big,
            months: 7.9,
            giftees: Array.from({ length: 500 }, (_, i) => `g${i}${big}`),
          }),
          kicks({ username: big, giftName: big, message: big, amount: -5 }),
        ],
      },
      NOW,
    )
    expect(s.id.length).toBe(40)
    expect(s.kickNotice.username.length).toBe(60)
    expect(s.kickNotice.message.length).toBe(300)
    expect(s.kickNotice.eventType.length).toBe(16)
    expect(s.kickNotice.gifter.length).toBe(60)
    expect(s.kickNotice.months).toBe(7)
    expect(s.kickNotice.giftees).toHaveLength(10)
    expect(s.kickNotice.giftees.every((g) => g.length <= 50)).toBe(true)
    expect(k.kickNotice.giftName.length).toBe(60)
    expect(k.kickNotice.amount).toBe(0)
  })
  test('at most 100 notices, only the two types, no usable time = dropped, junk never throws', () => {
    const many = Array.from({ length: 400 }, (_, i) =>
      sub({ id: `kn-${i}`, username: `u${i}`, timestamp: NOW - i * 1000 - 1 }),
    )
    expect(worker.kickNoticeRows({ channel: 'room', notices: many }, NOW)).toHaveLength(100)
    const junk = [
      null,
      7,
      'x',
      {},
      { type: 'chat' },
      sub({ timestamp: 'soon' }),
      sub({ timestamp: NOW + 9e9 }),
      sub({ timestamp: 1 }),
    ]
    expect(worker.kickNoticeRows({ channel: 'room', notices: junk }, NOW)).toEqual([])
    expect(worker.kickNoticeRows({ channel: 'room', notices: 'no' }, NOW)).toEqual([])
    expect(worker.kickNoticeRows(null, NOW)).toEqual([])
  })
})

describe('no double, and the history stays in time order', () => {
  test('the same notice twice (a second frame) is filed once', () => {
    const buf = ring()
    const rows = worker.kickNoticeRows({ channel: 'room', notices: [sub(), kicks()] }, NOW)
    expect(worker.kickNoticesMerge(buf, rows)).toBe(2)
    expect(
      worker.kickNoticesMerge(buf, worker.kickNoticeRows({ channel: 'room', notices: [sub(), kicks()] }, NOW)),
    ).toBe(0)
    expect(buf.getAll()).toHaveLength(2)
  })
  test('a live notice that carried the id is not filed again', () => {
    const buf = ring([{ id: 'kn-1', time: NOW - 59_000, type: 'usernotice', user: 'alice' }])
    expect(worker.kickNoticesMerge(buf, worker.kickNoticeRows({ channel: 'room', notices: [sub()] }, NOW))).toBe(0)
  })
  test('a live notice with no id is the same line when its key and time match', () => {
    const key = worker.kickNoticeKey({ kind: 'sub', channel: 'room', username: 'alice', eventType: 'new', months: 1 })
    const buf = ring([{ id: '', time: NOW - 58_000, type: 'usernotice', user: 'alice', nkey: key }])
    expect(worker.kickNoticesMerge(buf, worker.kickNoticeRows({ channel: 'room', notices: [sub()] }, NOW))).toBe(0)
    // the tap's first sub says months 1, the server's `new` none: one kind
    expect(key).toBe(worker.kickNoticeKey({ kind: 'sub', channel: 'ROOM', username: 'alice', eventType: 'new' }))
    // two real gifts of the same size, an hour apart, are two lines
    const far = ring([{ id: '', time: NOW - 3_600_000, type: 'usernotice', user: 'alice', nkey: key }])
    expect(worker.kickNoticesMerge(far, worker.kickNoticeRows({ channel: 'room', notices: [sub()] }, NOW))).toBe(1)
  })
  test('a 40-person gift live matches its 10-person replay', () => {
    const live = { kind: 'sub', channel: 'room', username: 'a', eventType: 'gift', giftees: Array(40).fill('g') }
    const replay = { ...live, giftees: Array(10).fill('g') }
    expect(worker.kickNoticeKey(live)).toBe(worker.kickNoticeKey(replay))
  })
  test('a notice older than the oldest history row goes above it', () => {
    const buf = ring([
      { id: 'm1', time: NOW - 20_000, user: 'carol', text: 'hi' },
      { id: 'm2', time: NOW - 10_000, user: 'dave', text: 'yo' },
    ])
    worker.kickNoticesMerge(
      buf,
      worker.kickNoticeRows({ channel: 'room', notices: [sub({ timestamp: NOW - 3_600_000 }), kicks()] }, NOW),
    )
    expect(buf.getAll().map((m) => m.id)).toEqual(['kn-1', 'kn-2', 'm1', 'm2'])
  })
})

describe('the page draws a replayed notice like a live one', () => {
  test('a sub: the line, the green, the sub notice id', () => {
    const [row] = worker.kickNoticeRows(
      { channel: 'room', notices: [sub({ eventType: 'gift', message: 'alice gifted 2 subs', giftees: ['x', 'y'] })] },
      NOW,
    )
    pageFill.kickNoticeFill(row)
    expect(row.systemMsg).toBe('alice gifted 2 subs → x, y')
    expect(row.color).toBe('#53fc18')
    expect(row.msgId).toBe('channel.subscription.gifts')
  })
  test('KICKs: the gold line, with the gift name and the words', () => {
    const [row] = worker.kickNoticeRows({ channel: 'room', notices: [kicks()] }, NOW)
    pageFill.kickNoticeFill(row)
    expect(row.systemMsg).toBe('mc_ircx_gift_kicks_named:bob|100|Rage Quit')
    expect(row.color).toBe('#ffd700')
    expect(row.msgId).toBe('kicks_gifted')
    expect(row.kicksEvent).toBe(true)
    expect(row.text).toBe('gg')
  })
  test('a chat row or an already drawn row passes untouched', () => {
    const chat = { user: 'a', text: 'hi' }
    expect(pageFill.kickNoticeFill(chat)).toEqual({ user: 'a', text: 'hi' })
  })
  test('both history loops fill, and a notice never sets the chatter its green', () => {
    expect(IRC.match(/^\s+kickNoticeFill\(m\)/gm)).toHaveLength(2)
    expect(IRC.match(/if \(m\.user && !noticed\)/g)).toHaveLength(2)
  })
  test('the live rows carry the notice id and key, the ring keeps the key', () => {
    expect(IRC.match(/id: message\.nid \|\| ''/g)).toHaveLength(2)
    expect(IRC.match(/nkey: kickNoticeKey\(/g)).toHaveLength(2)
    expect(KICKYT).toContain('nkey: 160')
    expect(WS.match(/nid: kpStr\(msg\.id, 40\)/g)).toHaveLength(2)
  })
})
