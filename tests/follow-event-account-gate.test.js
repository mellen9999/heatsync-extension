/**
 * A channel hidden on the account (the phone's "hide events from <channel>") stays quiet here, whichever door its
 * yellow lines come by: the follow frame or the room's own, its tab included. The list is read at start and again when
 * the socket is back, and a change made on another device arrives live (the `follow_event_filters_changed` push).
 * Real follow-events.js + follow-event-hide.js in one scope against a fake account; nothing touches a real one.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const UTILS = read('src/lib/utils.js')
const platformFn = UTILS.slice(
  UTILS.indexOf('function streamEventPlatform('),
  UTILS.indexOf('/**', UTILS.indexOf('function streamEventPlatform(')),
)
const TABS = read('src/multichat/main-tabs.js')
const spikeFn = TABS.slice(TABS.indexOf('const _momentSeen'), TABS.indexOf('// Inject an inline notification'))

function rig({ auth = 'tok', account = { mode: 'all', list: ['gamesdonequick'] }, rows = [] } = {}) {
  const seen = { removed: [], spikes: [] }
  const state = { account }
  const scope = {
    hsFollowEvt: globalThis.hsFollowEvt,
    hsAuthToken: auth,
    log: () => {},
    t: (k) => k,
    showToast: () => {},
    feRepaint: () => {},
    removeRow: (el) => seen.removed.push(el),
    document: { querySelectorAll: () => rows },
    api: { storage: { local: { get: async () => ({}), set: async () => {} } } },
    apiFetch: async (path) =>
      path === '/api/settings'
        ? { ok: true, data: { settings: { followEventChannels: state.account } } }
        : { ok: true },
    config: { channels: [{ twitch: 'gamesdonequick' }, { twitch: 'other' }] },
    getCurrentChannel: () => '',
    injectInlineNotif: (type, msg) => seen.spikes.push([type, msg.momentChannel]),
  }
  const mod = new Function(
    'scope',
    `with (scope) { ${platformFn}\n${read('src/multichat/follow-event-hide.js')}\n${read('src/multichat/follow-events.js')}\n${spikeFn}
      return { hsFollowEventHidden, feWarm, feOnPush, feForget, feData, handleMomentSpike, setAuth: (v) => { scope.hsAuthToken = v } } }`,
  )(scope)
  return { ...mod, seen, state }
}
const yellow = (eventClass, channel = 'gamesdonequick', platform = 'twitch') => ({
  type: 'stream-event',
  eventClass,
  channel,
  platform,
})
const settle = () => new Promise((r) => setTimeout(r, 0))
const DOORS = [
  'event-follow event-online',
  'event-follow event-update',
  'event-follow event-offline',
  'event-online',
  'event-update',
  'event-offline',
  'event-raid',
  'event-shoutout',
]

describe('a channel hidden on the account, read at start', () => {
  test('every yellow line of it is held back, by both doors; other channels and other kinds of line are not', async () => {
    const r = rig()
    r.feWarm()
    await settle()
    for (const c of DOORS) expect(r.hsFollowEventHidden(yellow(c))).toBe(true)
    expect(r.hsFollowEventHidden(yellow('event-online', 'GamesDoneQuick'))).toBe(true)
    expect(r.hsFollowEventHidden(yellow('event-online', 'other'))).toBe(false)
    expect(r.hsFollowEventHidden(yellow('event-online', 'gamesdonequick', 'kick'))).toBe(false)
    // chatters and the channel's points / subs / hype are not "events" of the list
    expect(r.hsFollowEventHidden({ type: 'msg', channel: 'gamesdonequick' })).toBe(false)
    expect(r.hsFollowEventHidden(yellow('event-redeem'))).toBe(false)
  })

  test('before the list has come it holds nothing back, and signed out the account list is not read', async () => {
    const r = rig()
    expect(r.hsFollowEventHidden(yellow('event-online'))).toBe(false)
    const out = rig({ auth: false })
    out.feWarm()
    await settle()
    expect(out.hsFollowEventHidden(yellow('event-online'))).toBe(false)
  })

  test("'only' mode hides whatever is not on the list", async () => {
    const r = rig({ account: { mode: 'only', list: ['other'] } })
    r.feWarm()
    await settle()
    expect(r.hsFollowEventHidden(yellow('event-online', 'other'))).toBe(false)
    expect(r.hsFollowEventHidden(yellow('event-online'))).toBe(true)
  })

  test('a hot-chat spike for it is not called either', async () => {
    const r = rig()
    r.feWarm()
    await settle()
    r.handleMomentSpike({ channel: 'gamesdonequick', platform: 'twitch', rate: 9, baseline: 1 })
    r.handleMomentSpike({ channel: 'other', platform: 'twitch', rate: 9, baseline: 1 })
    expect(r.seen.spikes).toEqual([['moment', 'other']])
  })
})

describe('a change made on another device', () => {
  test('a hide arrives live: new lines stop and the ones already drawn stay (the site drops only its own hide)', async () => {
    const drawn = { dataset: { hsEvtChannel: 'other', hsEvtPlatform: 'twitch' } }
    const r = rig({ account: { mode: 'all', list: [] }, rows: [drawn] })
    r.feWarm()
    await settle()
    expect(r.hsFollowEventHidden(yellow('event-online', 'other'))).toBe(false)
    expect(r.feOnPush({ channels: { mode: 'all', list: ['other'] } })).toBe(true)
    expect(r.hsFollowEventHidden(yellow('event-online', 'other'))).toBe(true)
    expect(r.seen.removed).toEqual([])
  })

  test('an unhide brings back future lines only', async () => {
    const r = rig()
    r.feWarm()
    await settle()
    r.feOnPush({ channels: { mode: 'all', list: [] } })
    expect(r.hsFollowEventHidden(yellow('event-online'))).toBe(false)
  })

  test('a socket that was away missed the push: the reconnect reads the list again', async () => {
    const r = rig({ account: { mode: 'all', list: [] } })
    r.feWarm()
    await settle()
    expect(r.hsFollowEventHidden(yellow('event-online'))).toBe(false)
    r.state.account = { mode: 'all', list: ['gamesdonequick'] }
    r.feWarm()
    await settle()
    expect(r.hsFollowEventHidden(yellow('event-online'))).toBe(true)
  })

  test('another account signing in does not inherit the last list', async () => {
    const r = rig()
    r.feWarm()
    await settle()
    r.feForget()
    expect(r.hsFollowEventHidden(yellow('event-online'))).toBe(false)
  })

  test('wired: the socket coming back reads the list again (a change sent while it was away is never replayed)', () => {
    expect(read('src', 'multichat', 'main-state.js')).toContain("if (msg?.type === 'ws_connected') feWarm()")
  })
})
