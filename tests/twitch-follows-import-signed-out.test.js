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

/**
 * twitch follows: pages of [{id, login}]; heatsync: login -> identity.
 * direct: how twitch answers the worker's raw read: 'ok' | { status, body } (an http refusal) | { body } (a 200
 * carrying that body) | 'throw' (never reached twitch) | 'abort' (the timeout cut it). tab: the open twitch tab's side: 'none' (no tab open) | 'ok' (answers the
 * persisted read from the same pages) | { error } (the relay says that) | { body } (answers that body).
 */
function world({
  session = { token: 'tw-tok', username: 'streamer' },
  pages = [],
  heatsync = {},
  store = fakeStore(),
  direct = 'ok',
  tab = 'none',
  idsStatus = 200,
} = {}) {
  const w = { gql: [], ids: [], relayed: [], store }
  const pageAt = (cursor) => {
    const i = cursor ? Number(cursor) : 0
    // twitch answers an edge's cursor only when the query asks for one
    return { i, edges: (pages[i] || []).map((n) => ({ cursor: String(i + 1), node: n })) }
  }
  const env = {
    API_URL: 'https://heatsync.org',
    LIVE_FETCH_TIMEOUT_MS: 8000,
    TWITCH_WEB_CLIENT_ID: 'cid',
    readTwitchSession: async () => session,
    browser: {
      storage: { local: store },
      tabs: {
        query: async () => (tab === 'none' ? [] : [{ id: 5, active: true }]),
        sendMessage: async (_id, msg) => {
          w.relayed.push(msg)
          if (tab.error) return { ok: false, error: tab.error }
          if (tab.body) return { ok: true, result: tab.body }
          const { i, edges } = pageAt(msg.args.cursor)
          return {
            ok: true,
            result: { data: { user: { follows: { edges, pageInfo: { hasNextPage: i + 1 < pages.length } } } } },
          }
        },
      },
    },
    fetchWithTimeout: async (url, opts) => {
      if (url === 'https://gql.twitch.tv/gql') {
        const body = JSON.parse(opts.body)
        w.gql.push({ body, headers: opts.headers })
        if (direct === 'throw') throw new Error('network down')
        if (direct === 'abort') throw Object.assign(new Error('aborted'), { name: 'AbortError' })
        if (direct !== 'ok' && direct.status) return { ok: false, status: direct.status, json: async () => direct.body }
        if (direct !== 'ok') return { ok: true, status: 200, json: async () => direct.body }
        const { i, edges } = pageAt(body.variables.cursor)
        const asked = body.query.includes('edges { cursor node')
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              currentUser: {
                follows: {
                  edges: edges.map((e) => (asked ? e : { node: e.node })),
                  pageInfo: { hasNextPage: i + 1 < pages.length },
                },
              },
            },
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
    expect(q.body.query).toContain('edges { cursor node { id login } }')
    expect(q.body.variables).toEqual({ limit: 100, cursor: null, order: 'DESC' })
  })
  test('not logged in to twitch here: says so, asks nobody', async () => {
    const w = world({ session: { token: null } })
    expect(await w.run()).toEqual({ ok: false, error: 'twitch_login' })
    expect(w.gql).toEqual([])
    expect(w.ids).toEqual([])
  })
  test('twitch refusing the first page, with no twitch tab to try, is unavailable and says why, nothing written', async () => {
    const w = world({ direct: { status: 401, body: { message: 'The "Authorization" token is invalid.' } } })
    expect(await w.run()).toEqual({
      ok: false,
      error: 'twitch_unavailable',
      reason: 'the "authorization" token is invalid.',
    })
    expect(w.store.data).toEqual({})
  })
  test('only people with a heatsync account land, under their twitch id', async () => {
    const w = world({
      pages: [[person(1, 'alice'), person(2, 'bob'), person(3, 'carol')]],
      heatsync: { alice: { uid: '1' }, carol: { uid: '3' } },
    })
    const r = await w.run()
    expect(r).toEqual({ ok: true, added: 2, have: 0, full: false, partial: false, watched: 1, watchFull: false })
    expect(w.store.data.heatsync_local_follows).toEqual([
      { id: '1', username: 'alice' },
      { id: '3', username: 'carol' },
    ])
    // bob has no heatsync account: followed by name, for his live lines only
    expect(w.store.data.heatsync_local_watch).toEqual([{ id: 'w-twitch-bob', username: 'bob' }])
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
    // the device list stays at 200; the ones that did not fit are followed by name, so the walk goes on
    expect(w.store.data.heatsync_local_watch.map((e) => e.username)).toEqual(['a3', 'a4'])
    expect(w.gql).toHaveLength(2)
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

describe('the way in: straight from the worker, then through an open twitch tab', () => {
  const two = [[person(1, 'a1')], [person(2, 'a2')]]
  const known = { a1: { uid: '1' }, a2: { uid: '2' } }
  const refusal = { status: 200, body: { errors: [{ message: 'Failed integrity check' }] } }

  test('twitch answering the direct read: the tab is never asked', async () => {
    const w = world({ pages: two, heatsync: known, tab: 'ok' })
    expect((await w.run()).added).toBe(2)
    expect(w.relayed).toEqual([])
  })
  test('a refusal of the direct read goes to the twitch tab, and the rest of the walk stays there', async () => {
    const w = world({ pages: two, heatsync: known, direct: { body: refusal.body }, tab: 'ok' })
    const r = await w.run()
    expect(r).toEqual({ ok: true, added: 2, have: 0, full: false, partial: false, watched: 0, watchFull: false })
    expect(w.gql).toHaveLength(1) // asked once, refused, not asked again
    expect(w.relayed.map((m) => m.args)).toEqual([
      { login: 'streamer', cursor: null },
      { login: 'streamer', cursor: '1' },
    ])
    expect(w.relayed[0]).toMatchObject({ type: 'twitch_relay_exec', op: 'follows_page' })
    expect(ids(w.store)).toEqual(['1', '2'])
  })
  test('an http refusal, a thrown request and an unreadable answer each go to the tab too', async () => {
    for (const direct of [{ status: 403, body: null }, 'throw', { body: { data: {} } }]) {
      const w = world({ pages: two, heatsync: known, direct, tab: 'ok' })
      expect((await w.run()).added).toBe(2)
      expect(w.relayed.length).toBeGreaterThan(0)
    }
  })
  test("refused, and no twitch tab open: twitch's own words are the reason", async () => {
    const w = world({ direct: refusal, tab: 'none' })
    expect(await w.run()).toEqual({ ok: false, error: 'twitch_unavailable', reason: 'failed integrity check' })
    expect(w.relayed).toEqual([])
  })
  test('refused, and the tab is stale or refuses too: the first words twitch gave', async () => {
    const stale = world({ direct: refusal, tab: { error: 'stale_twitch_tab' } })
    expect((await stale.run()).reason).toBe('failed integrity check')
    const both = world({ direct: refusal, tab: { body: { errors: [{ message: 'Service Unavailable' }] } } })
    expect((await both.run()).reason).toBe('service unavailable')
  })
  test('twitch saying nothing, and no twitch tab open: opening one is the step that is said', async () => {
    const w = world({ direct: 'throw', tab: 'none' })
    expect(await w.run()).toEqual({ ok: false, error: 'twitch_unavailable', why: 'no_tab' })
  })
  test('twitch saying nothing, and every twitch tab older than this extension: reloading one is said', async () => {
    const w = world({ direct: 'abort', tab: { error: 'stale_twitch_tab' } })
    expect(await w.run()).toEqual({ ok: false, error: 'twitch_unavailable', why: 'stale_tab' })
  })
  test('twitch saying nothing, and the tab failing some other way: what the direct read hit is said', async () => {
    const slow = world({ direct: 'abort', tab: { error: 'gql timeout' } })
    expect(await slow.run()).toEqual({ ok: false, error: 'twitch_unavailable', why: 'slow' })
    const offline = world({ direct: 'throw', tab: { error: 'gql timeout' } })
    expect(await offline.run()).toEqual({ ok: false, error: 'twitch_unavailable', why: 'offline' })
  })
  test("twitch's words are one short lowercase line", async () => {
    const long = `Some  Very\nLong ${'x'.repeat(200)}`
    const w = world({ direct: { status: 400, body: { message: long } } })
    const r = await w.run()
    expect(r.reason).toBe(`some very long ${'x'.repeat(45)}`)
    expect(r.reason).toHaveLength(60)
  })
  test('a login twitch does not know (a 200 with no current user) is the log in sentence, and no tab is asked', async () => {
    const w = world({ direct: { body: { data: { currentUser: null } } }, tab: 'ok', pages: two })
    expect(await w.run()).toEqual({ ok: false, error: 'twitch_login' })
    expect(w.relayed).toEqual([])
  })
  test('the tab needs a login name to ask by; without one nothing is relayed', async () => {
    const w = world({ session: { token: 'tw-tok', username: null }, direct: refusal, tab: 'ok' })
    expect((await w.run()).error).toBe('twitch_unavailable')
    expect(w.relayed).toEqual([])
  })
  test('the persisted answer carries the same people: its user.follows shape is read', async () => {
    const body = {
      data: {
        user: {
          follows: { edges: [{ cursor: 'c', node: { id: '7', login: 'Seven' } }], pageInfo: { hasNextPage: false } },
        },
      },
    }
    const w = world({ direct: refusal, tab: { body }, heatsync: { seven: { uid: '7' } } })
    expect((await w.run()).added).toBe(1)
    expect(ids(w.store)).toEqual(['7'])
  })
  test('the page the tab reads is one only the worker can ask for: a page cannot relay it', async () => {
    const at = MSG.indexOf("} else if (message.type === 'twitch_relay') {")
    const branch = MSG.slice(at, MSG.indexOf("} else if (message.type === 'kick_channel_badges')", at))
    const sent = []
    const relayToTwitchTab = async (...a) => {
      sent.push(a)
      return { ok: true, result: 'did' }
    }
    const handle = new Function(
      'relayToTwitchTab',
      `return function (message, sendResponse) { if (message.type === '__none__') {\n${branch} } }`,
    )(relayToTwitchTab)
    const run = (op) => new Promise((resolve) => handle({ type: 'twitch_relay', op, args: {} }, resolve))
    expect((await run('follows_page')).error).toBe('unknown op')
    expect((await run('mod_action')).ok).toBe(true)
    expect((await run('follow_action')).ok).toBe(true)
    expect(sent.map((a) => a[0])).toEqual(['mod_action', 'follow_action'])
  })
})

describe('the button and the message', () => {
  const SOCIAL = read('multichat/local-follows.js')
  const fn = SOCIAL.slice(SOCIAL.indexOf('async function hsImportTwitchFollowsLocal'))
  const ask = (reply) =>
    new Function('safeSendMessage', 't', `${fn}\nreturn hsImportTwitchFollowsLocal`)(async () => reply, t)()
  test('words for done, full, and each reason a sync failed', async () => {
    expect(await ask({ ok: true, added: 7 })).toEqual({ ok: true, text: 'synced 7 ✓' })
    expect((await ask({ ok: true, added: 2, full: true })).text).toBe('200 follows is the limit without an account')
    expect((await ask({ ok: false, error: 'twitch_login' })).text).toBe('log in to twitch in this browser first')
    // the sender gate refused this page
    expect(await ask({ ok: false, error: 'unauthorized sender' })).toEqual({
      ok: false,
      text: "can't use your twitch login from this page",
    })
    // twitch refused, and said why / said nothing
    expect(await ask({ ok: false, error: 'twitch_unavailable', reason: 'failed integrity check' })).toEqual({
      ok: false,
      text: 'twitch said: failed integrity check',
    })
    expect(await ask({ ok: false, error: 'twitch_unavailable' })).toEqual({
      ok: false,
      text: "twitch didn't answer · try again",
    })
    // twitch said nothing: the step that still works, or what the read hit
    const why = async (w) => (await ask({ ok: false, error: 'twitch_unavailable', why: w })).text
    expect(await why('no_tab')).toBe('open twitch.tv in a tab, then try again')
    expect(await why('stale_tab')).toBe('reload your twitch tab, then try again')
    expect(await why('slow')).toBe('twitch took too long · try again')
    expect(await why('offline')).toBe("couldn't reach twitch · check your connection")
    expect(await why('constructor')).toBe("twitch didn't answer · try again")
    // the browser would not keep the list
    expect((await ask({ ok: false, error: 'storage' })).text).toBe("couldn't save follows in this browser")
    // anything unknown, or no answer at all
    expect((await ask({ ok: false, error: 'context invalidated' })).text).toBe('try again')
    expect(await ask(undefined)).toEqual({ ok: false, text: 'try again' })
  })
  test('twitch answered and nobody you follow there is on heatsync: it says so, and the card keeps the words', async () => {
    expect(await ask({ ok: true, added: 0, have: 0, full: false, partial: false })).toEqual({
      ok: true,
      none: true,
      text: 'none of your twitch follows post on heatsync yet',
    })
    // some were already here, or the read stopped part way: not "none"
    expect(await ask({ ok: true, added: 0, have: 3 })).toEqual({ ok: true, text: 'synced 0 ✓' })
    expect((await ask({ ok: true, added: 0, have: 0, partial: true })).none).toBeUndefined()
    // neither the feed card nor the discover nudge redraws over the words (a redraw offers the same import again)
    const social = read('multichat/social.js')
    expect(social).toContain('else if (!r.none)')
    expect(social).toContain('if (local.ok && !local.none) cleanup.setTimeout(() => renderDiscoverTab(), 1500)')
  })
  test("twitch's words are cut to a line that fits the button", async () => {
    const r = await ask({ ok: false, error: 'twitch_unavailable', reason: 'y'.repeat(300) })
    expect(r.text).toBe(`twitch said: ${'y'.repeat(60)}`)
  })
  test('the message is only answered to the overlay on a twitch, kick or youtube tab', () => {
    const at = MSG.indexOf("message.type === 'import_twitch_follows_local'")
    expect(MSG.slice(at, at + 200)).toContain('twitchSessionSenderOk(sender)')
  })
  test('the handler answers a refused sender with the sender words key, an allowed one with the import', async () => {
    const at = MSG.indexOf("if (message.type === 'import_twitch_follows_local') {")
    const branch = MSG.slice(at, MSG.indexOf("if (message.type === 'fetch_live_status')", at))
    const handle = (allowed, run) =>
      new Promise((resolve) =>
        new Function(
          'twitchSessionSenderOk',
          'importTwitchFollowsToDevice',
          `return function (message, sender, sendResponse) { ${branch} }`,
        )(() => allowed, run)({ type: 'import_twitch_follows_local' }, {}, resolve),
      )
    expect(await handle(false, async () => ({ ok: true }))).toEqual({ ok: false, error: 'unauthorized sender' })
    expect(await handle(true, async () => ({ ok: false, error: 'storage' }))).toEqual({ ok: false, error: 'storage' })
    expect(
      await handle(true, async () => {
        throw new Error('x')
      }),
    ).toEqual({ ok: false, error: 'twitch_unavailable' })
  })
  test('the empty feed card and the discover nudge send a signed-out click down this path', () => {
    const social = read('multichat/social.js')
    expect(social.match(/hsImportTwitchFollowsLocal\(\)/g)).toHaveLength(2)
  })
})
