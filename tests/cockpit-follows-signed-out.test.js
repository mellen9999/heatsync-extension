// "import follows" in the channel tabs picker with no heatsync account: the browser's own twitch login
// reads the follow list (same read the device follows import does), so the picker is no longer a login wall.
// A heatsync login keeps the server route. Real worker through the harness.
import { afterEach, describe, expect, test } from 'bun:test'
import { bootSw, disposeAll, json, status } from './harness/sw.js'

afterEach(disposeAll)

const TAB_URL = 'https://www.twitch.tv/kripp'
const sender = { id: 'hs-test-extension-id', tab: { id: 7, url: TAB_URL }, frameId: 0, url: TAB_URL }
const TW = { name: 'auth-token', value: 'tw-tok', domain: 'twitch.tv' }
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJpZCI6IjEyMyJ9.c2lnbmF0dXJlLWJ5dGVzLWhlcmU'

const page = (logins, hasNext = false) => ({
  data: {
    currentUser: {
      follows: {
        edges: logins.map((l, i) => ({ cursor: `c${i}`, node: { id: String(100 + i), login: l } })),
        pageInfo: { hasNextPage: hasNext },
      },
    },
  },
})

const boot = (cookies) => bootSw({ cookies, tabs: [{ id: 7, url: TAB_URL }] })
const ask = (sw, from = sender) => sw.send({ type: 'get_twitch_followed_channels' }, from)

describe('followed channels with no heatsync login', () => {
  test('the browser twitch login reads the list; the heatsync server is never asked', async () => {
    const sw = await boot([TW])
    sw.net.on('https://gql.twitch.tv/gql', json(page(['alice', 'bob'])))
    const r = await ask(sw)
    expect(r).toEqual({ channels: [{ login: 'alice' }, { login: 'bob' }], truncated: false })
    expect(sw.net.callsTo('/api/twitch/followed-channels')).toEqual([])
    expect(sw.net.callsTo('gql.twitch.tv')[0].headers.authorization).toBe('OAuth tw-tok')
  })

  test('a long list is read page by page, newest first', async () => {
    const sw = await boot([TW])
    let n = 0
    sw.net.on('https://gql.twitch.tv/gql', () => json(n++ === 0 ? page(['a1', 'a2'], true) : page(['b1'])))
    expect((await ask(sw)).channels.map((c) => c.login)).toEqual(['a1', 'a2', 'b1'])
  })

  test('no twitch login in this browser says so (not "log in to heatsync")', async () => {
    const sw = await boot([])
    expect(await ask(sw)).toEqual({ error: 'twitch_login' })
  })

  test('twitch down on the first page: unavailable', async () => {
    const sw = await boot([TW])
    sw.net.on('https://gql.twitch.tv/gql', status(503))
    expect(await ask(sw)).toEqual({ error: 'twitch_unavailable' })
  })

  test('only the overlay top frame of a twitch/kick/youtube tab may use the browser login', async () => {
    const sw = await boot([TW])
    sw.net.on('https://gql.twitch.tv/gql', json(page(['alice'])))
    expect(await ask(sw, { ...sender, frameId: 3 })).toEqual({ error: 'login_required' })
    // a foreign extension never reaches the handler at all
    expect(await ask(sw, { id: 'someone-else', tab: sender.tab, frameId: 0, url: TAB_URL })).toMatchObject({
      ok: false,
    })
    expect(sw.net.callsTo('gql.twitch.tv')).toEqual([])
  })
})

describe('followed channels with a heatsync login', () => {
  test('the server route answers, no twitch read', async () => {
    const sw = await boot([{ name: 'auth', value: JWT, domain: 'heatsync.org' }, TW])
    sw.net.on('https://heatsync.org/api/twitch/followed-channels', json({ channels: [{ login: 'zed' }] }))
    expect(await ask(sw)).toEqual({ channels: [{ login: 'zed' }] })
    expect(sw.net.callsTo('gql.twitch.tv')).toEqual([])
  })

  test('a server 401 (a lapsed login) falls back to the browser twitch login', async () => {
    const sw = await boot([{ name: 'auth', value: JWT, domain: 'heatsync.org' }, TW])
    sw.net.on('https://heatsync.org/api/twitch/followed-channels', status(401))
    sw.net.on('https://gql.twitch.tv/gql', json(page(['alice'])))
    expect((await ask(sw)).channels).toEqual([{ login: 'alice' }])
  })

  test('a relink answer is still the server’s own, with its reason', async () => {
    const sw = await boot([{ name: 'auth', value: JWT, domain: 'heatsync.org' }, TW])
    sw.net.on(
      'https://heatsync.org/api/twitch/followed-channels',
      () => new Response(JSON.stringify({ error: 'relink_required', reason: 'scope' }), { status: 403 }),
    )
    expect(await ask(sw)).toEqual({ error: 'relink_required', reason: 'scope' })
  })
})

test('the picker has its own sentence and a twitch login link for a missing twitch session', async () => {
  const { readFileSync } = await import('node:fs')
  const mgmt = readFileSync(`${import.meta.dir}/../src/multichat/channel-mgmt.js`, 'utf8')
  const at = mgmt.indexOf("err === 'twitch_login'")
  expect(at).toBeGreaterThan(-1)
  expect(mgmt.slice(at, at + 400)).toContain("t('mc_fill_cockpit_twitch_login')")
  expect(mgmt.slice(at, at + 400)).toContain('https://www.twitch.tv/login')
})
