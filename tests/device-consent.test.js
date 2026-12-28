// The ask for a twitch permission with no heatsync account (multichat/device-consent.js): one consent covers every
// permission, so a login that lacks one is asked once; a no is not asked again by a call; the allow button of a
// panel always asks; another person's login says so and is never kept.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'device-consent.js'), 'utf8')
const EN = JSON.parse(readFileSync(join(import.meta.dir, '..', 'src', '_locales', 'en', 'messages.json'), 'utf8'))
const flush = () => new Promise((r) => setTimeout(r, 5))

let win
let prev
let sent // every message sent to the background
let toasts
let panes // the panels opened, each {label, buttons, finish}
let needs // tools the background still names as missing, in order
let pollState

function load() {
  let active = null
  const hsPanePanelOpenWith = (o) => {
    const pane = { label: o.label, buttons: o.buttons, finish: (ok) => o.onDone(ok) }
    panes.push(pane)
    active = pane
    return pane
  }
  return new Function(
    'document',
    'window',
    't',
    'showToast',
    'safeSendMessage',
    'hsPanePanelOpenWith',
    'activePanePanel',
    `${src}; return { dcSend, dcAllow }`,
  )(
    win.document,
    win,
    (k, subs = []) => `${k}${subs.length ? `:${subs.join(',')}` : ''}`,
    (m, kind) => toasts.push([m, kind]),
    async (m) => {
      sent.push(m.type)
      if (m.type === 'device_login_start')
        return { ok: true, code: 'ABCD', url: 'https://www.twitch.tv/activate', interval: 0 }
      if (m.type === 'device_login_poll') return { state: pollState }
      const tool = needs.shift()
      return tool ? { ok: false, error: 'relink_required', device_tool: tool } : { ok: true }
    },
    hsPanePanelOpenWith,
    { finish: (ok) => active?.finish(ok) },
  )
}
const button = (pane, text) => pane.buttons.find((b) => b.textContent === text)
const count = (type) => sent.filter((s) => s === type).length

beforeEach(() => {
  win = new Window()
  prev = [globalThis.document, globalThis.window]
  globalThis.document = win.document
  globalThis.window = win
  win.open = () => {}
  sent = []
  toasts = []
  panes = []
  needs = []
  pollState = 'ok'
})
afterEach(() => {
  ;[globalThis.document, globalThis.window] = prev
  win.close()
})

test('the ask says every permission comes at once, and the english never asks for "one more"', () => {
  expect(EN.mc_dc_ask.message).toContain('allow them all once')
  expect(EN.mc_dc_ask.message).not.toContain('one more')
})

test('a login lacking a permission is asked once with the whole set, and the call runs after the yes', async () => {
  needs = ['chat_settings']
  const dc = load()
  const done = dc.dcSend({ type: 'chat_settings' })
  await flush()
  expect(panes).toHaveLength(1)
  button(panes[0], 'mc_dc_allow').click()
  expect(await done).toEqual({ ok: true })
  expect(count('device_login_start')).toBe(1)
  expect(toasts).toEqual([])
  // after the yes a second tool that still names a missing permission is not asked about: the call is sent again
  needs = ['shield']
  expect(await dc.dcSend({ type: 'mod_suite' })).toEqual({ ok: true })
  expect(panes).toHaveLength(1)
  expect(count('device_login_start')).toBe(1)
})

test('a no is not asked again by a call, only by the allow button of a panel', async () => {
  needs = ['chat_settings', 'blocked_terms']
  const dc = load()
  const first = dc.dcSend({ type: 'chat_settings' })
  await flush()
  button(panes[0], 'mc_ms_cancel').click()
  expect(await first).toMatchObject({ ok: false, message: 'mc_dc_off:chat modes' })
  expect(toasts).toEqual([['mc_dc_off:chat modes', 'error']])
  const second = await dc.dcSend({ type: 'blocked_terms' })
  expect(second).toMatchObject({ ok: false, message: 'mc_dc_off:blocked terms' })
  expect(panes).toHaveLength(1)
  expect(count('device_login_start')).toBe(0)
  // the person pressing allow is asking
  let reopened = false
  const again = dc.dcAllow('blocked_terms', () => {
    reopened = true
  })
  await flush()
  expect(panes).toHaveLength(2)
  button(panes[1], 'mc_dc_allow').click()
  await again
  expect(reopened).toBe(true)
})

test('two calls that lack a permission at once share one ask', async () => {
  needs = ['chat_settings', 'shield']
  const dc = load()
  const a = dc.dcSend({ type: 'chat_settings' })
  const b = dc.dcSend({ type: 'mod_suite' })
  await flush()
  expect(panes).toHaveLength(1)
  button(panes[0], 'mc_dc_allow').click()
  expect(await a).toEqual({ ok: true })
  expect(await b).toEqual({ ok: true })
  expect(count('device_login_start')).toBe(1)
})

test("another person's login is said out loud and nothing is kept", async () => {
  needs = ['raids']
  pollState = 'other'
  const dc = load()
  const done = dc.dcSend({ type: 'raid' })
  await flush()
  button(panes[0], 'mc_dc_allow').click()
  expect(await done).toMatchObject({ ok: false, message: 'mc_dc_other' })
  expect(toasts).toEqual([['mc_dc_other', 'error']])
})
