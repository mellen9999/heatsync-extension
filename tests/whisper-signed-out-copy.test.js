// a twitch whisper with no heatsync login says what actually sends it: the browser's own twitch.tv session.
// off twitch.tv it asks for a twitch.tv tab; on twitch.tv with no twitch login it asks to log in there.
// Real code: sendTwitchWhisper out of whispers.js, stubs for the network and the twitch page.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'whispers.js'), 'utf8')
const start = SRC.indexOf('async function sendTwitchWhisper(')
const FN = SRC.slice(start, SRC.indexOf('\n}\n', start) + 3)

function run({ onTwitch, serverResp, loggedIn = false, hsAuthToken = true }) {
  const toasts = []
  const f = new Function(
    't',
    'showToast',
    'apiFetch',
    '_isOnTwitchPage',
    'sendTwitchWhisperDirect',
    'hsAuthToken',
    `${FN}\nreturn sendTwitchWhisper`,
  )(
    (k, subs) => (subs ? `${k}:${subs.join(',')}` : k),
    (m, kind) => toasts.push([m, kind]),
    async () => serverResp,
    () => onTwitch,
    async () => (loggedIn ? { ok: true } : { ok: false, noToken: true }),
    hsAuthToken,
  )
  return { f, toasts }
}

const noToken = { ok: false, status: 401, error: 'no twitch token' }

test('off twitch.tv, no twitch route: asks for a twitch.tv tab, not a heatsync login', async () => {
  const { f, toasts } = run({ onTwitch: false, serverResp: noToken })
  const r = await f('1', 'hi')
  expect(toasts).toEqual([['mc_whisper_open_twitch', 'error']])
  expect(r).toMatchObject({ ok: false, error: 'mc_whisper_open_twitch', errorKind: 'auth' })
})

test('off twitch.tv with no heatsync account and nothing connected: says where to connect', async () => {
  const { f } = run({ onTwitch: false, serverResp: noToken, hsAuthToken: false })
  expect((await f('1', 'hi')).error).toBe('wd_err_connect')
})

test('on twitch.tv with no twitch login in the browser: asks to log in on twitch.tv', async () => {
  const { f, toasts } = run({ onTwitch: true, serverResp: noToken })
  const r = await f('1', 'hi')
  expect(toasts).toEqual([['mc_whisper_twitch_login', 'error']])
  expect(r.errorKind).toBe('auth')
})

test('on twitch.tv signed in there: the whisper goes out from the browser session, no heatsync account', async () => {
  const { f, toasts } = run({ onTwitch: true, serverResp: noToken, loggedIn: true })
  expect(await f('1', 'hi')).toEqual({ ok: true })
  expect(toasts).toEqual([])
})
