// The mod tools with no heatsync account (background/06-twitch-device.js): a missing permission is named before any
// change is sent, an allowed tool goes to twitch's helix with the device's own token, the next login keeps what is
// held, and a route with no twin here still says "needs an account".
import { beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = readFileSync(join(import.meta.dir, '..', 'src', 'background', '06-twitch-device.js'), 'utf8')
let store
let calls
let scopes
let tokenAnswer
const json = (status, body) => new Response(JSON.stringify(body), { status })
const fetchWithTimeout = async (url, init = {}) => {
  const u = new URL(url)
  const form = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : null
  calls.push({ host: u.host, path: u.pathname, method: init.method || 'GET', form, body: form ? null : init.body })
  if (u.pathname === '/oauth2/validate') return json(200, { scopes, user_id: '7', login: 'me' })
  if (u.pathname === '/oauth2/device')
    return json(200, {
      device_code: 'd',
      user_code: 'ABCD',
      verification_uri: 'https://www.twitch.tv/activate?x=1',
      expires_in: 600,
      interval: 5,
    })
  if (u.pathname === '/oauth2/token') return tokenAnswer()
  if (u.pathname === '/helix/users') return json(200, { data: [{ id: '55' }] })
  return json(200, { data: [{ is_active: true }] })
}
const chrome = {
  storage: {
    local: {
      get: async (k) => ({ [k]: store[k] }),
      set: async (o) => Object.assign(store, o),
      remove: async (k) => delete store[k],
    },
  },
}
const load = () =>
  new Function(
    'chrome',
    'fetchWithTimeout',
    'API_URL',
    `${src}\nreturn { modFetch, deviceModFetch, deviceLoginStart, deviceLoginPoll }`,
  )(chrome, fetchWithTimeout, 'https://heatsync.org')
const helix = () => calls.filter((c) => c.host === 'api.twitch.tv' && c.path !== '/helix/users')
const api = 'https://heatsync.org/api/mod'
const slow = {
  method: 'POST',
  body: JSON.stringify({ platform: 'twitch', channel: 'chan', settings: { slow_mode: true } }),
}
const grant = { access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 3_600_000, user_id: '7', login: 'me' }
let dev

beforeEach(() => {
  store = {}
  calls = []
  scopes = []
  tokenAnswer = () => json(400, { message: 'authorization_pending' })
  dev = load()
})

test('with no login, or without the permission, the tool is named and nothing is changed', async () => {
  for (const g of [null, grant]) {
    if (g) store.twitch_device_grant = g
    const res = await dev.modFetch(null, `${api}/chat-settings`, slow)
    expect(res.status).toBe(401)
    expect(await res.json()).toMatchObject({ relink_required: true, device_tool: 'chat_settings' })
  }
  expect(helix()).toEqual([])
})

test('an allowed tool goes to helix', async () => {
  store.twitch_device_grant = grant
  scopes = ['moderator:manage:chat_settings']
  const res = await dev.modFetch(null, `${api}/chat-settings`, slow)
  expect(res.ok).toBe(true)
  expect(helix().map((c) => [c.method, c.path, c.body])).toEqual([
    ['PATCH', '/helix/chat/settings', '{"slow_mode":true}'],
  ])
})

test('a route with no twin here still needs an account', async () => {
  const res = await dev.modFetch(null, `${api}/unban-requests?channel=chan`)
  expect(await res.json()).toEqual({ error: 'auth_required' })
  expect(calls).toEqual([])
})

test('the login asks for the held permissions plus the one, and keeps the token here', async () => {
  store.twitch_device_grant = grant
  scopes = ['moderator:manage:shoutouts', 'chat:read']
  const start = await dev.deviceLoginStart('chat_settings')
  expect(start).toMatchObject({ ok: true, code: 'ABCD' })
  expect(calls.find((c) => c.path === '/oauth2/device').form.scopes).toBe(
    'moderator:manage:shoutouts moderator:manage:chat_settings',
  )
  expect((await dev.deviceLoginPoll()).state).toBe('wait')
  tokenAnswer = () => json(200, { access_token: 'n', refresh_token: 'm', expires_in: 14000 })
  expect((await dev.deviceLoginPoll()).state).toBe('ok')
  expect(store.twitch_device_grant).toMatchObject({ access_token: 'n', refresh_token: 'm' })
})

test('a no at twitch ends the wait; an unknown tool starts nothing', async () => {
  await dev.deviceLoginStart('shield')
  tokenAnswer = () => json(400, { message: 'access_denied' })
  expect((await dev.deviceLoginPoll()).state).toBe('no')
  expect(await dev.deviceLoginStart('whispers')).toEqual({ ok: false })
  expect(store.twitch_device_grant).toBeUndefined()
})

test('a raid asks for its own permission, then goes from this channel to the other', async () => {
  const raid = { method: 'POST', body: JSON.stringify({ channel: 'chan', to_user: 'other' }) }
  store.twitch_device_grant = grant
  expect(await (await dev.modFetch(null, 'https://heatsync.org/twitch/raid', raid)).json()).toMatchObject({
    device_tool: 'raids',
  })
  scopes = ['channel:manage:raids']
  expect((await dev.modFetch(null, 'https://heatsync.org/twitch/raid', raid)).ok).toBe(true)
  expect(helix().map((c) => [c.method, c.path])).toEqual([['POST', '/helix/raids']])
})
