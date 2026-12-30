// a push that says one room's one set changed (channel-emotes:changed): the real worker reads that set and no other,
// tells the tabs only the usual emote update (no reload message, nothing that writes a box or moves a scroll),
// ignores a frame it cannot trust, and a room no tab holds is left alone. the timers stay as the fallback.

import { afterEach, describe, expect, test } from 'bun:test'
import { bootSw, disposeAll, json, tabSender } from './harness/sw.js'

afterEach(disposeAll)

const AUTH = { name: 'auth', value: 'tok', domain: 'heatsync.org' }
const TAB_URL = 'https://www.twitch.tv/vorbo'
const sender = tabSender(7, TAB_URL)
const MIN = 60_000
const STV = { id: '01ABCDEFGHJKMNPQRSTVWXYZ01', name: 'SEVENone', flags: 0, data: { animated: false } }

function providers(sw) {
  const state = {
    ffz: [{ id: 11, name: 'FFZone', urls: { 1: '//cdn.frankerfacez.com/emote/11/1' } }],
    bttv: [{ id: 'b1', code: 'BTTVone', animated: false }],
  }
  sw.net.on(/^https:\/\/heatsync\.org\/api\/emotes\/user\/vorbo(\?|$)/, () => json({ emotes: [] }))
  sw.net.on('https://api.betterttv.net/3/cached/users/twitch/1', () =>
    json({ channelEmotes: state.bttv, sharedEmotes: [] }),
  )
  sw.net.on('https://api.frankerfacez.com/v1/room/vorbo', () => json({ sets: { 1: { emoticons: state.ffz } } }))
  sw.net.on('https://7tv.io/v3/users/twitch/1', () => json({ emote_set: { id: 'set-vorbo', emotes: [STV] } }))
  sw.net.on('https://heatsync.org/api/emotes/twitch/channel/vorbo', () => json({ emotes: [], count: 0 }))
  sw.net.on(/heatsync\.org\/api\/channel\/vorbo\/emotes/, json({ emotes: [] }))
  sw.net.on('https://gql.twitch.tv/gql', () => json({ data: { user: { id: '1' } } }))
  sw.net.on(/^https:\/\/heatsync\.org\/api\/emotes(\?|$)/, () => json({ emotes: [] }))
  sw.net.on(/^https:\/\/heatsync\.org\/api\/user\/emotes(\?|$)/, () => json({ emotes: [] }))
  sw.net.on(/^https:\/\/heatsync\.org\/api\/emote-flags/, () => json({ flags: {} }))
  return state
}

async function warmed() {
  const sw = await bootSw({ cookies: [AUTH], tabs: [{ id: 7, url: TAB_URL }], sockets: 'open' })
  const state = providers(sw)
  await sw.send({ type: 'join_channel', platform: 'twitch', channel: 'vorbo', channelId: '1' }, sender)
  await sw.advance(5 * MIN)
  return { sw, state }
}

const frame = (sw, f) => sw.socket('heatsync.org').receive({ type: 'channel-emotes:changed', ...f })
const looks = (sw) => ({
  ffz: sw.net.callsTo('api.frankerfacez.com').length,
  bttv: sw.net.callsTo('api.betterttv.net').length,
  stv: sw.net.callsTo('7tv.io').length,
})

describe('channel-emotes:changed', () => {
  test('reads only the named set at once and tells the tabs one emote update, nothing else', async () => {
    const { sw, state } = await warmed()
    state.ffz = [...state.ffz, { id: 12, name: 'FFZtwo', urls: { 1: '//cdn.frankerfacez.com/emote/12/1' } }]
    const before = looks(sw)
    const from = sw.tabMessages.length
    frame(sw, { platform: 'twitch', channel: 'vorbo', provider: 'ffz' })
    await sw.advance(2000)
    const after = looks(sw)
    expect(after.ffz).toBe(before.ffz + 1)
    expect(after.bttv).toBe(before.bttv)
    expect(after.stv).toBe(before.stv)
    const told = sw.tabMessages.slice(from).map((m) => m.message.type)
    expect(told).toContain('channel_emotes_update')
    expect(told.filter((t) => t === 'channel_emotes_update')).toHaveLength(1)
    for (const t of told) expect(['channel_emotes_update', 'channel_emote_added']).toContain(t)
    const last = sw.broadcasts('channel_emotes_update', 7).at(-1).message
    expect(last.emotes.map((e) => e.name)).toContain('FFZtwo')
    expect(last.emotes.map((e) => e.name)).toContain('BTTVone')
  })

  test('the bttv set alone: ffz and 7tv are not asked', async () => {
    const { sw, state } = await warmed()
    state.bttv = [...state.bttv, { id: 'b2', code: 'BTTVtwo', animated: false }]
    const before = looks(sw)
    frame(sw, { platform: 'twitch', channel: 'Vorbo', provider: 'bttv' })
    await sw.advance(2000)
    const after = looks(sw)
    expect(after.bttv).toBe(before.bttv + 1)
    expect(after.ffz).toBe(before.ffz)
    expect(
      sw
        .broadcasts('channel_emotes_update', 7)
        .at(-1)
        .message.emotes.map((e) => e.name),
    ).toContain('BTTVtwo')
  })

  test('the same set pushed again inside five seconds is read once', async () => {
    const { sw } = await warmed()
    const before = looks(sw)
    for (let i = 0; i < 4; i++) frame(sw, { platform: 'twitch', channel: 'vorbo', provider: 'ffz' })
    await sw.advance(1000)
    expect(looks(sw).ffz).toBe(before.ffz + 1)
  })

  test('a room no tab holds, an unknown platform or provider, a bad name: nothing is asked', async () => {
    const { sw } = await warmed()
    const before = looks(sw)
    const calls = sw.net.calls.length
    frame(sw, { platform: 'twitch', channel: 'nobodyhere', provider: 'ffz' })
    frame(sw, { platform: 'mixer', channel: 'vorbo', provider: 'ffz' })
    frame(sw, { platform: 'twitch', channel: 'vorbo', provider: 'evil' })
    frame(sw, { platform: 'twitch', channel: '../../x', provider: 'ffz' })
    frame(sw, { platform: 'twitch', provider: 'ffz' })
    await sw.advance(2000)
    expect(looks(sw)).toEqual(before)
    expect(sw.net.calls.length).toBe(calls)
  })

  test('a provider that does not answer leaves what the tabs hold', async () => {
    const { sw } = await warmed()
    sw.net.on('https://api.frankerfacez.com/v1/room/vorbo', () => new Response('x', { status: 503 }))
    const from = sw.tabMessages.length
    frame(sw, { platform: 'twitch', channel: 'vorbo', provider: 'ffz' })
    await sw.advance(2000)
    expect(sw.tabMessages.slice(from).filter((m) => m.message.type === 'channel_emotes_update')).toHaveLength(0)
  })
})
