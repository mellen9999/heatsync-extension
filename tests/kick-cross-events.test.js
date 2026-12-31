// event rows on a kick room, seen from a merged kick+twitch / kick+youtube tab, no heatsync account: a kick sub, a gifted
// sub and a raid in reach the tab as the SAME event shapes twitch's rows are built from (platform kick, the kick channel
// named), and a kick-only sub is never dressed as a twitch one. "went live / switched to X" is the one shared sentence
// every platform's stream event is worded by. Real source: the kick tap's handlers in src/background/10-kick-yt.js and
// src/lib/stream-event-text.js, run against a scripted frame.
import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const BG = bgSource()
function fn(name) {
  const a = BG.indexOf(`function ${name}(`)
  if (a < 0) throw new Error(`${name} moved`)
  return BG.slice(a, BG.indexOf('\n}', a) + 2)
}
function tap() {
  const sent = []
  const api = new Function(
    'sent',
    `const _kpEventStats = { subs: 0, gifts: 0, raids: 0, dropped: 0 }
     const broadcastToTabs = (m) => sent.push(m)
     const _kpSlugForChatroom = (id) => (id === 777 ? 'kickroom' : null)
     ${['kpStr', 'giftNames', '_kpEventParse', '_kpEventSlug', '_kpHandleSubEvent', '_kpHandleGiftSubEvent', '_kpHandleHostEvent'].map(fn).join('\n')}
     return { _kpHandleSubEvent, _kpHandleGiftSubEvent, _kpHandleHostEvent }`,
  )(sent)
  return { ...api, sent }
}
const frame = (data) => ({ channel: 'chatrooms.777.v2', data: JSON.stringify(data) })

describe('kick event rows reach a merged tab as kick events', () => {
  test('a new sub: a kick_sub_event for the kick room, never a twitch usernotice', () => {
    const k = tap()
    k._kpHandleSubEvent(frame({ chatroom_id: 777, username: 'Fan1', months: 1 }))
    expect(k.sent).toHaveLength(1)
    expect(k.sent[0]).toMatchObject({ type: 'kick_sub_event', channel: 'kickroom', eventType: 'new', username: 'Fan1' })
  })

  test('a gifted sub names its recipients', () => {
    const k = tap()
    k._kpHandleGiftSubEvent(frame({ chatroom_id: 777, gifter_username: 'Big', gifted_usernames: ['a', 'b', 'c'] }))
    expect(k.sent[0]).toMatchObject({ type: 'kick_sub_event', channel: 'kickroom', eventType: 'gift' })
    expect(k.sent[0].giftees).toEqual(['a', 'b', 'c'])
  })

  test('a raid in: the same stream_event twitch raid rows are built from, with the kick channel and the raider named', () => {
    const k = tap()
    k._kpHandleHostEvent(frame({ chatroom_id: 777, host_username: 'raidchan', number_viewers: 42 }))
    expect(k.sent).toEqual([
      {
        type: 'stream_event',
        eventType: 'stream:raid-in',
        platform: 'kick',
        channel: 'kickroom',
        from: 'raidchan',
        viewers: 42,
      },
    ])
  })

  test('a frame for a room this browser does not hold, or with no raider name, makes no row', () => {
    const k = tap()
    k._kpHandleHostEvent({ channel: 'chatrooms.999.v2', data: JSON.stringify({ host_username: 'x' }) })
    k._kpHandleHostEvent(frame({ chatroom_id: 777 }))
    expect(k.sent).toEqual([])
  })
})

describe('"switched —" is one sentence for every platform', () => {
  test('a game change reads the same for a kick, twitch or youtube channel; a repeat of the same game says nothing', async () => {
    const { streamEventBody } = await import('../src/lib/stream-event-text.js')
    expect(streamEventBody('update', { game: 'Chess', prevGame: 'Just Chatting' })).toBe('switched \u2014 Chess')
    expect(streamEventBody('update', { game: 'Chess', prevGame: 'Chess' })).toBe(null)
    expect(streamEventBody('online', { game: 'Chess' })).toBe('went live \u2014 Chess')
    expect(streamEventBody('offline', {})).toBe('went offline')
  })
})
