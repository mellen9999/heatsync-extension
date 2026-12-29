/**
 * Twitch whispers on the browser's own twitch login, no heatsync account: the device's own twitch login reads them from EventSub and sends them
 * with helix (src/lib/whisper-direct.js), and the panel draws them without saving them. Everything is faked here;
 * no real login or socket is touched.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { createWhisperDirect } from '../src/lib/whisper-direct.js'

const tick = () => new Promise((r) => setTimeout(r, 0))
const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
const GRANT = () => ({ access: 'tok-a', refresh: 'ref-a', expiresAt: 10_000_000 })

function rig({ grant = GRANT(), scopes = ['user:manage:whispers'], answers = {} } = {}) {
  const calls = []
  const sockets = []
  const timers = new Map()
  const emitted = []
  const saved = { grant, pair: null }
  let id = 0
  const env = { awake: 0 }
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

describe('official twitch api only', () => {
  test('a whole run (connect, read, renew, send, disconnect) touches only the sign-in broker, twitch id and helix', async () => {
    const r = rig({
      grant: { access: 'tok-a', refresh: 'ref-a', expiresAt: 0 },
      answers: {
        'platform/refresh': res(200, { access_token: 'tok-n', refresh_token: 'ref-n', expires_in: 14000 }),
      },
    })
    await r.wd.start()
    await welcome(r)
    await note(r, { whisper: { text: 'secret hello' } })
    await r.wd.send('200', 'secret reply', 'made_up')
    await r.wd.disconnect()
    const urls = r.calls.map((c) => c.url)
    const allowed = [
      'https://heatsync.org/api/cli/platform/refresh',
      'https://id.twitch.tv/oauth2/validate',
      'https://id.twitch.tv/oauth2/revoke',
      'https://api.twitch.tv/helix/eventsub/subscriptions',
      'https://api.twitch.tv/helix/whispers?from_user_id=100&to_user_id=200',
    ]
    for (const u of urls) expect(allowed).toContain(u)
    expect(urls).toContain('https://api.twitch.tv/helix/whispers?from_user_id=100&to_user_id=200')
    // what heatsync is sent is the refresh token and nothing else: no whisper text, no access token
    const toHeatsync = r.calls.filter((c) => c.url.startsWith('https://heatsync.org'))
    for (const c of toHeatsync) expect(JSON.stringify(c.init)).not.toMatch(/secret|tok-a|tok-n|whisper/)
    expect(JSON.stringify(toHeatsync.map((c) => JSON.parse(c.init.body)))).toBe(
      JSON.stringify([{ platform: 'twitch', refresh_token: 'ref-a' }]),
    )
  })

  test('no web session, no gql, no apollo anywhere in the path', () => {
    const files = [
      'src/lib/whisper-direct.js',
      'src/background/10-whisper-direct.js',
      'src/multichat/whispers-direct.js',
    ]
    for (const f of files) {
      const code = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\/\/[^\n]*/g, '')
      expect(code).not.toMatch(
        /gql\.twitch|apolloMutate|get_twitch_auth_token|twitch_auth_status|auth-token|readTwitchSession/,
      )
    }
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

  test('a whisper to your own id is its own plain answer and never reaches twitch', async () => {
    const r = await live()
    expect(await r.wd.send('100', 'hi')).toEqual({ ok: false, error: 'wd_err_self' })
    expect(r.calls.some((c) => c.url.includes('helix/whispers'))).toBe(false)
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

  test('a heatsync login that twitch will not send with offers the device login in the whispers tab', async () => {
    const asked = []
    const scope = {
      wdCanSend: () => false,
      wdNeedConnect: () => asked.push('connect'),
      hsAuthToken: 'tok',
      apiFetch: async () => ({ ok: false, status: 401, relink_required: true, error: 'twitch whispers not enabled' }),
      showToast: () => {},
      t: (k) => k,
    }
    const out = await new Function(
      ...Object.keys(scope),
      `${carve(whispers, 'async function sendTwitchWhisper(')}\nreturn sendTwitchWhisper('7', 'hi')`,
    )(...Object.values(scope))
    expect(out.errorKind).toBe('relink')
    expect(asked).toEqual(['connect'])
  })

  test('a page the add-on was updated under says to reload it, not "could not reach twitch"', async () => {
    const toasts = []
    const scope = {
      safeSendMessage: async () => ({ ok: false, error: 'context invalidated' }),
      t: (k) => k,
      showToast: (m) => toasts.push(m),
    }
    const out = await new Function(
      ...Object.keys(scope),
      `${carve(read('src/multichat/whispers-direct.js'), 'async function wdSend(')}\nreturn wdSend(7, 'hi', 'twitch:x')`,
    )(...Object.values(scope))
    expect(out).toEqual({ ok: false, error: 'common_extension_updated' })
    expect(toasts).toEqual(['mc_whisper_failed'])
  })

  test('on a kick or youtube page the usage line names /w once this device holds a twitch login, never only /dm', () => {
    const line = (wdCanSend) =>
      new Function(
        'currentUsername',
        'authState',
        'wdCanSend',
        't',
        `${carve(whispers, 'function whisperHint(')}\nreturn whisperHint()`,
      )('', { nick: '' }, wdCanSend, (k) => k)
    expect(line(() => false)).toBe('mc_whisper_hint_dm')
    expect(line(() => true)).toBe('mc_whisper_hint')
  })

  test('/w to your own name says twitch refuses it, before anything is looked up or sent', async () => {
    const calls = []
    const scope = {
      currentUsername: 'Me_Login',
      showToast: (m, kind) => calls.push(['toast', m, kind]),
      t: (k) => k,
      resolveWhisperTarget: async () => calls.push(['resolve']),
      sendWhisperMessage: async () => calls.push(['send']),
    }
    const input = read('src/multichat/input.js')
    await new Function(
      ...Object.keys(scope),
      `${carve(input, 'async function sendSlashWhisper(')}\nreturn sendSlashWhisper('twitch', 'me_login', 'hi', null)`,
    )(...Object.values(scope))
    expect(calls).toEqual([['toast', 'wd_err_self', 'error']])
  })

  test('direct rows, and people known only from them, are never written to disk', async () => {
    let written = null
    const scope = {
      whisperLogins: { twitch: '7', heatsync: '' },
      whisperKeyFor: (platform, id) => `hs_whispers_v3:${platform}:${id}`,
      whisperUsers: new Map([
        ['twitch:kept', { platform: 'twitch' }],
        ['twitch:secret', { platform: 'twitch' }],
      ]),
      whisperTimeline: [
        { key: 'twitch:kept', platform: 'twitch', text: 'saved' },
        { key: 'twitch:secret', platform: 'twitch', text: 'memory only', direct: true },
        { key: 'twitch:kept', platform: 'twitch', text: 'also memory only', direct: true },
      ],
      lastWhisperKey: 'twitch:secret',
      trimWhisperTimeline: () => {},
      warn: () => {},
      browser: { storage: { local: { set: async (v) => (written = v) } } },
    }
    await new Function(
      ...Object.keys(scope),
      `${carve(whispers, 'async function saveWhispers(')}\nreturn saveWhispers()`,
    )(...Object.values(scope))
    const out = written['hs_whispers_v3:twitch:7']
    expect(JSON.stringify(written)).not.toContain('memory only')
    expect(JSON.stringify(written)).not.toContain('twitch:secret')
    expect(out.timeline).toHaveLength(1)
    expect(Object.keys(out.users)).toEqual(['twitch:kept'])
    expect(out.lastKey).toBeNull()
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
