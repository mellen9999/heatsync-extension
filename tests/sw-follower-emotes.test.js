// a twitch room's follower emotes, asked of the real service worker (tests/harness/sw.js): by the room's
// broadcaster id, only the follower rows that room owns come back, a second ask inside the freshness
// window costs no request, and signed out asks nothing.
import { afterEach, describe, expect, test } from 'bun:test'
import { bootSw, disposeAll, json, tabSender } from './harness/sw.js'

afterEach(disposeAll)

const AUTH = { name: 'auth', value: 'tok', domain: 'heatsync.org' }
const TAB_URL = 'https://www.twitch.tv/kripp'
const sender = tabSender(7, TAB_URL)
const row = (n, source, id) => ({
  custom_name: n,
  url: `https://static-cdn.jtvnw.net/emoticons/v2/${n}/static/dark/3.0`,
  hash: n,
  width: 28,
  height: 28,
  source,
  source_id: id,
})

const rig = async (cookies) => {
  const sw = await bootSw({ cookies, tabs: [{ id: 7, url: TAB_URL }], sockets: 'open' })
  sw.net.on('https://gql.twitch.tv/gql', () => json({ data: { user: { id: '99' } } }))
  sw.net.on(/heatsync\.org\/api\/user\/emotes\?room=99$/, () =>
    json({
      emotes: [],
      subscriptionEmotes: [
        row('KrippHey', 'follower', '99'),
        row('SubOne', 'subscription', '5'),
        row('Stray', 'follower', '7'),
      ],
    }),
  )
  return sw
}

describe('follower_emotes', () => {
  test("asks by the room id and keeps the room's own follower rows", async () => {
    const sw = await rig([AUTH])
    const r = await sw.send({ type: 'follower_emotes', login: 'Kripp' }, sender)
    expect(r.emotes.map((e) => e.name)).toEqual(['KrippHey'])
    expect(sw.net.callsTo('api/user/emotes?room=99').length).toBe(1)
  })

  test('a second ask inside the window is not a request', async () => {
    const sw = await rig([AUTH])
    await sw.send({ type: 'follower_emotes', login: 'kripp' }, sender)
    await sw.send({ type: 'follower_emotes', login: 'kripp' }, sender)
    expect(sw.net.callsTo('api/user/emotes?room=99').length).toBe(1)
  })

  test('signed out answers nothing and asks nothing', async () => {
    const sw = await rig([])
    const r = await sw.send({ type: 'follower_emotes', login: 'kripp' }, sender)
    expect(r.emotes).toEqual([])
    expect(sw.net.callsTo('api/user/emotes').length).toBe(0)
  })

  test('a login that is no login asks nothing', async () => {
    const sw = await rig([AUTH])
    expect((await sw.send({ type: 'follower_emotes', login: '?/.' }, sender)).emotes).toEqual([])
  })
})
