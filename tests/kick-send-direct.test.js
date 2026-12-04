/**
 * A kick send with no kick tab open goes straight from the service worker, not
 * through the hidden bridge window (a kick.com/privacy-policy popup per send).
 * The bridge stays as the fallback, and only for a send that provably did not
 * land: a fetch that threw before any answer, or a 401/403/419. A 2xx, a 429,
 * a slow-mode or any other 4xx/5xx answer is returned as is: retrying a send
 * that may have landed would post it twice.
 *
 * The real send code is carved out of the background parts (with the shared
 * wire helpers) and run against a fake browser + a scripted fetch. Tokens here
 * are placeholders.
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bgLibSource, bgSource } from './bg-src.js'

const SRC = bgSource()
function carve(from, to) {
  const a = SRC.indexOf(from)
  const b = SRC.indexOf(to, a)
  if (a < 0 || b < a) throw new Error(`carve: ${from} … ${to} not found — a part moved`)
  return SRC.slice(a, b)
}
const KICK = carve('function rankKickRelayTabs', 'const kickChatroomIdCache')
const PROGRAM = `${bgLibSource()}\nconst TAB_BRIDGE_MARK = '#hs-bridge'\nconst KICK_BRIDGE_KEY = 'kick'\n${KICK}\nreturn { sendKickMessageViaTab }`

/**
 * A world with no kick tab (or the tabs given). `fetchFn(url, init)` answers the
 * direct post; `bridge.deliver` answers when the bridge opens.
 */
function world({ tabs = [], fetchFn, xsrf = true } = {}) {
  const bridgeCalls = []
  const fetches = []
  const tabMessages = []
  const browser = {
    cookies: {
      get: async ({ name }) => (name === 'XSRF-TOKEN' ? (xsrf ? { value: 'x%20s' } : null) : { value: 's%20t' }),
    },
    tabs: {
      query: async () => tabs.map((t) => ({ status: 'complete', ...t })),
      sendMessage: async (id, msg) => {
        tabMessages.push({ id, msg })
        const t = tabs.find((x) => x.id === id)
        return t.onMessage ? t.onMessage(msg) : undefined
      },
    },
  }
  const kickBridge = {
    adopt() {},
    deliver: async (_key, message) => {
      bridgeCalls.push(message)
      return { answer: { ok: true, via: 'bridge' } }
    },
  }
  const fakeFetch = async (url, init) => {
    fetches.push({ url, init })
    return fetchFn(url, init)
  }
  const api = new Function('browser', 'kickBridge', 'fetch', 'log', PROGRAM)(browser, kickBridge, fakeFetch, () => {})
  return { ...api, bridgeCalls, fetches, tabMessages }
}

const reply = (status, body) => async () =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })

describe('kick send, no kick tab: straight from the service worker', () => {
  test('a 2xx is the answer: ok, the posted id + login, bridge never opened', async () => {
    const w = world({ fetchFn: reply(200, { data: { id: 'm1', sender: { username: 'me' } } }) })
    const r = await w.sendKickMessageViaTab(555, 'hello')
    expect(r).toEqual({ ok: true, messageId: 'm1', username: 'me' })
    expect(w.bridgeCalls.length).toBe(0)
    expect(w.fetches.length).toBe(1)
  })

  test('a 2xx with an unreadable body is still ok', async () => {
    const w = world({ fetchFn: reply(200, 'not json') })
    expect(await w.sendKickMessageViaTab(555, 'hello')).toEqual({ ok: true })
    expect(w.bridgeCalls.length).toBe(0)
  })

  test('same url, method, headers and body the page relay sends', async () => {
    const w = world({ fetchFn: reply(200, {}) })
    await w.sendKickMessageViaTab(555, 'hello')
    const { url, init } = w.fetches[0]
    expect(url).toBe('https://kick.com/api/v2/messages/send/555')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('include')
    expect(init.headers).toEqual({
      'Content-Type': 'application/json',
      'X-XSRF-TOKEN': 'x s',
      Authorization: 'Bearer s t',
    })
    expect(JSON.parse(init.body)).toEqual({ content: 'hello', type: 'message' })
    expect(init.signal).toBeDefined()
  })

  test('no xsrf cookie: no xsrf header', async () => {
    const w = world({ xsrf: false, fetchFn: reply(200, {}) })
    await w.sendKickMessageViaTab(555, 'hello')
    expect(Object.keys(w.fetches[0].init.headers)).toEqual(['Content-Type', 'Authorization'])
  })

  test('a reply carries the reply body', async () => {
    const w = world({ fetchFn: reply(200, {}) })
    await w.sendKickMessageViaTab(555, 'hi', { id: 'p1', content: 'orig', senderId: 7, senderUsername: 'them' })
    expect(JSON.parse(w.fetches[0].init.body)).toEqual({
      content: 'hi',
      type: 'reply',
      metadata: {
        original_message: { id: 'p1', content: 'orig' },
        original_sender: { id: 7, username: 'them' },
      },
    })
  })

  test('logged out: answered before any fetch or bridge', async () => {
    const w = world({ fetchFn: reply(200, {}) })
    const noLogin = new Function('browser', 'kickBridge', 'fetch', 'log', PROGRAM)(
      { cookies: { get: async () => null }, tabs: { query: async () => [] } },
      {},
      w.fetches.push.bind(w.fetches),
      () => {},
    )
    expect(await noLogin.sendKickMessageViaTab(555, 'hello')).toEqual({ ok: false, error: 'kick_not_logged_in' })
    expect(w.fetches.length).toBe(0)
  })
})

describe('kick send: the bridge is used only when the send provably did not land', () => {
  for (const status of [401, 403, 419]) {
    test(`${status} → the bridge carries it once`, async () => {
      const w = world({ fetchFn: reply(status, '{"message":"nope"}') })
      const r = await w.sendKickMessageViaTab(555, 'hello')
      expect(r).toEqual({ ok: true, via: 'bridge' })
      expect(w.fetches.length).toBe(1)
      expect(w.bridgeCalls.length).toBe(1)
      expect(w.bridgeCalls[0]).toMatchObject({ type: 'kick_send_relay', channelId: 555, content: 'hello' })
    })
  }

  test('fetch threw before any answer (network / cors) → the bridge carries it once', async () => {
    const w = world({
      fetchFn: async () => {
        throw new TypeError('Failed to fetch')
      },
    })
    expect(await w.sendKickMessageViaTab(555, 'hello')).toEqual({ ok: true, via: 'bridge' })
    expect(w.fetches.length).toBe(1)
    expect(w.bridgeCalls.length).toBe(1)
  })

  test('a timeout may have landed: answered "timeout", bridge NOT used', async () => {
    const w = world({
      fetchFn: async () => {
        throw new DOMException('timed out', 'TimeoutError')
      },
    })
    expect(await w.sendKickMessageViaTab(555, 'hello')).toEqual({ ok: false, error: 'timeout' })
    expect(w.bridgeCalls.length).toBe(0)
  })

  test('429 / slow mode → the error comes back, bridge NOT used', async () => {
    const w = world({ fetchFn: reply(429, '{"message":"Slow mode is enabled, please wait"}') })
    expect(await w.sendKickMessageViaTab(555, 'hello')).toEqual({
      ok: false,
      error: 'slow mode — please wait a moment',
      status: 429,
      code: null,
    })
    expect(w.bridgeCalls.length).toBe(0)
  })

  test('a 400 with a kick error body is mapped like the tab path, bridge NOT used', async () => {
    const w = world({ fetchFn: reply(400, '{"message":"INVALID_EMOTE_ERROR"}') })
    expect(await w.sendKickMessageViaTab(555, 'hello')).toEqual({
      ok: false,
      error: 'kick rejected the message (400)',
      status: 400,
      code: 'invalid_emote',
    })
    expect(w.bridgeCalls.length).toBe(0)
  })

  test('a 5xx may have landed: returned, bridge NOT used', async () => {
    const w = world({ fetchFn: reply(502, 'bad gateway') })
    expect(await w.sendKickMessageViaTab(555, 'hello')).toEqual({
      ok: false,
      error: 'kick server error (502)',
      status: 502,
      code: null,
    })
    expect(w.bridgeCalls.length).toBe(0)
  })

  test('a landed send is never repeated: one fetch, one answer, however many sends', async () => {
    const w = world({ fetchFn: reply(200, { data: { id: 'm1' } }) })
    await w.sendKickMessageViaTab(555, 'one')
    expect(w.fetches.length).toBe(1)
    expect(w.bridgeCalls.length).toBe(0)
  })
})

describe('kick send with a kick tab open: unchanged, the tab does it', () => {
  test('the open tab answers; no direct fetch, no bridge', async () => {
    const w = world({
      tabs: [{ id: 7, url: 'https://kick.com/somebody', onMessage: () => ({ ok: true, via: 'tab' }) }],
      fetchFn: reply(200, {}),
    })
    expect(await w.sendKickMessageViaTab(555, 'hello')).toEqual({ ok: true, via: 'tab' })
    expect(w.fetches.length).toBe(0)
    expect(w.bridgeCalls.length).toBe(0)
  })

  test('a tab that took the message and failed: no direct send, no bridge (it may have landed)', async () => {
    const w = world({
      tabs: [
        {
          id: 7,
          url: 'https://kick.com/somebody',
          onMessage: () => {
            throw new Error('The message port closed before a response was received.')
          },
        },
      ],
      fetchFn: reply(200, {}),
    })
    const r = await w.sendKickMessageViaTab(555, 'hello')
    expect(r.ok).toBe(false)
    expect(w.fetches.length).toBe(0)
    expect(w.bridgeCalls.length).toBe(0)
  })

  test('a tab that never saw it (no listener): the direct send takes over', async () => {
    const w = world({
      tabs: [
        {
          id: 7,
          url: 'https://kick.com/somebody',
          onMessage: () => {
            throw new Error('Could not establish connection. Receiving end does not exist.')
          },
        },
      ],
      fetchFn: reply(200, { data: { id: 'm2' } }),
    })
    expect((await w.sendKickMessageViaTab(555, 'hello')).ok).toBe(true)
    expect(w.fetches.length).toBe(1)
    expect(w.bridgeCalls.length).toBe(0)
  })
})

describe('one wire, two paths: the page relay shares the helpers', () => {
  const CONTENT = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'content.js'), 'utf8')
  test('the page relay builds its request and answer with the shared helpers, no local copy', () => {
    expect(CONTENT).toContain('kickSendRequest(')
    expect(CONTENT).toContain('kickSendAnswer')
    expect(CONTENT).not.toMatch(/function explainKickSendError/)
    expect(CONTENT).not.toMatch(/function kickSendErrorCode/)
    expect(CONTENT).not.toContain('/api/v2/messages/send/')
  })
  test('the service worker carries the same file', () => {
    expect(bgLibSource()).toContain('function kickSendRequest')
  })
})
