// the send order of a twitch whisper, the same on twitch.tv, kick.com and youtube.com:
//   (a) the browser's own twitch connection (straight to twitch)  (b) heatsync's route, signed in with twitch linked
//   (c) neither: the whispers tab says to connect twitch.
// Real code: sendTwitchWhisper out of whispers.js, stubs for the network and the panel.
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const SRC = readFileSync(join(ROOT, 'src', 'multichat', 'whispers.js'), 'utf8')
const start = SRC.indexOf('async function sendTwitchWhisper(')
const FN = SRC.slice(start, SRC.indexOf('\n}\n', start) + 3)

function run({ direct = false, hsAuthToken = 'tok', serverResp = { ok: true }, throws = false }) {
  const log = { toasts: [], calls: [], direct: [], connect: 0 }
  const f = new Function(
    't',
    'showToast',
    'apiFetch',
    'hsAuthToken',
    'wdCanSend',
    'wdSend',
    'wdNeedConnect',
    `${FN}\nreturn sendTwitchWhisper`,
  )(
    (k, subs) => (subs ? `${k}:${subs.join(',')}` : k),
    (m, kind) => log.toasts.push([m, kind]),
    async (path, init) => {
      log.calls.push([path, init.body])
      if (throws) throw new Error('down')
      return serverResp
    },
    hsAuthToken,
    () => direct,
    async (to, text, key) => {
      log.direct.push([to, text, key])
      return { ok: true, id: 'out-1' }
    },
    () => log.connect++,
  )
  return { f, log }
}

describe('a twitch whisper goes out in order', () => {
  test('(a) a connected browser goes straight to twitch, heatsync is not asked, even signed in', async () => {
    const { f, log } = run({ direct: true })
    expect(await f('1', 'hi', 'twitch:bob')).toEqual({ ok: true, id: 'out-1' })
    expect(log.direct).toEqual([['1', 'hi', 'twitch:bob']])
    expect(log.calls).toEqual([])
  })

  test('(b) signed in with twitch linked: heatsync sends it', async () => {
    const { f, log } = run({})
    expect(await f('1', 'hi')).toEqual({ ok: true })
    expect(log.calls).toEqual([['/api/twitch/whisper', { toUserId: '1', message: 'hi' }]])
    expect(log.direct).toEqual([])
  })

  test('(c) signed out and not connected: asks to connect in the whispers tab, sends nothing', async () => {
    const { f, log } = run({ hsAuthToken: '' })
    const r = await f('1', 'hi')
    expect(r).toMatchObject({ ok: false, error: 'wd_err_connect', errorKind: 'auth' })
    expect(log.toasts).toEqual([['wd_err_connect', 'error']])
    expect(log.connect).toBe(1)
    expect(log.calls).toEqual([])
  })

  test('(c) signed in but no twitch linked: the same ask, and the connect box opens', async () => {
    const { f, log } = run({ serverResp: { ok: false, status: 401, error: 'no twitch token' } })
    expect(await f('1', 'hi')).toMatchObject({ ok: false, error: 'wd_err_connect', errorKind: 'auth' })
    expect(log.connect).toBe(1)
  })

  test('a missing whisper permission on the linked login still offers the relink', async () => {
    const { f } = run({ serverResp: { ok: false, status: 401, relink_required: true, error: 'relink twitch' } })
    expect(await f('1', 'hi')).toMatchObject({ ok: false, errorKind: 'relink' })
  })

  test('heatsync down says so, never a twitch fallback', async () => {
    const { f, log } = run({ throws: true })
    expect(await f('1', 'hi')).toMatchObject({ ok: false, errorKind: 'server' })
    expect(log.direct).toEqual([])
  })

  test('it never asks which site it is on', () => {
    expect(FN).not.toMatch(/location|_isOnTwitchPage|getTwitchLoginAsync/)
  })
})

describe('twitch whispers never ride twitch.tv or its website api', () => {
  const walk = (d, out = []) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n)
      if (n === '_locales') continue
      if (statSync(p).isDirectory()) walk(p, out)
      else if (p.endsWith('.js')) out.push(p)
    }
    return out
  }
  test('no SendWhisper search term, no whisper through apolloMutate, anywhere in src', () => {
    for (const p of walk(join(ROOT, 'src'))) {
      const code = readFileSync(p, 'utf8')
      expect(code.includes('SendWhisper')).toBe(false)
      if (/whisper/i.test(p.slice(ROOT.length))) expect(code).not.toMatch(/apolloMutate|gqlMutation|gql\.twitch/)
    }
  })
})
