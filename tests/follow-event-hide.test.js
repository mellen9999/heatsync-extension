// "hide events from <channel>" on a followed channel's went-live / switched / offline line.
// The server holds the rule (POST /api/follow-events/hide edits the account's list); the panel asks it, then takes
// the drawn lines out and keeps the channel hidden for as long as a buffered or saved line can come back.
// The module runs from the real source; the call sites are read.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const SRC = read('src/multichat/follow-event-hide.js')
// the real row-namer of the menu (ctx-menu.js): it says where the name sits in the row's words
const CTX = read('src/multichat/ctx-menu.js')
const NAMED = CTX.slice(CTX.indexOf('function hsCtxNamed('), CTX.indexOf('/** A menu row whose action changed'))
const UTILS = read('src/lib/utils.js')
const platformFn = UTILS.slice(
  UTILS.indexOf('function streamEventPlatform('),
  UTILS.indexOf('/**', UTILS.indexOf('function streamEventPlatform(')),
)

function rig({ auth = 'tok', reply = { ok: true }, stored = {}, rows = [], device = [] } = {}) {
  const calls = { fetch: [], toast: [], removed: [], saved: [] }
  const api = {
    storage: {
      local: {
        get: async (k) => (k === 'hs_follow_hidden_device' ? { [k]: device } : { hs_follow_hidden: stored }),
        set: async (v) => {
          calls.saved.push(v)
          return undefined
        },
      },
    },
  }
  const document = { querySelectorAll: () => rows }
  const mod = new Function(
    'api',
    'log',
    'document',
    'hsAuthToken',
    't',
    'apiFetch',
    'showToast',
    'removeRow',
    `${platformFn}\n${NAMED}\n${SRC}\nreturn { followEventHideMenu, hsFollowEventHidden, hsFollowDeviceMerge, hsFollowDeviceShow, hsFollowDevice, hsFollowDeviceClean }`,
  )(
    api,
    () => {},
    document,
    auth,
    (k, a = []) => `${k}:${a.join(',')}`,
    async (path, opts) => {
      calls.fetch.push([path, opts])
      return reply
    },
    (msg, type) => calls.toast.push([msg, type]),
    (el) => calls.removed.push(el),
  )
  return { ...mod, calls }
}
const row = (channel, platform = 'twitch') => ({ dataset: { hsEvtChannel: channel, hsEvtPlatform: platform } })
const line = (o = {}) => ({
  type: 'stream-event',
  eventClass: 'event-follow event-update',
  channel: 'kai',
  platform: 'twitch',
  ...o,
})

describe('the menu item', () => {
  test('is offered on a follow row, named by its channel, and nowhere else', () => {
    const r = rig()
    const { item } = r.followEventHideMenu(row('kai'))
    expect(item.label).toBe('mc_ctx_hide_events:kai')
    // the menu's colour map: the row names its action, and says which letters are the channel's name
    expect(item.act).toBe('hide_events')
    expect(item.label.slice(...item.extra)).toBe('kai')
    expect(r.followEventHideMenu(null)).toBeNull()
    expect(r.followEventHideMenu({ dataset: {} })).toBeNull()
  })

  test('signed out it is offered too: it keeps the channel on this device and never asks the server', async () => {
    const mine = [row('kai'), row('kai', 'kick'), row('other')]
    const r = rig({ auth: false, rows: mine })
    const menu = r.followEventHideMenu(row('kai'))
    expect(menu.item.label).toBe('mc_ctx_hide_events:kai')
    await menu.item.fn()
    expect(r.calls.fetch).toEqual([])
    expect(r.calls.removed).toEqual([mine[0]])
    expect(r.calls.saved).toEqual([{ hs_follow_hidden_device: [{ platform: 'twitch', channel: 'kai' }] }])
    expect(r.calls.toast[0][0]).toBe('mc_toast_follow_events_hidden_device:kai')
    expect(r.hsFollowEventHidden(line())).toBe(true)
    expect(r.hsFollowEventHidden(line({ channel: 'other' }))).toBe(false)
  })

  test('choosing it asks the server, then clears the drawn lines of that channel only', async () => {
    const mine = [row('kai'), row('kai', 'kick'), row('other')]
    const r = rig({ rows: mine })
    await r.followEventHideMenu(row('kai')).item.fn()
    expect(r.calls.fetch).toEqual([
      ['/api/follow-events/hide', { method: 'POST', body: { platform: 'twitch', channel: 'kai' } }],
    ])
    expect(r.calls.removed).toEqual([mine[0]])
    expect(r.calls.toast[0][0]).toBe('mc_toast_follow_events_hidden:kai · heatsync.org')
    expect(r.calls.saved.length).toBe(1)
  })

  test('a refused hide says so, keeps every line and remembers nothing', async () => {
    const r = rig({ reply: { ok: false, status: 409 }, rows: [row('kai')] })
    await r.followEventHideMenu(row('kai')).item.fn()
    expect(r.calls.removed).toEqual([])
    expect(r.calls.toast).toEqual([['mc_feed_action_failed:', 'error']])
    expect(r.hsFollowEventHidden(line())).toBe(false)
    expect(r.calls.saved).toEqual([])
  })
})

describe('the gate buildMessageDiv asks', () => {
  test("a hidden channel's follow line is held back, by platform, any case; its own tab events and other channels are not", async () => {
    const r = rig()
    await r.followEventHideMenu(row('kai')).item.fn()
    expect(r.hsFollowEventHidden(line())).toBe(true)
    expect(r.hsFollowEventHidden(line({ channel: 'KAI' }))).toBe(true)
    expect(r.hsFollowEventHidden(line({ platform: undefined }))).toBe(true)
    expect(r.hsFollowEventHidden(line({ platform: 'kick' }))).toBe(false)
    expect(r.hsFollowEventHidden(line({ channel: 'other' }))).toBe(false)
    expect(r.hsFollowEventHidden(line({ eventClass: 'event-online' }))).toBe(false)
    expect(r.hsFollowEventHidden({ type: 'msg', channel: 'kai' })).toBe(false)
  })

  test('a hidden channel is remembered across a reload, and forgotten once a stored line could no longer exist', async () => {
    const fresh = rig({ stored: { 'twitch|kai': Date.now() - 1000 } })
    await new Promise((r) => setTimeout(r, 0))
    expect(fresh.hsFollowEventHidden(line())).toBe(true)
    const old = rig({ stored: { 'twitch|kai': Date.now() - 4 * 3600 * 1000 } })
    await new Promise((r) => setTimeout(r, 0))
    expect(old.hsFollowEventHidden(line())).toBe(false)
  })
})

describe('the wiring', () => {
  test('the row builder asks the gate and marks follow rows; the menu and the build list know the module', () => {
    const msgs = read('src/multichat/main-messages.js')
    expect(msgs.indexOf('hsFollowEventHidden(m)')).toBeGreaterThan(msgs.indexOf("if (m.type === 'stream-event') {"))
    expect(msgs).toContain('div.dataset.hsEvtChannel = chLc')
    const input = read('src/multichat/input.js')
    expect(input).toContain("followEventHideMenu(/** @type {Element} */ (e.target).closest('.hs-mc-stream-event'))")
    expect(input).toContain('followEventHideOpen(e, evtHide)')
    expect(input).toContain('leadItems: evtHide ? [evtHide.item')
    expect(read('build.js')).toContain("'follow-event-hide.js'")
  })
})

describe('hidden on this device', () => {
  test('a stored list filters its lines from the first draw, with no expiry', async () => {
    const r = rig({
      auth: false,
      device: [{ platform: 'twitch', channel: 'Kai' }, { platform: '../x', channel: 'a' }, null],
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(r.hsFollowEventHidden(line())).toBe(true)
    expect(r.hsFollowEventHidden(line({ eventClass: 'event-sub' }))).toBe(false)
    expect([...r.hsFollowDevice.keys()]).toEqual(['twitch|kai'])
  })

  test('showing a channel again takes it off the list and saves', async () => {
    const r = rig({ auth: false, device: [{ platform: 'twitch', channel: 'kai' }] })
    await Promise.resolve()
    await Promise.resolve()
    r.hsFollowDeviceShow('twitch|kai')
    expect(r.hsFollowEventHidden(line())).toBe(false)
    expect(r.calls.saved).toEqual([{ hs_follow_hidden_device: [] }])
  })

  test('at login each channel goes to the account list and leaves the device; a refusal stops and keeps the rest', async () => {
    const r = rig({
      device: [
        { platform: 'twitch', channel: 'a' },
        { platform: 'twitch', channel: 'b' },
      ],
    })
    await Promise.resolve()
    await Promise.resolve()
    await r.hsFollowDeviceMerge()
    expect(r.calls.fetch.map((f) => f[1].body.channel)).toEqual(['a', 'b'])
    expect(r.hsFollowDevice.size).toBe(0)
    // still hidden: the account list now holds them, and the pane remembers for the lines it holds
    expect(r.hsFollowEventHidden(line({ channel: 'a' }))).toBe(true)

    const bad = rig({
      reply: { ok: false, status: 429 },
      device: [
        { platform: 'twitch', channel: 'a' },
        { platform: 'twitch', channel: 'b' },
      ],
    })
    await Promise.resolve()
    await Promise.resolve()
    await bad.hsFollowDeviceMerge()
    expect(bad.calls.fetch).toHaveLength(1)
    expect(bad.hsFollowDevice.size).toBe(2)
  })

  test('signed out: nothing is sent at merge time', async () => {
    const r = rig({ auth: false, device: [{ platform: 'twitch', channel: 'a' }] })
    await Promise.resolve()
    await Promise.resolve()
    await r.hsFollowDeviceMerge()
    expect(r.calls.fetch).toEqual([])
  })
})
