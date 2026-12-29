// "ffz is down — showing saved emotes" used to go up on ONE failed answer (a slow reply, a 5xx, a dropped
// connection) and stay until the next full refetch. Now: the saved list still keeps drawing on the first failure,
// but the line waits for a second failure in a row, a room with no page at the provider (404) never trips it, and a
// provider's answer, a fetch or a poll, takes it off at once.

import { afterEach, describe, expect, test } from 'bun:test'
import { bootSw, disposeAll, json, status, tabSender } from './harness/sw.js'

afterEach(disposeAll)

const AUTH = { name: 'auth', value: 'tok', domain: 'heatsync.org' }
const TAB_URL = 'https://www.twitch.tv/vorbo'
const sender = tabSender(7, TAB_URL)
const MIN = 60_000
const TTL = 30 * MIN

const FFZ = { id: 11, name: 'FFZone', urls: { 1: '//cdn.frankerfacez.com/emote/11/1' } }

/** every provider answers; `state.ffz` is what the room's ffz page does: 'ok', 503, 404 or 'drop' */
function providers(sw) {
  const state = { ffz: 'ok' }
  sw.net.on(/^https:\/\/heatsync\.org\/api\/emotes\/user\/vorbo(\?|$)/, () => json({ emotes: [] }))
  sw.net.on('https://api.betterttv.net/3/cached/users/twitch/1', () =>
    json({ channelEmotes: [{ id: 'b1', code: 'BTTVone', animated: false }], sharedEmotes: [] }),
  )
  sw.net.on('https://api.frankerfacez.com/v1/room/vorbo', () => {
    if (state.ffz === 'drop') throw new Error('network down')
    if (state.ffz !== 'ok') return status(state.ffz)
    return json({ sets: { 1: { emoticons: [FFZ] } } })
  })
  sw.net.on('https://7tv.io/v3/users/twitch/1', () =>
    json({
      emote_set: {
        id: 'set-vorbo',
        emotes: [{ id: '01ABCDEFGHJKMNPQRSTVWXYZ01', name: 'SEVENone', flags: 0, data: {} }],
      },
    }),
  )
  sw.net.on('https://heatsync.org/api/emotes/twitch/channel/vorbo', () => json({ emotes: [], count: 0 }))
  sw.net.on(/heatsync\.org\/api\/channel\/vorbo\/emotes/, json({ emotes: [] }))
  sw.net.on('https://gql.twitch.tv/gql', () => json({ data: { user: { id: '1' } } }))
  sw.net.on(/^https:\/\/heatsync\.org\/api\/emotes(\?|$)/, () => json({ emotes: [] }))
  sw.net.on(/^https:\/\/heatsync\.org\/api\/user\/emotes(\?|$)/, () => json({ emotes: [] }))
  sw.net.on(/^https:\/\/heatsync\.org\/api\/emote-flags/, () => json({ flags: {} }))
  return state
}

const join = (sw) => sw.send({ type: 'join_channel', platform: 'twitch', channel: 'vorbo', channelId: '1' }, sender)
const updates = (sw) => sw.broadcasts('channel_emotes_update', 7).map((m) => m.message)
const names = (m) => m.emotes.map((e) => e.name)

async function warmed() {
  const sw = await bootSw({ cookies: [AUTH], tabs: [{ id: 7, url: TAB_URL }], sockets: 'open' })
  const state = providers(sw)
  await join(sw)
  await sw.advance(5000)
  expect(names(updates(sw).at(-1))).toContain('FFZone')
  return { sw, state }
}

/** a refresh round: past the TTL, the room is joined again */
async function refresh(sw) {
  await sw.advance(TTL + MIN)
  await join(sw)
  await sw.advance(5000)
}

describe('the saved-emotes line needs a real outage', () => {
  test('one failed answer keeps the saved list and says nothing', async () => {
    const { sw, state } = await warmed()
    state.ffz = 503
    const before = updates(sw).length
    await refresh(sw)
    const sent = updates(sw).slice(before)
    for (const m of sent) expect(m.stale || []).toEqual([])
    // the list the tabs hold still has the room's ffz emote
    const held = JSON.stringify(sw.idb.snapshot('emotes')['twitch/vorbo'].emotes.map((e) => e.name))
    expect(held).toContain('FFZone')
  })

  test('a dropped connection is the same blip', async () => {
    const { sw, state } = await warmed()
    state.ffz = 'drop'
    const before = updates(sw).length
    await refresh(sw)
    for (const m of updates(sw).slice(before)) expect(m.stale || []).toEqual([])
  })

  test('a second failure in a row names ffz, and the saved emotes still draw', async () => {
    const { sw, state } = await warmed()
    state.ffz = 503
    await refresh(sw)
    await sw.advance(2 * MIN) // the retry alarm
    await join(sw)
    await sw.advance(5000)
    const last = updates(sw).at(-1)
    expect(last.stale).toEqual(['ffz'])
    expect(names(last)).toContain('FFZone')
  })

  test('an answer in between ends the run: fail, answer, fail says nothing', async () => {
    const { sw, state } = await warmed()
    state.ffz = 503
    await refresh(sw)
    state.ffz = 'ok'
    await sw.advance(2 * MIN)
    await join(sw)
    await sw.advance(5000)
    state.ffz = 503
    const before = updates(sw).length
    await refresh(sw)
    for (const m of updates(sw).slice(before)) expect(m.stale || []).toEqual([])
  })

  test('a room with no ffz page (404) is not an outage, however often it is asked', async () => {
    const { sw, state } = await warmed()
    state.ffz = 404
    const before = updates(sw).length
    await refresh(sw)
    await refresh(sw)
    await refresh(sw)
    for (const m of updates(sw).slice(before)) expect(m.stale || []).toEqual([])
  })
})

describe('the line comes off as soon as ffz answers', () => {
  async function down() {
    const { sw, state } = await warmed()
    state.ffz = 503
    await refresh(sw)
    await sw.advance(2 * MIN)
    await join(sw)
    await sw.advance(5000)
    expect(updates(sw).at(-1).stale).toEqual(['ffz'])
    return { sw, state }
  }

  test('a fresh fetch that answers clears it', async () => {
    const { sw, state } = await down()
    state.ffz = 'ok'
    await sw.advance(2 * MIN)
    await join(sw)
    await sw.advance(5000)
    expect(updates(sw).at(-1).stale || []).toEqual([])
  })

  test('the 60-120s poll that gets an answer clears it too, without waiting for a refetch', async () => {
    const { sw, state } = await down()
    state.ffz = 'ok'
    await sw.eval('pollThirdPartyEmotes()')
    await sw.advance(1000)
    const last = updates(sw).at(-1)
    expect(last.stale || []).toEqual([])
    expect(names(last)).toContain('FFZone')
    expect(await sw.eval("channelEmotesStale['twitch/vorbo']")).toEqual([])
  })

  test('a poll that fails leaves the line up', async () => {
    const { sw } = await down()
    const before = updates(sw).length
    await sw.eval('pollThirdPartyEmotes()')
    await sw.advance(1000)
    expect(updates(sw).length).toBe(before)
    expect(await sw.eval("channelEmotesStale['twitch/vorbo']")).toEqual(['ffz'])
  })
})
