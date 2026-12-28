// The mod tools with no heatsync account (background/06-twitch-device.js): a missing permission is named before any
// change is sent, an allowed tool goes to twitch's helix with the device's own token, one login asks for the whole
// set at once and replaces a held one only when it is the same person, and a route with no twin here still says
// "needs an account".
import { beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = readFileSync(join(import.meta.dir, '..', 'src', 'background', '06-twitch-device.js'), 'utf8')
let store
let calls
let scopes
let tokenAnswer
let newcomer
const json = (status, body) => new Response(JSON.stringify(body), { status })
const fetchWithTimeout = async (url, init = {}) => {
  const u = new URL(url)
  const form = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : null
  calls.push({ host: u.host, path: u.pathname, method: init.method || 'GET', form, body: form ? null : init.body })
  // the token a finished login hands over is 'n'; whoever typed the code is `newcomer`
  if (u.pathname === '/oauth2/validate')
    return json(200, init.headers?.Authorization === 'OAuth n' ? newcomer : { scopes, user_id: '7', login: 'me' })
  if (u.pathname === '/oauth2/revoke') return json(200, {})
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
// the server's TWITCH_DEVICE_ALL_SCOPES (the same twenty; twitch does not read an order)
const ALL =
  'chat:read chat:edit user:read:emotes moderator:manage:banned_users moderator:manage:chat_messages user:read:moderated_channels user:manage:whispers user:read:follows moderator:manage:chat_settings moderator:read:shield_mode moderator:manage:shield_mode moderator:manage:announcements channel:manage:polls channel:manage:predictions channel:manage:vips channel:manage:moderators moderator:read:blocked_terms moderator:manage:blocked_terms moderator:manage:shoutouts channel:manage:raids'
const asked = () =>
  calls
    .find((c) => c.path === '/oauth2/device')
    .form.scopes.split(' ')
    .sort()
const done = () => {
  tokenAnswer = () => json(200, { access_token: 'n', refresh_token: 'm', expires_in: 14000 })
}

beforeEach(() => {
  store = {}
  calls = []
  scopes = []
  tokenAnswer = () => json(400, { message: 'authorization_pending' })
  newcomer = { scopes: ALL.split(' '), user_id: '7', login: 'me' }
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

test('one login asks for the whole set, whichever tool asked, and keeps the token here', async () => {
  const start = await dev.deviceLoginStart('chat_settings')
  expect(start).toMatchObject({ ok: true, code: 'ABCD' })
  expect(asked()).toEqual(ALL.split(' ').sort())
  expect(ALL.split(' ')).toHaveLength(20)
  expect((await dev.deviceLoginPoll()).state).toBe('wait')
  done()
  expect((await dev.deviceLoginPoll()).state).toBe('ok')
  expect(store.twitch_device_grant).toMatchObject({ access_token: 'n', refresh_token: 'm', user_id: '7' })
})

test('an old login asks for the same whole set, and the same person replaces it', async () => {
  store.twitch_device_grant = grant
  scopes = ['moderator:manage:shoutouts', 'chat:read']
  await dev.deviceLoginStart('shield')
  expect(asked()).toEqual(ALL.split(' ').sort())
  done()
  expect((await dev.deviceLoginPoll()).state).toBe('ok')
  expect(store.twitch_device_grant).toMatchObject({ access_token: 'n', user_id: '7' })
  expect(calls.some((c) => c.path === '/oauth2/revoke')).toBe(false)
})

test("another person's login is not kept: the held one stays and theirs is ended at twitch", async () => {
  store.twitch_device_grant = grant
  newcomer = { scopes: ALL.split(' '), user_id: '9', login: 'someone' }
  await dev.deviceLoginStart('raids')
  done()
  expect((await dev.deviceLoginPoll()).state).toBe('other')
  expect(store.twitch_device_grant).toEqual(grant)
  const revoke = calls.find((c) => c.path === '/oauth2/revoke')
  expect(revoke.form).toMatchObject({ token: 'n' })
  // nothing pending is left to be finished by a second poll
  expect((await dev.deviceLoginPoll()).state).toBe('no')
})

test('a token that holds the whole set is never asked again', async () => {
  store.twitch_device_grant = grant
  scopes = ALL.split(' ')
  for (const route of ['chat-settings', 'shield', 'blocked-terms', 'shoutout']) {
    const res = await dev.modFetch(null, `${api}/${route}?channel=chan&to_user=x`, {
      method: 'POST',
      body: '{"settings":{}}',
    })
    expect(res.status).toBeLessThan(400)
  }
})

test('a no at twitch ends the wait; an unknown tool starts nothing', async () => {
  await dev.deviceLoginStart('shield')
  tokenAnswer = () => json(400, { message: 'access_denied' })
  expect((await dev.deviceLoginPoll()).state).toBe('no')
  expect(await dev.deviceLoginStart('whispers')).toEqual({ ok: false })
  expect(store.twitch_device_grant).toBeUndefined()
  // a no never touches the login already held
  store.twitch_device_grant = grant
  await dev.deviceLoginStart('shield')
  expect((await dev.deviceLoginPoll()).state).toBe('no')
  expect(store.twitch_device_grant).toEqual(grant)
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
