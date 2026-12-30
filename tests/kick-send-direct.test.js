/**
 * A kick send with no kick tab open goes straight from the service worker.
 * Kick has no bridge window any more (it used to be a kick.com/privacy-policy
 * popup per send): whatever the direct call meets, nothing is opened. One fetch,
 * never repeated: a 2xx, a 429, slow mode, a 400, a 5xx and a timeout are the
 * answer (the post may be in chat); a 401/403/419 is kick's own sign-in answer;
 * a fetch that threw a TypeError (no answer at all) is the plain failure, never a sign-in prompt: only kick's own
 * 401/403/419 says to sign in.
 *
 * The real send code is carved out of the background parts (tests/kick-direct-world.js)
 * and run against a fake browser + a scripted fetch.
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bgLibSource } from './bg-src.js'
import { reply, world } from './kick-direct-world.js'

describe('kick send, no kick tab: straight from the service worker', () => {
  test('a 2xx is the answer: ok, the posted id + login, nothing opened', async () => {
    const w = world({ fetchFn: reply(200, { data: { id: 'm1', sender: { username: 'me' } } }) })
    const r = await w.sendKickMessageViaTab(555, 'hello')
    expect(r).toEqual({ ok: true, messageId: 'm1', username: 'me' })
    expect(w.opened.length).toBe(0)
    expect(w.fetches.length).toBe(1)
  })

  test('a 2xx with an unreadable body is still ok', async () => {
    const w = world({ fetchFn: reply(200, 'not json') })
    expect(await w.sendKickMessageViaTab(555, 'hello')).toEqual({ ok: true })
    expect(w.opened.length).toBe(0)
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

  test('logged out: answered before any fetch or window', async () => {
    const bare = world({ fetchFn: reply(200, {}) })
    bare.browser.cookies.get = async () => null
    expect(await bare.sendKickMessageViaTab(555, 'hello')).toEqual({ ok: false, error: 'kick_not_logged_in' })
    expect(bare.fetches.length).toBe(0)
    expect(bare.opened.length).toBe(0)
  })
})

describe('kick send: never a window, never a second post', () => {
  for (const status of [401, 403, 419]) {
    test(`${status} → kick's own sign-in answer, one fetch, nothing opened`, async () => {
      const w = world({ fetchFn: reply(status, '{"message":"nope"}') })
      const r = await w.sendKickMessageViaTab(555, 'hello')
      expect(r).toEqual({
        ok: false,
        error: "you're not logged into kick (or your session expired)",
        status,
        code: null,
      })
      expect(w.fetches.length).toBe(1)
      expect(w.opened.length).toBe(0)
    })
  }

  test('fetch threw before any answer (network / cors) → the plain failure, never a sign-in prompt, nothing opened', async () => {
    const w = world({
      fetchFn: async () => {
        throw new TypeError('Failed to fetch')
      },
    })
    expect(await w.sendKickMessageViaTab(555, 'hello')).toEqual({ ok: false, error: 'Failed to fetch' })
    expect(w.fetches.length).toBe(1)
    expect(w.opened.length).toBe(0)
  })

  test('a timeout may have landed: answered "timeout", one fetch, nothing opened', async () => {
    const w = world({
      fetchFn: async () => {
        throw new DOMException('timed out', 'TimeoutError')
      },
    })
    expect(await w.sendKickMessageViaTab(555, 'hello')).toEqual({ ok: false, error: 'timeout' })
    expect(w.fetches.length).toBe(1)
    expect(w.opened.length).toBe(0)
  })

  test('429 / slow mode → the error comes back, one fetch', async () => {
    const w = world({ fetchFn: reply(429, '{"message":"Slow mode is enabled, please wait"}') })
    expect(await w.sendKickMessageViaTab(555, 'hello')).toEqual({
      ok: false,
      error: 'slow mode — please wait a moment',
      status: 429,
      code: null,
    })
    expect(w.fetches.length).toBe(1)
    expect(w.opened.length).toBe(0)
  })

  test('a 400 with a kick error body is mapped like the tab path', async () => {
    const w = world({ fetchFn: reply(400, '{"message":"INVALID_EMOTE_ERROR"}') })
    expect(await w.sendKickMessageViaTab(555, 'hello')).toEqual({
      ok: false,
      error: 'kick: invalid_emote_error (400)',
      status: 400,
      code: 'invalid_emote',
    })
    expect(w.fetches.length).toBe(1)
  })

  test('a 5xx may have landed: returned as is', async () => {
    const w = world({ fetchFn: reply(502, 'bad gateway') })
    expect(await w.sendKickMessageViaTab(555, 'hello')).toEqual({
      ok: false,
      error: 'kick server error (502)',
      status: 502,
      code: null,
    })
    expect(w.fetches.length).toBe(1)
    expect(w.opened.length).toBe(0)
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
    expect(w.opened.length).toBe(0)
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
    expect(w.opened.length).toBe(0)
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
    expect(w.opened.length).toBe(0)
  })
})

describe('followers-only: the refusal says how long, read once per room', () => {
  const FOLLOW = '{"message":"This chatroom is in followers-only mode"}'
  const CHATROOM = 'https://kick.com/api/v2/channels/theburntpeanut/chatroom'
  const route = (min) => async (url) =>
    url === CHATROOM
      ? new Response(JSON.stringify({ followers_mode: { enabled: true, min_duration: min } }), { status: 200 })
      : new Response(FOLLOW, { status: 403 })
  const send = (w, slug = 'theburntpeanut') => w.sendKickMessageViaTab(555, 'hi', null, slug)

  test('a known minimum is in the words; the public record is read without a login', async () => {
    const w = world({ fetchFn: route(6) })
    const r = await send(w)
    expect(r.error).toBe('followers-only mode: you need to have followed for 6 minutes')
    expect(r.lock).toBe('followers_only')
    const get = w.fetches.find((f) => f.url === CHATROOM)
    expect(get.init?.credentials).not.toBe('include')
    expect(get.init?.headers?.Authorization).toBeUndefined()
  })
  test('one minute is singular', async () => {
    expect((await send(world({ fetchFn: route(1) }))).error).toBe(
      'followers-only mode: you need to have followed for 1 minute',
    )
  })
  test('the second refusal in a room reads nothing new', async () => {
    const w = world({ fetchFn: route(6) })
    await send(w)
    await send(w)
    expect(w.fetches.filter((f) => f.url === CHATROOM).length).toBe(1)
  })
  test('no minimum (0), an unreadable record, or no room name keeps the follow-the-channel words', async () => {
    const old = 'followers-only mode — follow the channel to chat'
    expect((await send(world({ fetchFn: route(0) }))).error).toBe(old)
    const bad = async (url) =>
      url === CHATROOM ? new Response('nope', { status: 500 }) : new Response(FOLLOW, { status: 403 })
    expect((await send(world({ fetchFn: bad }))).error).toBe(old)
    const w = world({ fetchFn: route(6) })
    expect((await send(w, '')).error).toBe(old)
    expect(w.fetches.filter((f) => f.url === CHATROOM).length).toBe(0)
  })
  test('a send that works, or another refusal, never reads the record', async () => {
    const ok = world({ fetchFn: reply(200, {}) })
    await send(ok)
    const sub = world({ fetchFn: reply(403, '{"message":"Subscribers only chatroom"}') })
    await send(sub)
    expect(ok.fetches.length + sub.fetches.length).toBe(2)
  })
  test('the tab sends the room name along', () => {
    expect(readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'kick-send.js'), 'utf8')).toContain(
      "type: 'kick_send_message', channelId, content: text, reply, slug",
    )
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
