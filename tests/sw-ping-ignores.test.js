// the "no pings" list in the service worker, executed through tests/harness/sw.js: signed out it is this
// browser's list; signed in a click is written first and then sent to the account (a refusal puts it back
// and says so); the server's pingignore:* frames update it; signing in uploads what was kept and hands the
// list over to the account; signing out takes the account's list with it.

import { afterEach, describe, expect, test } from 'bun:test'
import { bootSw, disposeAll, json, networkError, status, tabSender } from './harness/sw.js'

afterEach(disposeAll)

const AUTH = { name: 'auth', value: 'tok-abc', domain: 'heatsync.org' }
const twitchTab = tabSender(7, 'https://www.twitch.tv/kripp')
const URL = 'https://heatsync.org/api/ping-ignores'

async function boot(opts = {}) {
  const sw = await bootSw({ tabs: [{ id: 7, url: twitchTab.tab.url }], ...opts })
  await sw.connect()
  return sw
}
const set = (sw, username, platform, on = true) =>
  sw.send({ type: 'ping_ignore_set', username, platform, on }, twitchTab)
const stored = (sw) => sw.storage.local.snapshot().ping_ignores

describe('signed out', () => {
  test('a click is kept on this browser, asks nothing of the network, and survives the worker being evicted', async () => {
    const sw = await boot()
    expect(await set(sw, 'Annoying', 'twitch')).toEqual({ ok: true })
    expect(stored(sw)).toEqual(['twitch:annoying'])
    expect(sw.net.callsTo('/api/ping-ignores')).toHaveLength(0)
    const woken = await sw.restart()
    expect((await woken.storage.local.snapshot()).ping_ignores).toEqual(['twitch:annoying'])
    expect(await set(woken, 'annoying', 'twitch', false)).toEqual({ ok: true })
    expect(stored(woken)).toEqual([])
  })

  test('one login on one platform: the same name on kick is another person', async () => {
    const sw = await boot()
    await set(sw, 'sam', 'twitch')
    await set(sw, 'sam', 'kick')
    await set(sw, '@sam', 'yt') // youtube, however the row spells it
    expect(stored(sw)).toEqual(['kick:sam', 'twitch:sam', 'youtube:sam'])
    await set(sw, 'sam', 'kick', false)
    expect(stored(sw)).toEqual(['twitch:sam', 'youtube:sam'])
  })

  test('a platform with no list, or no name, changes nothing', async () => {
    const sw = await boot()
    expect(await set(sw, 'bob', 'heatsync')).toEqual({ ok: false, error: 'bad_user' })
    expect(await set(sw, '', 'twitch')).toEqual({ ok: false, error: 'bad_user' })
    expect(await set(sw, 'a:b', 'twitch')).toEqual({ ok: false, error: 'bad_user' })
    expect(stored(sw)).toBeUndefined()
  })

  test('a failed storage write says so', async () => {
    const sw = await boot()
    sw.storage.local.fail('set', new Error('quota'))
    expect(await set(sw, 'bob', 'twitch')).toEqual({ ok: false, error: 'failed' })
  })
})

describe('signed in: the click goes to the account', () => {
  test('add posts { username, platform } with the bearer, remove deletes with the platform', async () => {
    const sw = await boot({ cookies: [AUTH] })
    sw.net.on(/api\/ping-ignores/, () => json({ ok: true }))
    expect(await set(sw, 'Annoying', 'kick')).toEqual({ ok: true })
    const post = sw.net.callsTo('/api/ping-ignores').find((c) => c.method === 'POST')
    expect(post.headers.authorization).toBe('Bearer tok-abc')
    expect(JSON.parse(post.body)).toEqual({ username: 'annoying', platform: 'kick' })
    expect(await set(sw, 'annoying', 'kick', false)).toEqual({ ok: true })
    const del = sw.net.callsTo('/api/ping-ignores/annoying').find((c) => c.method === 'DELETE')
    expect(del.url).toContain('?platform=kick')
    expect(stored(sw)).toEqual([])
  })

  test('a refused add is rolled back and says so; a full list says that', async () => {
    const sw = await boot({ cookies: [AUTH] })
    sw.net.on(/api\/ping-ignores/, () => status(500))
    expect(await set(sw, 'bob', 'twitch')).toEqual({ ok: false, error: 'failed' })
    expect(stored(sw)).toEqual([])
    sw.net.on(/api\/ping-ignores/, () => json({ error: 'full', error_code: 'list_full' }, 409))
    expect(await set(sw, 'bob', 'twitch')).toEqual({ ok: false, error: 'list_full' })
    expect(stored(sw)).toEqual([])
  })

  test('a refused remove puts the person back; a dead network and a 404 count as refusals too', async () => {
    const sw = await boot({ cookies: [AUTH] })
    sw.storage.local.seed({ ping_ignores: ['twitch:bob'], ping_ignores_acct: true })
    for (const answer of [() => status(404), () => networkError()]) {
      sw.net.on(/api\/ping-ignores/, answer)
      expect(await set(sw, 'bob', 'twitch', false)).toEqual({ ok: false, error: 'failed' })
      expect(stored(sw)).toEqual(['twitch:bob'])
    }
  })
})

describe('the server tells every client', () => {
  async function authed(opts) {
    const sw = await boot(opts)
    sw.net.on(/api\/ping-ignores/, () => json({ ignores: [] }))
    sw.socket().receive({ type: 'authenticated', userId: 1 })
    await sw.settle()
    return sw
  }

  test('pingignore:added and :removed update the list, a repeat changes nothing', async () => {
    const sw = await authed({ cookies: [AUTH] })
    const ws = sw.socket()
    ws.receive({ type: 'pingignore:added', username: 'Bob', platform: 'twitch' })
    ws.receive({ type: 'pingignore:added', username: 'bob', platform: 'twitch' })
    ws.receive({ type: 'pingignore:added', username: 'amy', platform: 'youtube' })
    await sw.settle()
    expect(stored(sw)).toEqual(['twitch:bob', 'youtube:amy'])
    ws.receive({ type: 'pingignore:removed', username: 'bob', platform: 'twitch' })
    await sw.settle()
    expect(stored(sw)).toEqual(['youtube:amy'])
  })

  test('a hostile frame changes nothing', async () => {
    const sw = await authed({ cookies: [AUTH] })
    const ws = sw.socket()
    for (const bad of [
      { username: 'bob', platform: 'heatsync' },
      { username: 'bob' },
      { platform: 'twitch' },
      { username: 'x y', platform: 'twitch' },
      { username: 'a'.repeat(200), platform: 'kick' },
      { username: { toString: 1 }, platform: 'kick' },
    ])
      ws.receive({ type: 'pingignore:added', ...bad })
    await sw.settle()
    expect(stored(sw) || []).toEqual([])
  })
})

describe('signing in', () => {
  async function authedWith(seed, route) {
    const sw = await boot({ cookies: [AUTH] })
    sw.net.on(/api\/ping-ignores/, route)
    sw.storage.local.seed(seed)
    sw.socket().receive({ type: 'authenticated', userId: 1 })
    await sw.settle()
    return sw
  }

  test("what was kept signed out goes up one by one, and the account's list takes over", async () => {
    const posted = []
    const sw = await authedWith({ ping_ignores: ['twitch:mine', 'kick:also'] }, (req) => {
      if (req.method === 'POST') {
        posted.push(req.json())
        return json({ ok: true })
      }
      return json({ ignores: [{ username: 'theirs', platform: 'youtube' }] })
    })
    expect(posted).toEqual([
      { username: 'mine', platform: 'twitch' },
      { username: 'also', platform: 'kick' },
    ])
    expect(stored(sw)).toEqual(['kick:also', 'twitch:mine', 'youtube:theirs'])
    expect(sw.storage.local.snapshot().ping_ignores_acct).toBe(true)
  })

  test('an account list the server already has is the truth: a stale local copy is replaced', async () => {
    const sw = await authedWith({ ping_ignores: ['twitch:old'], ping_ignores_acct: true }, () =>
      json({ ignores: [{ username: 'new', platform: 'kick' }] }),
    )
    expect(stored(sw)).toEqual(['kick:new'])
  })

  test('an upload that did not land keeps the entry and tries again next time', async () => {
    const sw = await authedWith({ ping_ignores: ['twitch:mine'] }, (req) =>
      req.method === 'POST' ? networkError() : json({ ignores: [] }),
    )
    expect(stored(sw)).toEqual(['twitch:mine'])
    expect(sw.storage.local.snapshot().ping_ignores_acct).not.toBe(true)
  })

  test('a server that does not have the list yet (404) leaves the list alone', async () => {
    const sw = await authedWith({ ping_ignores: ['twitch:mine'] }, () => status(404))
    expect(stored(sw)).toEqual(['twitch:mine'])
  })
})

describe('signing out', () => {
  test("the account's list goes with it", async () => {
    const sw = await boot({ cookies: [AUTH] })
    sw.storage.local.seed({ ping_ignores: ['twitch:bob'], ping_ignores_acct: true })
    sw.cookies.remove('auth', 'heatsync.org')
    await sw.settle()
    expect(stored(sw)).toBeUndefined()
    expect(sw.storage.local.snapshot().ping_ignores_acct).toBeUndefined()
  })

  test("a list that was only this browser's stays", async () => {
    const sw = await boot({ cookies: [AUTH] })
    sw.storage.local.seed({ ping_ignores: ['twitch:bob'] })
    sw.cookies.remove('auth', 'heatsync.org')
    await sw.settle()
    expect(stored(sw)).toEqual(['twitch:bob'])
  })
})

describe('the desktop notice backstop', () => {
  async function ask(username, list) {
    const sw = await boot()
    sw.storage.local.seed({ hs_notifications: true, ping_ignores: list })
    await sw.send({ type: 'mention_detected', username, text: 'hey', platform: 'twitch' }, twitchTab)
    await sw.settle()
    return sw.notifications()
  }
  test('a sender on the list never raises one; anyone else still does', async () => {
    expect(await ask('bob', ['twitch:bob'])).toHaveLength(0)
    expect(await ask('bob', ['kick:bob'])).toHaveLength(1) // another platform's bob is another person
    expect(await ask('amy', ['twitch:bob'])).toHaveLength(1)
  })
})
