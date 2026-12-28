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
