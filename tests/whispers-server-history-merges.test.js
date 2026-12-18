/**
 * A whisper that came while the extension was closed shows in the whispers tab.
 *
 * The server keeps every twitch whisper; the extension kept only what it held on the device (hs_whispers_v2) and
 * what arrived live, so a whisper sent while the browser was closed never showed, and /r answered an older person.
 * The first whispers-tab open of a page now merges the server's list into the device's: nothing twice (the push's
 * id, irc's numeric id, a send this device made), device-only lines stay, signed out asks for nothing.
 *
 * The real dedup helpers and the real merge run over stubbed globals.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const W = readFileSync(join(MC, 'whispers.js'), 'utf8')
const S = readFileSync(join(MC, 'whispers-server.js'), 'utf8')
const helpers = W.slice(W.indexOf('const _whisperSeen = new Set()'), W.indexOf('// Trim oldest READ messages'))
const SENT_MATCH = 'const _WHISPER_SENT_MATCH_MS = 60000'

const T = 1_762_000_000_000
const iso = (ms) => new Date(ms).toISOString()
const UUID_A = '3f2a9c1e-7b4d-4e8a-9c21-5d6f7a8b9c0d'
const UUID_B = '4b1c2d3e-0000-4000-8000-000000000001'

/** one stored row as GET /api/whispers/:id sends it */
const incoming = (id, from, text, ms, uuid, name = `Login${from}`) => ({
  id: `row-${id}`,
  from_twitch_id: from,
  from_twitch_login: name.toLowerCase(),
  from_twitch_display: name,
  from_color: '#ff00ff',
  to_twitch_id: '1',
  content: text,
  created_at: iso(ms),
  external_message_id: uuid,
})
const outgoing = (id, to, text, ms) => ({
  id: `row-${id}`,
  from_twitch_id: '1',
  from_twitch_login: 'me',
  from_twitch_display: 'Me',
  to_twitch_id: to,
  content: text,
  created_at: iso(ms),
  external_message_id: null,
})

function world({ inbox, threads, token = 'tok', blocked = [], gate = true, device = [], lastKey = null } = {}) {
  const calls = []
  const clock = { t: T }
  const stubs = {
    Date: Object.assign(Object.create(Date), { now: () => clock.t, parse: Date.parse }),
    log: () => {},
    whisperTimeline: [...device],
    whisperUsers: new Map(),
    hsAuthToken: token,
    currentTab: 'chan',
    lastWhisperKey: lastKey,
    gateAtBoot: () => gate,
    isUserBlocked: (u) => blocked.includes(String(u).toLowerCase()),
    trimWhisperTimeline: () => {},
    whisperSaveDebounced: () => {},
    renderWhispersTab: () => {},
    apiFetch: async (path) => {
      calls.push(path)
      if (path === '/api/whispers') return typeof inbox === 'function' ? inbox() : inbox
      const id = decodeURIComponent(path.split('/').pop())
      const t = typeof threads === 'function' ? threads(id) : threads?.[id]
      return t ?? { ok: false, status: 500 }
    },
  }
  const names = Object.keys(stubs)
  const body = `
    ${helpers}
    ${SENT_MATCH}
    function whisperUsersSet(key, value) { whisperUsers.set(key, value) }
    ${S}
    return {
      merge: mergeServerWhispers,
      ask: askServerWhispers,
      opened: whisperServerOpened,
      loaded: () => whisperServerLoaded,
      setLoaded: (v) => { whisperServerLoaded = v },
      last: () => lastWhisperKey,
      markSeen: _whisperMarkSeen,
      key: _whisperDedupKey,
    }`
  const api = new Function(...names, body)(...names.map((n) => stubs[n]))
  return { ...api, stubs, calls, clock }
}

const conv = (id, login, extra = {}) => ({
  other_twitch_id: id,
  other_twitch_login: login,
  other_twitch_display: login ? login[0].toUpperCase() + login.slice(1) : null,
  other_color: '#00ffff',
  ...extra,
})
const ok = (data) => ({ ok: true, data })

describe('a whisper that came while the extension was closed', () => {
  test('is merged in time order, with its sender known and /r pointing at them', async () => {
    const w = world({
      device: [
        {
          user: 'Bob',
          text: 'old',
          color: '',
          time: T,
          self: false,
          platform: 'twitch',
          key: 'twitch:bob',
          id: UUID_A,
        },
      ],
      lastKey: 'twitch:bob',
      inbox: ok({
        conversations: [conv('22', 'alice'), conv('33', 'bob')],
        last_received: { twitch_id: '22', login: 'alice' },
      }),
      threads: {
        22: ok({ messages: [incoming(2, '22', 'while you were out', T + 5000, UUID_B)] }),
        33: ok({ messages: [incoming(1, '33', 'old', T, UUID_A)] }),
      },
    })
    await w.merge()
    const tl = w.stubs.whisperTimeline
    expect(tl.map((m) => `${m.user}:${m.text}`)).toEqual(['Bob:old', 'Login22:while you were out'])
    expect(tl[1]).toMatchObject({ platform: 'twitch', self: false, key: 'twitch:alice', id: UUID_B, userId: '22' })
    expect(w.stubs.whisperUsers.get('twitch:alice')).toMatchObject({ userId: '22', platform: 'twitch' })
    expect(w.last()).toBe('twitch:alice')
  })

  test('a whisper the device holds already is not added again, however often the merge runs', async () => {
    const w = world({
      device: [
        { user: 'Bob', text: 'hi', color: '', time: T, self: false, platform: 'twitch', key: 'twitch:bob', id: UUID_A },
        // irc's copy of the same one: a numeric id, a second later
        {
          user: 'Bob',
          text: 'yo',
          color: '',
          time: T + 9000,
          self: false,
          platform: 'twitch',
          key: 'twitch:bob',
          id: '306',
        },
      ],
      inbox: ok({ conversations: [conv('33', 'bob')] }),
      threads: {
        33: ok({
          messages: [incoming(2, '33', 'yo', T + 8500, UUID_B, 'Bob'), incoming(1, '33', 'hi', T, UUID_A, 'Bob')],
        }),
      },
    })
    await w.merge()
    await w.merge()
    expect(w.stubs.whisperTimeline).toHaveLength(2)
  })

  test('lines only this device holds stay, and a person the server never heard of is not dropped', async () => {
    const mine = {
      user: 'Zed',
      text: 'only here',
      color: '',
      time: T,
      self: false,
      platform: 'twitch',
      key: 'twitch:zed',
      id: '12',
    }
    const w = world({
      device: [mine],
      inbox: ok({ conversations: [conv('22', 'alice')] }),
      threads: { 22: ok({ messages: [] }) },
    })
    await w.merge()
    expect(w.stubs.whisperTimeline).toEqual([mine])
  })

  test('a whisper you sent from another device shows once; a send made here with no echo takes the id', async () => {
    const pending = {
      user: 'you',
      text: 'on my way',
      color: '#ffffff',
      time: T + 1000,
      self: true,
      platform: 'twitch',
      key: 'twitch:alice',
      status: 'sent',
    }
    const w = world({
      device: [pending],
      inbox: ok({ conversations: [conv('22', 'alice')] }),
      threads: {
        22: ok({
          messages: [outgoing(9, '22', 'from the phone', T + 20_000), outgoing(8, '22', 'on my way', T + 1500)],
        }),
      },
    })
    await w.merge()
    const tl = w.stubs.whisperTimeline
    expect(tl.map((m) => m.text)).toEqual(['on my way', 'from the phone'])
    expect(tl[0].id).toBe('row-8')
    expect(tl[1]).toMatchObject({ self: true, status: 'sent', id: 'row-9', key: 'twitch:alice' })
    await w.merge()
    expect(w.stubs.whisperTimeline).toHaveLength(2)
  })

  test('/r answers the true last whisper, not the person the device last spoke to', async () => {
    const w = world({
      device: [
        {
          user: 'you',
          text: 'hey',
          color: '',
          time: T,
          self: true,
          platform: 'twitch',
          key: 'twitch:bob',
          id: 'row-1',
        },
      ],
      lastKey: 'twitch:bob',
      inbox: ok({
        conversations: [conv('22', 'alice'), conv('33', 'bob')],
        last_received: { twitch_id: '22', login: 'alice' },
      }),
      threads: {
        22: ok({ messages: [incoming(5, '22', 'psst', T + 60_000, UUID_B)] }),
        33: ok({ messages: [outgoing(1, '33', 'hey', T)] }),
      },
    })
    await w.merge()
    expect(w.last()).toBe('twitch:alice')
  })

  test("with nothing new, a device that knows nobody to reply to takes the server's last received", async () => {
    const w = world({
      inbox: ok({ conversations: [conv('22', 'alice')], last_received: { twitch_id: '22', login: 'alice' } }),
      threads: { 22: ok({ messages: [] }) },
    })
    await w.merge()
    expect(w.last()).toBe('twitch:alice')
  })

  test('someone you blocked is not drawn', async () => {
    const w = world({
      blocked: ['login22'],
      inbox: ok({ conversations: [conv('22', 'alice')] }),
      threads: { 22: ok({ messages: [incoming(1, '22', 'spam', T, UUID_A)] }) },
    })
    await w.merge()
    expect(w.stubs.whisperTimeline).toEqual([])
  })

  test('only the newest dozen conversations are read', async () => {
    const convs = Array.from({ length: 30 }, (_, i) => conv(String(100 + i), `p${i}`))
    const w = world({ inbox: ok({ conversations: convs }), threads: () => ok({ messages: [] }) })
    await w.merge()
    expect(w.calls).toHaveLength(13)
  })

  test('a row with no text, no time or a hostile id is skipped, nothing throws', async () => {
    const w = world({
      inbox: ok({ conversations: [conv('22', 'alice'), conv('../x', 'evil'), conv('44', '')] }),
      threads: {
        22: ok({
          messages: [
            null,
            5,
            { content: '', created_at: iso(T) },
            { content: 'x', created_at: 'nope' },
            incoming(3, '22', 'fine', T, UUID_A),
          ],
        }),
      },
    })
    await w.merge()
    expect(w.stubs.whisperTimeline.map((m) => m.text)).toEqual(['fine'])
    expect(w.calls).toEqual(['/api/whispers', '/api/whispers/22'])
  })
})

describe('when it asks', () => {
  test('signed out: nothing is asked, the device list stands', async () => {
    const w = world({ token: false, inbox: ok({ conversations: [conv('22', 'alice')] }) })
    await w.merge()
    expect(w.calls).toEqual([])
  })

  test('the whispers switch off: nothing is asked', async () => {
    const w = world({ gate: false, inbox: ok({ conversations: [conv('22', 'alice')] }) })
    await w.merge()
    expect(w.calls).toEqual([])
  })

  test('no twitch link (403) or a lapsed login (401) is final for the page; a dead worker or a 500 is tried again', async () => {
    for (const status of [401, 403]) {
      const w = world({ inbox: { ok: false, status } })
      w.setLoaded(true)
      await w.merge()
      expect(w.loaded()).toBe(true)
    }
    for (const bad of [
      { ok: false, status: 500 },
      { ok: false, error: 'no response' },
    ]) {
      const w = world({ inbox: bad })
      w.setLoaded(true)
      await w.merge()
      expect(w.loaded()).toBe(false)
    }
  })
})

describe('wired into the whispers tab', () => {
  test('the first render of a page asks once (signed in only), a socket gap lets it ask again', () => {
    expect(W).toMatch(/\n {2}askServerWhispers\(\)\n/)
    expect(S).toMatch(
      /if \(whisperServerLoaded \|\| !hsAuthToken \|\| Date\.now\(\) < whisperServerRetryAt\) return\s*whisperServerLoaded = true\s*mergeServerWhispers\(\)/,
    )
    // the person switching to the tab gets one try at once
    expect(readFileSync(join(MC, 'main-tabs.js'), 'utf8')).toMatch(
      /if \(id === 'whispers'\) \{\s*whisperServerOpened\(\)/,
    )
    expect(W).toMatch(/function hsWhispersGap\(\) \{\s*whisperDmsLoaded = false\s*whisperServerLoaded = false/)
    expect(readFileSync(join(MC, '..', '..', 'build.js'), 'utf8')).toMatch(/'whispers\.js',\s*'whispers-server\.js'/)
  })
})

describe('a server that does not answer', () => {
  const down = { ok: false, status: 503 }

  test('every render asks once, not once per render: one try, then a minute of quiet', async () => {
    const w = world({ inbox: down })
    for (let i = 0; i < 20; i++) {
      w.ask()
      await Promise.resolve()
      await new Promise((r) => setTimeout(r, 0))
    }
    expect(w.calls).toEqual(['/api/whispers'])
    w.clock.t += 59_000
    w.ask()
    await new Promise((r) => setTimeout(r, 0))
    expect(w.calls).toHaveLength(1)
    w.clock.t += 2_000
    w.ask()
    await new Promise((r) => setTimeout(r, 0))
    expect(w.calls).toHaveLength(2)
  })

  test('the person opening the tab gets one more try at once', async () => {
    const w = world({ inbox: down })
    w.ask()
    await new Promise((r) => setTimeout(r, 0))
    w.opened()
    w.ask()
    w.ask()
    await new Promise((r) => setTimeout(r, 0))
    expect(w.calls).toEqual(['/api/whispers', '/api/whispers'])
  })

  test('a thread that fails stops the walk: twelve conversations are not twelve requests', async () => {
    const convs = Array.from({ length: 12 }, (_, i) => conv(String(100 + i), `user${i}`))
    const w = world({ inbox: ok({ conversations: convs }), threads: () => down })
    w.ask()
    await new Promise((r) => setTimeout(r, 0))
    await new Promise((r) => setTimeout(r, 0))
    expect(w.calls).toHaveLength(2) // the list and the first thread
    expect(w.loaded()).toBe(false)
  })

  test('a good answer is asked for once, and signed out asks nothing', async () => {
    const w = world({ inbox: ok({ conversations: [] }) })
    w.ask()
    w.ask()
    await new Promise((r) => setTimeout(r, 0))
    expect(w.calls).toEqual(['/api/whispers'])
    const out = world({ inbox: down, token: '' })
    out.ask()
    expect(out.calls).toEqual([])
  })
})
