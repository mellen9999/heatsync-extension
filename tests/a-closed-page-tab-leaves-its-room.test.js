/**
 * Yellow "went live" / "switched" lines for a channel nobody follows and nobody has open (ennortix, 01-02): the
 * person had opened lirik's stream, closed it, and a while later lirik's lines came. The server sends a room's news
 * to every socket still in the room, and the worker let a page tab's room go only when the whole socket dropped:
 * closing the tab, moving to another channel or leaving the platform deleted the tab's booking and never said
 * channel:leave. A fake server here plays the room rule (a frame reaches a socket only while its last join has no
 * leave after it), so what the person would see is what the worker drew. Real worker, real handlers.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { bootSw, disposeAll, json, status, tabSender } from './harness/sw.js'

afterEach(disposeAll)

const AUTH = { name: 'auth', value: 'tok-abc', domain: 'heatsync.org' }
const page = (name) => `https://www.twitch.tv/${name}`

// tab 9 is the reader: a twitch page on no channel, the one that would draw a stranger's line
async function boot(tabs) {
  const sw = await bootSw({ cookies: [AUTH], tabs: [...tabs, { id: 9, url: page('directory') }] })
  sw.net.on(/emotes\/user\//, json({ emotes: [] }))
  sw.net.on(/betterttv|frankerfacez|7tv\.io/, status(404))
  sw.net.on(/helix|gql|emotes\/twitch/, json({ emotes: [] }))
  await sw.connect()
  return sw
}

// the page's content script announcing the channel it is on
const join = (sw, tab, name) =>
  sw.send({ type: 'join_channel', platform: 'twitch', channel: name, channelId: '1' }, tabSender(tab, page(name)))

// the rooms the server holds for this socket: each join, minus what a later leave took away
function rooms(sw) {
  const held = new Set()
  for (const f of sw.socket().frames) {
    if (f.type === 'channel:join') held.add(`${f.platform}/${f.channel}`)
    if (f.type === 'channel:leave') held.delete(`${f.platform}/${f.channel}`)
  }
  return held
}

// the server's room news for `channel`: it reaches the worker only if the socket is in the room
async function news(sw, channel, frame, { inFlight = false } = {}) {
  if (!inFlight && !rooms(sw).has(`twitch/${channel}`)) return
  sw.socket().receive({ platform: 'twitch', channel, ...frame })
  await sw.advance(10)
}
const lines = (sw) => sw.broadcasts('stream_event', 9).length

const SWITCH = { type: 'stream:update', game: 'Just Chatting', prevGame: 'Slots', title: 't', prevTitle: 't' }
const LIVE = { type: 'stream:online', game: 'Just Chatting', title: 't' }

describe('a page tab holds its channel room only while the page is on it', () => {
  test('open a channel, close the tab, a switch and a go-live draw nothing', async () => {
    const sw = await boot([{ id: 7, url: page('lirik') }])
    await join(sw, 7, 'lirik')
    await sw.advance(10)
    // while the tab is open the channel's lines still come
    await news(sw, 'lirik', SWITCH)
    expect(lines(sw)).toBe(1)

    sw.removeTab(7)
    await sw.advance(10)
    expect(rooms(sw).has('twitch/lirik')).toBe(false)
    await news(sw, 'lirik', { ...SWITCH, game: 'Chess', prevGame: 'Just Chatting' })
    await news(sw, 'lirik', LIVE)
    expect(lines(sw)).toBe(1)
  })

  test('the page moving to another channel lets the first one go', async () => {
    const sw = await boot([{ id: 7, url: page('lirik') }])
    await join(sw, 7, 'lirik')
    await join(sw, 7, 'xqc')
    await sw.advance(10)
    expect(rooms(sw).has('twitch/lirik')).toBe(false)
    expect(rooms(sw).has('twitch/xqc')).toBe(true)
    await news(sw, 'lirik', SWITCH)
    expect(lines(sw)).toBe(0)
  })

  test('leaving the platform lets the room go', async () => {
    const sw = await boot([{ id: 7, url: page('lirik') }])
    await join(sw, 7, 'lirik')
    sw.navigateTab(7, 'https://example.org/')
    await sw.advance(10)
    expect(rooms(sw).has('twitch/lirik')).toBe(false)
  })

  test('another tab on the same channel keeps the room until it goes too', async () => {
    const sw = await boot([
      { id: 7, url: page('lirik') },
      { id: 8, url: page('lirik') },
    ])
    await join(sw, 7, 'lirik')
    await join(sw, 8, 'lirik')
    sw.removeTab(7)
    await sw.advance(10)
    expect(rooms(sw).has('twitch/lirik')).toBe(true)
    await news(sw, 'lirik', SWITCH)
    expect(lines(sw)).toBe(1)
    sw.removeTab(8)
    await sw.advance(10)
    expect(rooms(sw).has('twitch/lirik')).toBe(false)
  })

  test('a saved multichat tab on the channel keeps the room when the page closes', async () => {
    const sw = await boot([
      { id: 7, url: page('lirik') },
      { id: 8, url: page('other') },
    ])
    // a saved tab's plain join is permanent
    await sw.send(
      { type: 'ws_send', data: { type: 'channel:join', platform: 'twitch', channel: 'lirik' } },
      tabSender(8, page('other')),
    )
    await join(sw, 7, 'lirik')
    sw.removeTab(7)
    await sw.advance(10)
    expect(rooms(sw).has('twitch/lirik')).toBe(true)
    await news(sw, 'lirik', SWITCH)
    expect(lines(sw)).toBe(1)
    // and it stays on the saved list: nothing is erased
    expect(sw.storage.local.snapshot().joined_extra_channels).toContain('twitch/lirik')
  })

  test('a room frame already on the wire when the room was let go draws nothing', async () => {
    const sw = await boot([{ id: 7, url: page('lirik') }])
    await join(sw, 7, 'lirik')
    sw.removeTab(7)
    await sw.advance(10)
    await news(sw, 'lirik', SWITCH, { inFlight: true })
    await news(sw, 'lirik', LIVE, { inFlight: true })
    expect(lines(sw)).toBe(0)
  })

  test('a room nobody holds never draws, and a held one still does (an open tab, a saved tab)', async () => {
    const sw = await boot([{ id: 7, url: page('lirik') }])
    await join(sw, 7, 'lirik')
    await news(sw, 'lirik', SWITCH, { inFlight: true })
    expect(lines(sw)).toBe(1)
    await news(sw, 'stranger', SWITCH, { inFlight: true })
    expect(lines(sw)).toBe(1)
  })

  test('a followed channel still speaks after its page tab closed (the follow frame is not a room)', async () => {
    const sw = await boot([{ id: 7, url: page('lirik') }])
    await join(sw, 7, 'lirik')
    sw.removeTab(7)
    await sw.advance(10)
    sw.socket().receive({
      type: 'follow:stream:update',
      platform: 'twitch',
      channel: 'lirik',
      game: 'Chess',
      prevGame: 'Slots',
      title: 't',
      prevTitle: 't',
    })
    await sw.advance(10)
    expect(sw.broadcasts('follow_stream_event', 9).length).toBe(1)
  })
})
