// a lapsed login must not blank a public read. api_fetch with auth: a GET that still gets 401 after the
// cookie retry is asked once more with no Authorization header; a write is never retried anonymously.
import { afterEach, describe, expect, test } from 'bun:test'
import { bootSw, disposeAll, json, status, tabSender } from './harness/sw.js'

afterEach(disposeAll)

const TAB_URL = 'https://www.twitch.tv/kripp'
const tab = tabSender(7, TAB_URL)
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJpZCI6IjEyMyJ9.c2lnbmF0dXJlLWJ5dGVzLWhlcmU'

const boot = () =>
  bootSw({ cookies: [{ name: 'auth', value: JWT, domain: 'heatsync.org' }], tabs: [{ id: 7, url: TAB_URL }] })
const callsTo = (sw, path) => sw.net.calls.filter((c) => c.url.includes(path))
const authOf = (c) => c.headers?.Authorization ?? c.headers?.authorization

describe('api_fetch with a lapsed token', () => {
  test('a GET that is 401 under the token is read again with no Authorization, and answers', async () => {
    const sw = await boot()
    sw.net.on('https://heatsync.org/api/chat/logs-probe', (req) =>
      authOf(req) ? status(401) : json({ ok: true, rows: [1, 2] }),
    )
    const reply = await sw.send({ type: 'api_fetch', path: '/api/chat/logs-probe', auth: true }, tab)
    expect(reply).toMatchObject({ ok: true, rows: [1, 2] })
    const calls = callsTo(sw, '/api/chat/logs-probe')
    expect(calls).toHaveLength(2)
    expect(authOf(calls[0])).toBeTruthy()
    expect(authOf(calls[1])).toBeFalsy()
  })

  test('a GET the server refuses even anonymously still says 401', async () => {
    const sw = await boot()
    sw.net.on('https://heatsync.org/api/mine-only', status(401))
    const reply = await sw.send({ type: 'api_fetch', path: '/api/mine-only', auth: true }, tab)
    expect(reply).toMatchObject({ ok: false, status: 401 })
    expect(callsTo(sw, '/api/mine-only')).toHaveLength(2)
  })

  test('a POST that is 401 is never retried anonymously', async () => {
    const sw = await boot()
    sw.net.on('https://heatsync.org/api/save-probe', status(401))
    const reply = await sw.send(
      { type: 'api_fetch', path: '/api/save-probe', method: 'POST', body: { a: 1 }, auth: true },
      tab,
    )
    expect(reply).toMatchObject({ ok: false, status: 401 })
    expect(callsTo(sw, '/api/save-probe')).toHaveLength(1)
  })

  test('a GET that works under the token is asked once', async () => {
    const sw = await boot()
    sw.net.on('https://heatsync.org/api/fine', json({ ok: true }))
    await sw.send({ type: 'api_fetch', path: '/api/fine', auth: true }, tab)
    expect(callsTo(sw, '/api/fine')).toHaveLength(1)
  })
})
