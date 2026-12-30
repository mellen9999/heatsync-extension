// "copy my kick follows": the one button in the follow import picker that puts every kick channel this browser's
// kick login follows on the clipboard as ONE line (`/kickfollows a b c`) the desktop app and the terminal app
// take. kick has no public follow list, so the line is how a signed-out app learns them. the real worker answers
// the read; the real picker (happy-dom) draws the button and the toast.
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { bootSw, disposeAll, json } from './harness/sw.js'

afterEach(disposeAll)

const SESSION = { name: 'session_token', value: 'kick-session', domain: 'kick.com' }
const page = (slugs, nextCursor = null) => ({ nextCursor, channels: slugs.map((s) => ({ channel_slug: s })) })
const ask = (sw) => sw.send({ type: 'get_kick_followed_channels' })

describe('the worker read behind the button', () => {
  test('no kick login in this browser says so, apart from "follows nobody"', async () => {
    const sw = await bootSw({ cookies: [] })
    expect(await ask(sw)).toEqual({ channels: [], signedOut: true })
  })

  test('a kick login with follows answers them, lowercase', async () => {
    const sw = await bootSw({ cookies: [SESSION] })
    sw.net.on('https://kick.com/api/v2/channels/followed*', json(page(['Asmongold', 'sukasblood'])))
    expect(await ask(sw)).toEqual({ channels: [{ login: 'asmongold' }, { login: 'sukasblood' }] })
  })

  test('a kick login that follows nobody is not "signed out"', async () => {
    const sw = await bootSw({ cookies: [SESSION] })
    sw.net.on('https://kick.com/api/v2/channels/followed*', json(page([])))
    expect(await ask(sw)).toEqual({ channels: [] })
  })
})

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const MGMT = read('channel-mgmt.js')

// the real picker on a real page: `reply` is what the worker answers each message
function rig(reply, copyOk = true) {
  const win = new Window()
  const document = win.document
  const msgsEl = document.createElement('div')
  document.body.appendChild(msgsEl)
  const toasts = []
  const copied = []
  const asked = []
  const api = new Function(
    'document',
    'browser',
    't',
    'showToast',
    'window',
    'config',
    '_clearMessageIndices',
    'hideMultistreamBanner',
    'switchTab',
    'liveTarget',
    'fetchLiveStatusBatched',
    `${MGMT}
     return { renderFollowImportPicker }`,
  )(
    document,
    {
      runtime: {
        sendMessage: async (m) => {
          asked.push(m.type)
          return reply(m)
        },
      },
    },
    (k, subs) => (subs ? `${k}:${subs.join(',')}` : k),
    (msg, kind) => toasts.push([msg, kind]),
    {
      HS: {
        copyText: async (s) => {
          if (copyOk) copied.push(s)
          return copyOk
        },
      },
    },
    { channels: [] },
    () => {},
    () => {},
    () => {},
    () => 'live',
    async () => null,
  )
  return { api, msgsEl, toasts, copied, asked }
}

const buttons = (msgsEl) =>
  [...msgsEl.querySelectorAll('button, a, span, div')].filter((e) => e.textContent === 'mc_kick_follows_copy')

describe('the button in the picker', () => {
  test('one press copies one /kickfollows line and says how many', async () => {
    const r = rig((m) => {
      if (m.type === 'get_kick_followed_channels')
        return { channels: [{ login: 'asmongold' }, { login: 'sukasblood' }, { login: 'a-b_c' }] }
      return { error: 'twitch_login' }
    })
    await r.api.renderFollowImportPicker(r.msgsEl)
    const btn = buttons(r.msgsEl)
    expect(btn.length).toBe(1)
    r.asked.length = 0
    btn[0].click()
    await new Promise((res) => setTimeout(res, 20))
    expect(r.copied).toEqual(['/kickfollows asmongold sukasblood a-b_c'])
    expect(r.toasts).toEqual([['mc_kick_follows_copied:3', 'info']])
    expect(r.asked).toEqual([])
  })

  test('a list the picker could not read is asked once more on the press (a sign-in made since)', async () => {
    let n = 0
    const r = rig((m) => {
      if (m.type !== 'get_kick_followed_channels') return { error: 'twitch_login' }
      return n++ === 0 ? { channels: [], signedOut: true } : { channels: [{ login: 'late' }] }
    })
    await r.api.renderFollowImportPicker(r.msgsEl)
    buttons(r.msgsEl)[0].click()
    await new Promise((res) => setTimeout(res, 20))
    expect(r.copied).toEqual(['/kickfollows late'])
  })

  test('only well-formed names ride along, once each', async () => {
    const r = rig((m) => {
      if (m.type === 'get_kick_followed_channels')
        return {
          channels: [
            { login: 'ok' },
            { login: 'ok' },
            { login: 'bad name' },
            { login: 'x'.repeat(31) },
            { login: '/evil' },
            { login: 'fine_2' },
          ],
        }
      return { error: 'twitch_login' }
    })
    await r.api.renderFollowImportPicker(r.msgsEl)
    buttons(r.msgsEl)[0].click()
    await new Promise((res) => setTimeout(res, 20))
    expect(r.copied).toEqual(['/kickfollows ok fine_2'])
  })

  test('no kick login: nothing is copied and the toast says to sign in on kick.com', async () => {
    const r = rig((m) =>
      m.type === 'get_kick_followed_channels' ? { channels: [], signedOut: true } : { error: 'twitch_login' },
    )
    await r.api.renderFollowImportPicker(r.msgsEl)
    buttons(r.msgsEl)[0].click()
    await new Promise((res) => setTimeout(res, 20))
    expect(r.copied).toEqual([])
    expect(r.toasts).toEqual([['mc_kick_follows_signin', 'error']])
  })

  test('signed in on kick but following nobody: nothing is copied and the toast says so', async () => {
    const r = rig((m) => (m.type === 'get_kick_followed_channels' ? { channels: [] } : { error: 'twitch_login' }))
    await r.api.renderFollowImportPicker(r.msgsEl)
    buttons(r.msgsEl)[0].click()
    await new Promise((res) => setTimeout(res, 20))
    expect(r.copied).toEqual([])
    expect(r.toasts).toEqual([['mc_kick_follows_none', 'info']])
  })

  test('a clipboard that refuses says so instead of "copied"', async () => {
    const r = rig(
      (m) => (m.type === 'get_kick_followed_channels' ? { channels: [{ login: 'a' }] } : { error: 'twitch_login' }),
      false,
    )
    await r.api.renderFollowImportPicker(r.msgsEl)
    buttons(r.msgsEl)[0].click()
    await new Promise((res) => setTimeout(res, 20))
    expect(r.toasts).toEqual([['common_clipboard_blocked', 'error']])
  })
})
