import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { t } from './en-t.js'

/**
 * "sync twitch follows" with no account: the browser's own twitch login reads the follow list (the query
 * twitch's web client sends for it), /api/users/ids says which of them have a heatsync account, and only
 * those land on the device list, up to its cap. Real code, sliced.
 */
const SRC = join(import.meta.dir, '..', 'src')
const read = (f) => readFileSync(join(SRC, f), 'utf8')
const LIB = read('lib/local-follows.js').replace(/^export /gm, '')
const BG = read('background/02-auth-live.js')
const sect = BG.slice(BG.indexOf('const TWITCH_FOLLOWS_QUERY'), BG.indexOf('// signed out, a follow made in any tab'))
const MSG = read('background/07-handle-message.js')

function fakeStore(init) {
  const data = init ? { heatsync_local_follows: init } : {}
  return {
    data,
    get: async (k) => ({ [k]: data[k] }),
    set: async (o) => Object.assign(data, o),
  }
}

/** twitch follows: pages of [{id, login}]; heatsync: login -> identity */
function world({
  session = { token: 'tw-tok' },
  pages = [],
  heatsync = {},
  store = fakeStore(),
  gqlDown = false,
  idsStatus = 200,
} = {}) {
  const w = { gql: [], ids: [], store }
  const env = {
    API_URL: 'https://heatsync.org',
    LIVE_FETCH_TIMEOUT_MS: 8000,
    TWITCH_WEB_CLIENT_ID: 'cid',
    readTwitchSession: async () => session,
    browser: { storage: { local: store } },
    fetchWithTimeout: async (url, opts) => {
      if (url === 'https://gql.twitch.tv/gql') {
        const body = JSON.parse(opts.body)
        w.gql.push({ body, headers: opts.headers })
        if (gqlDown) return { ok: false }
        const i = body.variables.cursor ? Number(body.variables.cursor) : 0
        const edges = (pages[i] || []).map((n, j) => ({ cursor: String(i + 1), node: n, j }))
        return {
          ok: true,
          json: async () => ({
            data: { currentUser: { follows: { edges, pageInfo: { hasNextPage: i + 1 < pages.length } } } },
          }),
        }
      }
      w.ids.push(url)
      if (idsStatus !== 200) return { ok: false, status: idsStatus, body: { cancel() {} } }
      const names = new URL(url).searchParams.get('names').split(',')
      const ids = {}
      for (const n of names) if (heatsync[n]) ids[n] = heatsync[n]
      return { ok: true, json: async () => ({ ids }) }
    },
  }
  const names = Object.keys(env)
  const f = new Function(...names, `${LIB}\n${sect}\nreturn importTwitchFollowsToDevice`)
  w.run = () => f(...names.map((n) => env[n]))()
  return w
}
const person = (id, login) => ({ id: String(id), login })
const ids = (s) => (s.data.heatsync_local_follows || []).map((e) => e.id)

describe('import twitch follows, signed out', () => {
  test('asks twitch the way its own web client does, as the browser login', async () => {
    const w = world({ pages: [[]] })
    await w.run()
    const q = w.gql[0]
    expect(q.headers.Authorization).toBe('OAuth tw-tok')
    expect(q.body.query).toContain('follows(first: $limit, after: $cursor, order: $order)')
    expect(q.body.query).toContain('edges { node { id login } }')
    expect(q.body.variables).toEqual({ limit: 100, cursor: null, order: 'DESC' })
  })
  test('not logged in to twitch here: says so, asks nobody', async () => {
    const w = world({ session: { token: null } })
    expect(await w.run()).toEqual({ ok: false, error: 'twitch_login' })
    expect(w.gql).toEqual([])
    expect(w.ids).toEqual([])
  })
  test('twitch refusing the first page is unavailable, nothing written', async () => {
    const w = world({ gqlDown: true })
    expect(await w.run()).toEqual({ ok: false, error: 'twitch_unavailable' })
    expect(w.store.data).toEqual({})
  })
  test('only people with a heatsync account land, under their twitch id', async () => {
    const w = world({
      pages: [[person(1, 'alice'), person(2, 'bob'), person(3, 'carol')]],
      heatsync: { alice: { uid: '1' }, carol: { uid: '3' } },
    })
    const r = await w.run()
    expect(r).toEqual({ ok: true, added: 2, have: 0, full: false, partial: false })
    expect(w.store.data.heatsync_local_follows).toEqual([
      { id: '1', username: 'alice' },
      { id: '3', username: 'carol' },
    ])
  })
  test('a heatsync handle that is another person, or a merged account, is not imported', async () => {
    const w = world({
      pages: [[person(1, 'alice'), person(2, 'bob')]],
      heatsync: { alice: { uid: '999' }, bob: { uid: '2', paintUid: 'kick_2' } },
    })
    expect((await w.run()).added).toBe(0)
    expect(ids(w.store)).toEqual([])
  })
  test('the lookup goes 50 names a call, no login sent', async () => {
    const many = Array.from({ length: 100 }, (_, i) => person(i + 1, `u${i}`))
    const w = world({ pages: [many] })
    await w.run()
    expect(w.ids.map((u) => new URL(u).searchParams.get('names').split(',').length)).toEqual([50, 50])
  })
  test('pages are walked until the list ends', async () => {
    const w = world({
      pages: [[person(1, 'a1')], [person(2, 'a2')], [person(3, 'a3')]],
      heatsync: { a1: { uid: '1' }, a2: { uid: '2' }, a3: { uid: '3' } },
    })
    expect((await w.run()).added).toBe(3)
    expect(w.gql.map((g) => g.body.variables.cursor)).toEqual([null, '1', '2'])
  })
  test('the device cap stops it: 200 and no more, said as full', async () => {
    const start = Array.from({ length: 198 }, (_, i) => ({ id: `x${i}`, username: `x${i}` }))
    const w = world({
      store: fakeStore(start),
      pages: [[person(1, 'a1'), person(2, 'a2'), person(3, 'a3')], [person(4, 'a4')]],
      heatsync: { a1: { uid: '1' }, a2: { uid: '2' }, a3: { uid: '3' }, a4: { uid: '4' } },
    })
    const r = await w.run()
    expect(r.added).toBe(2)
    expect(r.full).toBe(true)
    expect(ids(w.store)).toHaveLength(200)
    expect(w.gql).toHaveLength(1)
  })
  test('someone already followed is counted, not added twice', async () => {
    const w = world({
      store: fakeStore([{ id: '1', username: 'alice' }]),
      pages: [[person(1, 'alice'), person(2, 'bob')]],
      heatsync: { alice: { uid: '1' }, bob: { uid: '2' } },
    })
    const r = await w.run()
    expect(r.added).toBe(1)
    expect(r.have).toBe(1)
    expect(ids(w.store)).toEqual(['1', '2'])
  })
  test('the lookup rate limiting ends the run partway, keeping what is done', async () => {
    const w = world({ pages: [[person(1, 'a1')], [person(2, 'a2')]], heatsync: { a1: { uid: '1' } }, idsStatus: 429 })
    const r = await w.run()
    expect(r).toMatchObject({ ok: true, added: 0, partial: true })
    expect(w.gql).toHaveLength(1)
  })
})

describe('the button and the message', () => {
  const SOCIAL = read('multichat/local-follows.js')
  const fn = SOCIAL.slice(SOCIAL.indexOf('async function hsImportTwitchFollowsLocal'))
  const ask = (reply) =>
    new Function('safeSendMessage', 't', `${fn}\nreturn hsImportTwitchFollowsLocal`)(async () => reply, t)()
  test('words for done, full, no twitch login and a failure', async () => {
    expect(await ask({ ok: true, added: 7 })).toEqual({ ok: true, text: 'synced 7 ✓' })
    expect((await ask({ ok: true, added: 2, full: true })).text).toBe('200 follows is the limit without an account')
    expect((await ask({ ok: false, error: 'twitch_login' })).text).toBe('log in to twitch in this browser first')
    expect(await ask({ ok: false, error: 'twitch_unavailable' })).toEqual({ ok: false, text: 'try again' })
    expect((await ask(undefined)).ok).toBe(false)
  })
  test('the message is only answered to the overlay on a twitch, kick or youtube tab', () => {
    const at = MSG.indexOf("message.type === 'import_twitch_follows_local'")
    expect(MSG.slice(at, at + 200)).toContain('twitchSessionSenderOk(sender)')
  })
  test('the empty feed card and the discover nudge send a signed-out click down this path', () => {
    const social = read('multichat/social.js')
    expect(social.match(/hsImportTwitchFollowsLocal\(\)/g)).toHaveLength(2)
  })
})
