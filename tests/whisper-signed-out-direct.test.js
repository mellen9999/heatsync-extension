/**
 * Twitch whispers with no heatsync account: the device's own twitch login reads them from EventSub and sends them
 * with helix (src/lib/whisper-direct.js), and the panel draws them without saving them. Everything is faked here;
 * no real login or socket is touched.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { createWhisperDirect } from '../src/lib/whisper-direct.js'

const tick = () => new Promise((r) => setTimeout(r, 0))
const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
const GRANT = () => ({ access: 'tok-a', refresh: 'ref-a', expiresAt: 10_000_000 })

function rig({ grant = GRANT(), hs = false, scopes = ['user:manage:whispers'], answers = {} } = {}) {
  const calls = []
  const sockets = []
  const timers = new Map()
  const emitted = []
  const saved = { grant, pair: null }
  let id = 0
  const env = { hs, awake: 0 }
  class Sock {
    constructor(url) {
      this.url = url
      this.closed = false
      sockets.push(this)
    }
    close() {
      this.closed = true
    }
  }
  const fetch = async (url, init = {}) => {
    calls.push({ url, init })
    const hit = Object.keys(answers).find((k) => url.includes(k))
    if (hit) return typeof answers[hit] === 'function' ? answers[hit](init) : answers[hit]
    if (url.includes('oauth2/validate'))
      return res(200, { client_id: 'cid', user_id: '100', login: 'me_login', scopes })
    if (url.includes('eventsub/subscriptions')) return res(202, {})
    if (url.includes('helix/whispers')) return res(204, null)
    return res(404, {})
  }
  const wd = createWhisperDirect({
    api: 'https://heatsync.org',
    fetch,
    WebSocket: Sock,
    setTimeout: (fn, ms) => {
      timers.set(++id, { fn, ms })
      return id
    },
    clearTimeout: (i) => timers.delete(i),
    now: () => 1_000_000,
    loadGrant: async () => saved.grant,
    saveGrant: async (g) => {
      saved.grant = g
    },
    loadPair: async () => saved.pair,
    savePair: async (p) => {
      saved.pair = p
    },
    hasHsLogin: async () => env.hs,
    emit: (m) => emitted.push(m),
    keepAwake: () => env.awake++,
  })
  const fire = async (ms) => {
    const hit = [...timers].find(([, t]) => t.ms === ms)
    if (!hit) throw new Error(`no ${ms}ms timer: ${[...timers.values()].map((t) => t.ms)}`)
    timers.delete(hit[0])
    await hit[1].fn()
    await tick()
  }
  const say = async (sock, type, payload = {}, meta = {}) => {
    sock.onmessage?.({ data: JSON.stringify({ metadata: { message_type: type, ...meta }, payload }) })
    await tick()
  }
  return { wd, calls, sockets, timers, emitted, saved, env, fire, say }
}

const welcome = (r, sock = r.sockets[0], sid = 'sess-1') =>
  r.say(sock, 'session_welcome', { session: { id: sid, keepalive_timeout_seconds: 10 } })
const event = (over = {}) => ({
  event: {
    from_user_id: '200',
    from_user_login: 'made_up',
    from_user_name: 'Made_Up',
    to_user_id: '100',
    whisper_id: 'w-1',
    whisper: { text: 'hello' },
    ...over,
  },
})
const note = (r, over, mid = 'm-1', sock = r.sockets.at(-1)) =>
  r.say(sock, 'notification', event(over), { message_id: mid, subscription_type: 'user.whisper.message' })
const rowsOf = (r) => r.emitted.filter((m) => m.event === 'row').map((m) => m.row)
const subs = (r) => r.calls.filter((c) => c.url.includes('eventsub/subscriptions'))

async function live(opts) {
  const r = rig(opts)
  await r.wd.start()
  await welcome(r)
  return r
}

describe('receive', () => {
  test('welcome subscribes to whispers for own id with the login’s client id', async () => {
    const r = await live()
    expect(r.sockets[0].url).toBe('wss://eventsub.wss.twitch.tv/ws')
    const [s] = subs(r)
    expect(s.init.headers).toMatchObject({ Authorization: 'Bearer tok-a', 'Client-Id': 'cid' })
    expect(JSON.parse(s.init.body)).toEqual({
      type: 'user.whisper.message',
      version: '1',
      condition: { user_id: '100' },
      transport: { method: 'websocket', session_id: 'sess-1' },
    })
    expect(r.wd.state().phase).toBe('live')
  })

  test('a notification is one row, a redelivery is none, and control characters go', async () => {
    const r = await live()
    await note(r, { whisper: { text: 'a\u0000b\u202ec' } })
    await note(r, {}, 'm-1')
    await note(r, {}, 'm-2')
    expect(rowsOf(r)).toHaveLength(1)
    expect(rowsOf(r)[0]).toMatchObject({ userId: '200', login: 'made_up', name: 'Made_Up', text: 'a b c' })
    expect(r.wd.state().rows).toHaveLength(1)
    expect(r.env.awake).toBeGreaterThan(0)
  })

  test('hostile frames are dropped without a throw', async () => {
    const r = await live()
    for (const data of ['nope', 'null', '[]', `{"x":"${'a'.repeat(40000)}"}`, 7]) r.sockets[0].onmessage({ data })
    await note(r, { from_user_id: '<x>' }, 'm-9')
    await note(r, { to_user_id: '999', whisper_id: 'w-9' }, 'm-10')
    await tick()
    expect(rowsOf(r)).toHaveLength(0)
  })

  test('session_reconnect keeps the old socket until the new welcome and does not resubscribe', async () => {
    const r = await live()
    const url = 'wss://eventsub.wss.twitch.tv/ws?id=next'
    await r.say(r.sockets[0], 'session_reconnect', { session: { reconnect_url: url } })
    expect(r.sockets[1].url).toBe(url)
    expect(r.sockets[0].closed).toBe(false)
    await welcome(r, r.sockets[1], 'sess-2')
    expect(r.sockets[0].closed).toBe(true)
    expect(subs(r)).toHaveLength(1)
    await note(r, {})
    expect(rowsOf(r)).toHaveLength(1)
  })

  test('a reconnect url that is not twitch’s is not opened', async () => {
    const r = await live()
    await r.say(r.sockets[0], 'session_reconnect', { session: { reconnect_url: 'wss://evil.example/ws' } })
    expect(r.sockets).toHaveLength(1)
  })

  test('silence past the keepalive reconnects and resubscribes', async () => {
    const r = await live()
    await r.fire(13000)
    expect(r.sockets[0].closed).toBe(true)
    await r.fire(1000)
    await welcome(r, r.sockets[1], 'sess-2')
    expect(subs(r)).toHaveLength(2)
  })

  test('a revocation stops the reader, forgets the login and says so', async () => {
    const r = await live()
    await r.say(r.sockets[0], 'revocation')
    expect(r.sockets[0].closed).toBe(true)
    expect(r.saved.grant).toBeNull()
    expect(r.wd.state().phase).toBe('revoked')
    expect(r.timers.size).toBe(0)
  })

  test('a login without the whisper scope opens nothing and says one more permission', async () => {
    const r = rig({ scopes: ['chat:read'] })
    await r.wd.start()
    expect(r.sockets).toHaveLength(0)
    expect(r.wd.state().phase).toBe('need_scope')
  })
})

describe('one path', () => {
  test('a heatsync login means no direct reader and no direct send', async () => {
    const r = rig({ hs: true })
    await r.wd.start()
    expect(r.wd.state().phase).toBe('off')
    expect(r.sockets).toHaveLength(0)
    expect(await r.wd.send('200', 'hi')).toEqual({ ok: false, error: 'wd_err_connect' })
    expect(r.calls).toHaveLength(0)
  })

  test('a heatsync login appearing mid-run stops the reader and drops its rows', async () => {
    const r = await live()
    await note(r, {})
    r.wd.standDown()
    expect(r.sockets[0].closed).toBe(true)
    expect(r.wd.state()).toMatchObject({ phase: 'off', rows: [] })
  })
})

describe('login', () => {
  test('connect pairs, polls, stores the grant and goes to the socket', async () => {
    let polls = 0
    const r = rig({
      grant: null,
      answers: {
        'pair/start': res(200, { device_code: 'd'.repeat(30), user_code: 'ABCD-EFGH', interval: 5, expires_in: 600 }),
        'pair/poll': () =>
          res(
            200,
            ++polls < 2
              ? { status: 'pending' }
              : {
                  status: 'grant',
                  grant: { platform: 'twitch', access_token: 'tok-b', refresh_token: 'ref-b', expires_in: 14000 },
                },
          ),
      },
    })
    await r.wd.start()
    expect(r.wd.state().phase).toBe('need_login')
    expect(await r.wd.connect()).toMatchObject({ phase: 'pairing', code: 'ABCD-EFGH' })
    expect(JSON.parse(r.calls[0].init.body)).toEqual({ label: 'browser extension', grant: 'twitch' })
    await r.fire(5000)
    await r.fire(5000)
    expect(r.saved.grant).toMatchObject({ access: 'tok-b', refresh: 'ref-b' })
    expect(r.saved.pair).toBeNull()
    expect(r.sockets).toHaveLength(1)
  })

  test('a refused renewal asks to sign in again; a failed one keeps the login', async () => {
    const old = { access: 'tok-a', refresh: 'ref-a', expiresAt: 0 }
    const gone = rig({
      grant: { ...old },
      answers: { 'platform/refresh': res(401, { error_code: 'refresh_refused' }) },
    })
    await gone.wd.start()
    expect(gone.wd.state().phase).toBe('need_login')
    expect(gone.saved.grant).toBeNull()
    const later = rig({
      grant: { ...old },
      answers: { 'platform/refresh': res(403, {}), 'oauth2/validate': res(503, {}) },
    })
    await later.wd.start()
    expect(later.wd.state().phase).toBe('connecting')
    expect(later.saved.grant).not.toBeNull()
  })

  test('disconnect revokes at twitch and forgets', async () => {
    const r = await live()
    await r.wd.disconnect()
    expect(r.calls.at(-1).url).toBe('https://id.twitch.tv/oauth2/revoke')
    expect(r.saved.grant).toBeNull()
    expect(r.wd.state().phase).toBe('need_login')
  })
})

describe('send', () => {
  test('204 is sent, with the ids in the query and the words in the body', async () => {
    const r = await live()
    const out = await r.wd.send('200', 'hi there', 'made_up')
    expect(out).toMatchObject({ ok: true, row: { self: true, userId: '200', login: 'made_up', text: 'hi there' } })
    const c = r.calls.at(-1)
    expect(c.url).toBe('https://api.twitch.tv/helix/whispers?from_user_id=100&to_user_id=200')
    expect(JSON.parse(c.init.body)).toEqual({ message: 'hi there' })
  })

  for (const [status, key] of [
    [400, 'wd_err_rejected'],
    [401, 'wd_err_phone'],
    [403, 'wd_err_blocked'],
    [404, 'wd_err_nouser'],
    [429, 'wd_err_rate'],
    [500, 'wd_err_unreachable'],
  ]) {
    test(`${status} reads as ${key}`, async () => {
      const r = await live({ answers: { 'helix/whispers': res(status, {}) } })
      expect(await r.wd.send('200', 'hi')).toEqual({ ok: false, error: key })
    })
  }
})

describe('the panel', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
  const carve = (src, head) => {
    const i = src.indexOf(head)
    return src.slice(i, src.indexOf('\n}\n', i) + 3)
  }
  const whispers = read('src/multichat/whispers.js')

  test('direct rows, and people known only from them, are never written to disk', () => {
    let written = null
    const scope = {
      whisperUsers: new Map([
        ['twitch:kept', {}],
        ['twitch:secret', {}],
      ]),
      whisperTimeline: [
        { key: 'twitch:kept', text: 'saved' },
        { key: 'twitch:secret', text: 'memory only', direct: true },
      ],
      lastWhisperKey: 'twitch:secret',
      trimWhisperTimeline: () => {},
      warn: () => {},
      chrome: { storage: { local: { set: async (v) => (written = v) } } },
    }
    new Function(...Object.keys(scope), `${carve(whispers, 'function saveWhispers(')}\nsaveWhispers()`)(
      ...Object.values(scope),
    )
    expect(JSON.stringify(written)).not.toContain('memory only')
    expect(JSON.stringify(written)).not.toContain('twitch:secret')
    expect(written.hs_whispers_v2.timeline).toHaveLength(1)
  })

  test('the irc copy is left alone while the direct socket is live', () => {
    let marked = 0
    const scope = {
      gateAtBoot: () => true,
      wdLive: () => true,
      _whisperMarkSeen: () => {
        marked++
        return true
      },
      _whisperDedupKey: () => '',
    }
    const run = new Function(
      ...Object.keys(scope),
      `${carve(whispers, 'function handleIncomingWhisper(')}\nreturn handleIncomingWhisper`,
    )(...Object.values(scope))
    run({ user: 'x', text: 'y', src: 'irc' })
    expect(marked).toBe(0)
    run({ user: 'x', text: 'y', src: 'eventsub' })
    expect(marked).toBe(1)
  })

  test('the panel is in the bundle and both manifests allow the socket', () => {
    expect(read('build.js')).toContain("'whispers-direct.js'")
    for (const m of ['chrome', 'firefox'])
      expect(read(`src/manifests/${m}.json`)).toContain('wss://eventsub.wss.twitch.tv')
  })
})
