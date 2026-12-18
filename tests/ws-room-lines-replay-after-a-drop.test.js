/**
 * A room frame the socket missed while it was down comes back, once.
 *
 * The server stamps every room frame with the room (_ch) and a running number (_seq) and keeps the last
 * hundred of each room for half an hour; a socket that sends ack:channels with the newest number it saw
 * per room gets the rest sent again. The worker never asked, so a server-relayed youtube or kick line, a
 * chat:origin, a pin or a stream event fanned to its rooms during a drop was lost. Real worker, fake socket.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { bootSw, disposeAll, tabSender } from './harness/sw.js'

afterEach(disposeAll)

const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJpZCI6InUxIn0.c2lnbmF0dXJlMQ'
const TAB_URL = 'https://www.twitch.tv/kripp'
const tab = tabSender(7, TAB_URL)

async function boot(opts = {}) {
  const sw = await bootSw({
    cookies: [{ name: 'auth', value: TOKEN, domain: 'heatsync.org' }],
    tabs: [{ id: 7, url: TAB_URL }],
    ...opts,
  })
  await sw.advance(5_001)
  return sw
}

const join = (sw, platform, channel) =>
  sw.send({ type: 'ws_send', data: { type: 'channel:join', platform, channel } }, tab)
/** a room frame as the server stamps it: a chat:origin line, drawn as one chat_origin broadcast */
const origin = (room, seq, id) => ({
  type: 'chat:origin',
  platform: room.split('/')[0],
  channel: room.split('/')[1],
  messageId: id,
  origin: 'heatsync',
  sendId: `s-${id}`,
  _seq: seq,
  _ch: room,
})
const drawn = async (sw) => {
  await sw.settle()
  return sw.broadcasts('chat_origin').map((m) => m.message.id)
}
const acks = (ws) => ws.frames.filter((f) => f.type === 'ack:channels')

/** the socket drops, the worker reconnects, the burst has gone out */
async function dropAndReturn(sw) {
  sw.socket().drop()
  await sw.settle()
  await sw.advance(30_000)
  const ws = sw.socket()
  if (ws.readyState === 0) await sw.connect()
  await sw.advance(3_000)
  return sw.socket()
}

describe('ack:channels after a drop', () => {
  test('the newest number seen per joined room is asked for once the rooms are rejoined', async () => {
    const sw = await boot()
    const first = await sw.connect()
    await join(sw, 'twitch', 'owner')
    await join(sw, 'kick', 'xqc')
    await sw.advance(1_000)
    first.receive(origin('twitch/owner', 4, 'a'))
    first.receive(origin('twitch/owner', 5, 'b'))
    first.receive(origin('kick/xqc', 9, 'c'))
    expect(acks(first)).toEqual([]) // the first connect asks for nothing
    const second = await dropAndReturn(sw)
    expect(second).not.toBe(first)
    const [ack] = acks(second)
    expect(ack.channels).toEqual(
      expect.arrayContaining([
        { channel: 'twitch/owner', lastSeq: 5 },
        { channel: 'kick/xqc', lastSeq: 9 },
      ]),
    )
    expect(acks(second)).toHaveLength(1) // one frame, not one per room
    // it follows the joins on the wire
    const kinds = second.frames.map((f) => f.type)
    expect(kinds.lastIndexOf('channel:join')).toBeLessThan(kinds.indexOf('ack:channels'))
  })

  test('a line the server replays after the drop is drawn; one already drawn is not drawn twice', async () => {
    const sw = await boot()
    const first = await sw.connect()
    await join(sw, 'twitch', 'owner')
    await sw.advance(1_000)
    first.receive(origin('twitch/owner', 1, 'a'))
    const second = await dropAndReturn(sw)
    // a live frame beat the replay: 3 came first, then the replay of 2 and 3
    second.receive(origin('twitch/owner', 3, 'c'))
    second.receive(origin('twitch/owner', 2, 'b'))
    second.receive(origin('twitch/owner', 3, 'c'))
    expect(await drawn(sw)).toEqual(['a', 'c', 'b'])
  })

  test('a replay may arrive as one batch frame; each line inside is held to the same rule', async () => {
    const sw = await boot()
    const first = await sw.connect()
    await join(sw, 'twitch', 'owner')
    await sw.advance(1_000)
    first.receive(origin('twitch/owner', 1, 'a'))
    const second = await dropAndReturn(sw)
    second.receive({ type: 'batch', messages: [origin('twitch/owner', 2, 'b'), origin('twitch/owner', 2, 'b')] })
    expect(await drawn(sw)).toEqual(['a', 'b'])
  })

  test('a room joined after the drop has no number to ask from, and is not asked for', async () => {
    const sw = await boot()
    const first = await sw.connect()
    await join(sw, 'twitch', 'owner')
    await sw.advance(1_000)
    first.receive(origin('twitch/owner', 2, 'a'))
    const second = await dropAndReturn(sw)
    await join(sw, 'kick', 'xqc')
    await sw.advance(1_000)
    second.receive(origin('kick/xqc', 1, 'k'))
    expect(await drawn(sw)).toEqual(['a', 'k'])
    expect(acks(second)[0].channels).toEqual([{ channel: 'twitch/owner', lastSeq: 2 }])
  })

  test('a room left before the drop is not asked for, and a rejoin starts clean', async () => {
    const sw = await boot()
    const first = await sw.connect()
    await join(sw, 'twitch', 'owner')
    await join(sw, 'kick', 'xqc')
    await sw.advance(1_000)
    first.receive(origin('twitch/owner', 2, 'a'))
    first.receive(origin('kick/xqc', 7, 'k'))
    await sw.send({ type: 'ws_send', data: { type: 'channel:leave', platform: 'kick', channel: 'xqc' } }, tab)
    await sw.advance(1_000)
    const second = await dropAndReturn(sw)
    expect(acks(second)[0].channels).toEqual([{ channel: 'twitch/owner', lastSeq: 2 }])
  })

  test('a room that was quiet for half an hour starts its numbers again: new low numbers are drawn', async () => {
    const sw = await boot()
    const first = await sw.connect()
    await join(sw, 'twitch', 'owner')
    await sw.advance(1_000)
    first.receive(origin('twitch/owner', 40, 'old'))
    first.receive(origin('twitch/owner', 41, 'old2'))
    for (let i = 0; i < 100; i++) {
      first.receive({ type: 'pong' })
      await sw.advance(20_000)
    }
    first.receive(origin('twitch/owner', 1, 'fresh'))
    first.receive(origin('twitch/owner', 2, 'fresh2'))
    expect(await drawn(sw)).toEqual(['old', 'old2', 'fresh', 'fresh2'])
    const second = await dropAndReturn(sw)
    expect(acks(second)[0].channels).toEqual([{ channel: 'twitch/owner', lastSeq: 2 }])
  })

  /** the room is quiet this long, the socket kept alive */
  const quiet = async (sw, ws, ms) => {
    for (let t = 0; t < ms; t += 20_000) {
      ws.receive({ type: 'pong' })
      await sw.advance(20_000)
    }
  }

  test('the numbers may start again 29 minutes after the last frame (the server keeps them a little under half an hour): drawn', async () => {
    const sw = await boot()
    const first = await sw.connect()
    await join(sw, 'twitch', 'owner')
    await sw.advance(1_000)
    for (let i = 1; i <= 5; i++) first.receive(origin('twitch/owner', i, `old${i}`))
    await quiet(sw, first, 29 * 60_000 + 20_000)
    first.receive(origin('twitch/owner', 1, 'fresh1'))
    first.receive(origin('twitch/owner', 2, 'fresh2'))
    expect((await drawn(sw)).slice(5)).toEqual(['fresh1', 'fresh2'])
  })

  test("a number far below the room's newest is a restart: the room starts over, and a rejoin asks from the new number", async () => {
    const sw = await boot()
    const first = await sw.connect()
    await join(sw, 'twitch', 'owner')
    await sw.advance(1_000)
    for (let i = 4000; i < 4003; i++) first.receive(origin('twitch/owner', i, `old${i}`))
    first.receive(origin('twitch/owner', 1, 'fresh1')) // a flushed counter
    first.receive(origin('twitch/owner', 2, 'fresh2'))
    first.receive(origin('twitch/owner', 2, 'fresh2')) // a replay of it is still held
    expect((await drawn(sw)).slice(3)).toEqual(['fresh1', 'fresh2'])
    const second = await dropAndReturn(sw)
    expect(acks(second)[0].channels).toEqual([{ channel: 'twitch/owner', lastSeq: 2 }])
  })

  test('a number the room drew a minute ago is not a replay any more: a restart with a small number is drawn', async () => {
    const sw = await boot()
    const first = await sw.connect()
    await join(sw, 'twitch', 'owner')
    await sw.advance(1_000)
    for (let i = 1; i <= 3; i++) first.receive(origin('twitch/owner', i, `old${i}`))
    first.receive(origin('twitch/owner', 2, 'burst')) // inside the minute: a replay
    await quiet(sw, first, 2 * 60_000)
    first.receive(origin('twitch/owner', 1, 'again1'))
    first.receive(origin('twitch/owner', 2, 'again2'))
    expect((await drawn(sw)).slice(3)).toEqual(['again1', 'again2'])
  })

  test('two workers numbering one room from 1: a number seen in the last minute is held back, after that it is drawn', async () => {
    const sw = await boot()
    const first = await sw.connect()
    await join(sw, 'twitch', 'owner')
    await sw.advance(1_000)
    // worker A says 1 2 3, worker B says 1 2 3: nothing tells the second set from replays but the number
    for (const [k, n] of [
      ['a1', 1],
      ['a2', 2],
      ['a3', 3],
      ['b1', 1],
      ['b2', 2],
      ['b3', 3],
    ])
      first.receive(origin('twitch/owner', n, k))
    await quiet(sw, first, 2 * 60_000)
    for (const [k, n] of [
      ['c3', 3],
      ['d3', 3],
      ['d5', 5],
    ])
      first.receive(origin('twitch/owner', n, k))
    // what is lost is only a number's second sight inside a minute; the rest is drawn
    expect(await drawn(sw)).toEqual(['a1', 'a2', 'a3', 'c3', 'd5'])
  })

  test('frames with no number (account pushes) are never held back', async () => {
    const sw = await boot()
    const first = await sw.connect()
    await join(sw, 'twitch', 'owner')
    await sw.advance(1_000)
    const bare = { type: 'chat:origin', platform: 'twitch', channel: 'owner', messageId: 'z', origin: 'heatsync' }
    first.receive(bare)
    first.receive(bare)
    expect(await drawn(sw)).toEqual(['z', 'z'])
  })
})

describe('a worker the browser stopped and started again', () => {
  test('keeps where each room was and asks from there', async () => {
    const sw = await boot()
    const first = await sw.connect()
    await join(sw, 'twitch', 'owner')
    await sw.advance(1_000)
    first.receive(origin('twitch/owner', 12, 'a'))
    await sw.advance(3_000) // the numbers are saved a moment after they move
    const sw2 = await sw.restart()
    await sw2.advance(5_001)
    const ws = await sw2.connect()
    await sw2.advance(3_000)
    expect(acks(ws)[0].channels).toEqual([{ channel: 'twitch/owner', lastSeq: 12 }])
  })
})
