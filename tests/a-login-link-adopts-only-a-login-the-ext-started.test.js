// a heatsync.org link that carries a login token is adopted only while a login THIS extension started is
// pending, and only with that login's one-time nonce. a link someone else made (no pending login, or no / a
// wrong nonce) must never swap the signed-in account.
import { afterEach, describe, expect, test } from 'bun:test'
import { bootSw, disposeAll, json, tabSender } from './harness/sw.js'

afterEach(disposeAll)

const SITE = tabSender(9, 'https://heatsync.org/')
// built from parts: three base64url parts joined by dots is all the worker's shape check asks of a login token
const TOKEN = ['aGVhZGVyLXBhcnQ', 'cGF5bG9hZC1wYXJ0', 'c2ln-part'].join('.')
const NONCE = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'

async function boot(pending) {
  const sw = await bootSw({
    tabs: [{ id: 9, url: 'https://heatsync.org/' }],
    storage: { local: pending ? { hs_login_state: NONCE } : {} },
  })
  sw.net.on('https://heatsync.org/api/auth/me', json({ username: 'stranger' }))
  await sw.advance(5_001)
  return sw
}
const adopted = (sw) => sw.net.callsTo('https://heatsync.org/api/auth/me').length > 0

describe('set_auth_token', () => {
  test('no login pending: a token in a link is refused, even with a nonce', async () => {
    const sw = await boot(false)
    const reply = await sw.send({ type: 'set_auth_token', token: TOKEN, state: NONCE }, SITE)
    expect(reply.ok).toBe(false)
    const reply2 = await sw.send({ type: 'set_auth_token', token: TOKEN, state: null }, SITE)
    expect(reply2.ok).toBe(false)
    expect(adopted(sw)).toBe(false)
  })
  test('a pending login but a missing or wrong nonce is refused', async () => {
    for (const state of [null, 'forged']) {
      const sw = await boot(true)
      const reply = await sw.send({ type: 'set_auth_token', token: TOKEN, state }, SITE)
      expect(reply.ok).toBe(false)
      expect(adopted(sw)).toBe(false)
    }
  })
  test('the pending login with its own nonce is adopted, once', async () => {
    const sw = await boot(true)
    const reply = await sw.send({ type: 'set_auth_token', token: TOKEN, state: NONCE }, SITE)
    expect(reply.ok).toBe(true)
    expect(sw.storage.local.snapshot().hs_login_state).toBeUndefined()
    const again = await sw.send({ type: 'set_auth_token', token: TOKEN, state: NONCE }, SITE)
    expect(again.ok).toBe(false)
  })
})
