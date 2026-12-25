/**
 * Push is opt-in and went-live toasts are pickable (N01, N06).
 *
 *  - nothing subscribes on sign-in or on a worker wake unless the switch (hs_push_on) is on;
 *    the switch turning on subscribes, turning off unsubscribes on the server too
 *  - an existing silent subscriber is migrated to "on" once, so nobody loses alerts
 *  - one gate at delivery (claimGoLiveToast) answers the page toast and the background toast:
 *    all channels, or only the picked ones, and once per channel per broadcast
 *
 * Runs the real background source, evaluated in isolation against fakes.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bgSource } from './bg-src.js'

const BG = bgSource()
const SRC_DIR = join(import.meta.dir, '..', 'src')
const read = (p) => readFileSync(join(SRC_DIR, p), 'utf8')

function fn(name) {
  const start = BG.indexOf(`function ${name}(`)
  if (start === -1) throw new Error(`${name} not found`)
  const head = BG.lastIndexOf('\n', start) + 1
  const end = BG.indexOf('\n}\n', start)
  return BG.slice(head, end + 2)
}
function constLine(name) {
  const m = BG.match(new RegExp(`^const ${name}\\s*=.*$`, 'm'))
  if (!m) throw new Error(`${name} not found`)
  return m[0]
}

const NAMES = [
  'goLiveKey',
  'claimGoLiveToast',
  'endGoLiveBroadcast',
  'migratePushSwitch',
  'confirmPushIfOn',
  'pushSignedOut',
  'setPushSwitch',
  'goLiveSetMode',
  'goLivePick',
  'refreshGoLive',
]
// the whole switch + gate block, as the bundle carries it
const BLOCK = BG.slice(BG.indexOf('const GOLIVE_BROADCAST_MS'), BG.indexOf('// Receive a push message'))

// a tiny storage area + fake server; `sub` is the browser-side push subscription
function rig({ local = {}, sub = null, token = 'tok', server = {}, me = 'acct-a' } = {}) {
  const calls = []
  const store = { ...local }
  const session = {}
  const area = (obj) => ({
    get: async (keys) => {
      const ks = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(obj)
      const out = {}
      for (const k of ks) if (k in obj) out[k] = obj[k]
      return out
    },
    set: async (o) => Object.assign(obj, o),
    remove: async (k) => {
      for (const x of [].concat(k)) delete obj[x]
    },
  })
  const state = { me, sub, mode: server.mode ?? 'all', picks: server.picks ?? [], failPut: false }
  const browser = { storage: { local: area(store), session: area(session) } }
  const self = {
    registration: {
      pushManager: {
        getSubscription: async () => state.sub,
        subscribe: async () => {
          state.sub = {
            endpoint: 'https://push.example/x',
            toJSON: () => ({ endpoint: 'e', keys: { p256dh: 'a', auth: 'b' } }),
            unsubscribe: async () => {
              state.sub = null
            },
          }
          return state.sub
        },
      },
    },
  }
  const fetchWithTimeout = async (url, opts = {}) => {
    const method = opts.method || 'GET'
    calls.push(`${method} ${url.replace('https://heatsync.org', '')}`)
    const ok = (body) => ({ ok: true, status: 200, json: async () => body })
    if (url.endsWith('/api/auth/me')) {
      if (state.meFails) return { ok: false, status: 503, json: async () => ({}) }
      return ok({ id: state.me })
    }
    if (url.endsWith('/api/push/vapid-key')) return ok({ key: 'AAAA' })
    if (url.endsWith('/api/push/subscribe')) return ok({})
    if (url.endsWith('/api/push/unsubscribe')) return ok({})
    if (url.endsWith('/api/push/preferences') && method === 'GET') return ok({ going_live_mode: state.mode })
    if (url.endsWith('/api/push/preferences')) {
      if (state.failPut) return { ok: false, status: 500, json: async () => ({}) }
      state.mode = JSON.parse(opts.body).going_live_mode
      return ok({ success: true })
    }
    if (url.endsWith('/api/push/picks') && method === 'GET') return ok({ picks: state.picks })
    if (url.endsWith('/api/push/picks')) {
      if (state.failPut) return { ok: false, status: 500, json: async () => ({}) }
      state.picks = JSON.parse(opts.body).picks
      return ok({ success: true })
    }
    throw new Error(`unexpected ${method} ${url}`)
  }
  const prelude = "const API_URL = 'https://heatsync.org'"
  const env = new Function(
    'browser',
    'self',
    'chrome',
    'fetchWithTimeout',
    'log',
    'getAuthCookie',
    'urlB64ToUint8Array',
    'now',
    `${prelude}
     let authToken = ${JSON.stringify(token)}
     const Date = { now: () => now.t }
     ${BLOCK}
     ${[fn('subscribeToPush'), fn('unsubscribeFromPush')].join('\n')}
     return { ${NAMES.join(', ')}, subscribeToPush, unsubscribeFromPush }`,
  )
  const now = { t: 1_000_000 }
  const api = env(
    browser,
    self,
    { storage: { session: { set() {}, remove() {} } } },
    fetchWithTimeout,
    () => {},
    async () => token,
    () => new Uint8Array(4),
    now,
  )
  return { api, store, state, calls, now, session }
}

describe('the push switch', () => {
  test('a worker wake or a sign-in does nothing while the switch is off', async () => {
    const r = rig({ local: { hs_push_on: false } })
    await r.api.confirmPushIfOn('tok')
    expect(r.calls).toEqual([])
    expect(r.state.sub).toBe(null)
  })

  test('a never-asked user (no key, no subscription) stays off and is never subscribed', async () => {
    const r = rig()
    await r.api.migratePushSwitch()
    await r.api.confirmPushIfOn('tok')
    expect(r.store.hs_push_on).toBe(false)
    expect(r.calls).toEqual([])
  })

  test('an existing silent subscriber is kept and shown as on', async () => {
    const r = rig({ sub: { endpoint: 'https://push.example/old', unsubscribe: async () => {} } })
    await r.api.migratePushSwitch()
    expect(r.store.hs_push_on).toBe(true)
    expect(r.state.sub).not.toBe(null)
  })

  test('migration never overrides a choice already made', async () => {
    const r = rig({ local: { hs_push_on: false }, sub: { endpoint: 'x', unsubscribe: async () => {} } })
    await r.api.migratePushSwitch()
    expect(r.store.hs_push_on).toBe(false)
  })

  test('on: subscribes in the browser and on the server, switch reads on', async () => {
    const r = rig({ local: { hs_push_on: false } })
    const res = await r.api.setPushSwitch(true)
    expect(res.ok).toBe(true)
    expect(r.store.hs_push_on).toBe(true)
    expect(r.state.sub).not.toBe(null)
    expect(r.calls).toContain('POST /api/push/subscribe')
  })

  test('on while signed out fails loud and stays off', async () => {
    const r = rig({ token: null, local: { hs_push_on: false } })
    const res = await r.api.setPushSwitch(true)
    expect(res.ok).toBe(false)
    expect(r.store.hs_push_on).toBe(false)
    expect(r.calls).toEqual([])
  })

  test('off: unsubscribes in the browser and deletes the server row, and a later wake does not bring it back', async () => {
    const r = rig({ local: { hs_push_on: true } })
    await r.api.setPushSwitch(true)
    r.calls.length = 0
    const res = await r.api.setPushSwitch(false)
    expect(res.ok).toBe(true)
    expect(r.store.hs_push_on).toBe(false)
    expect(r.state.sub).toBe(null)
    expect(r.calls).toContain('DELETE /api/push/unsubscribe')
    r.calls.length = 0
    await r.api.confirmPushIfOn('tok') // the sign-in / wake path
    expect(r.calls).toEqual([])
    expect(r.state.sub).toBe(null)
  })

  test('the wake path keeps an on switch alive', async () => {
    const r = rig({ local: { hs_push_on: true } })
    await r.api.confirmPushIfOn('tok')
    expect(r.state.sub).not.toBe(null)
  })

  test('no call site subscribes except through the switch', () => {
    const calls = [...BG.matchAll(/\bsubscribeToPush\(/g)].length
    // the definition, setPushSwitch and confirmPushIfOn (twice): nothing else
    expect(calls).toBe(4)
    const auth = read('background/02-auth-live.js')
    expect(auth).not.toContain('subscribeToPush(')
    expect(auth).toContain('confirmPushIfOn(')
    expect(read('background/08-diag-push.js')).toContain('confirmPushIfOn(authToken)')
  })

  test('the sign-out path asks pushSignedOut with the cookie cause, nothing else touches the switch', () => {
    const auth = read('background/02-auth-live.js')
    const out = auth.slice(auth.indexOf('Auth cookie removed'), auth.indexOf('Auth cookie set'))
    expect(out).toContain('pushSignedOut(changeInfo.cause')
    expect(out).not.toContain('unsubscribeFromPush(')
    expect(out).not.toContain('hs_push_on')
  })
})

describe('the went-live gate', () => {
  test('all channels: every channel passes', async () => {
    const r = rig({ local: { hs_golive_mode: 'all' } })
    expect(await r.api.claimGoLiveToast('twitch', 'strm_4', 'online')).toBe(true)
    expect(await r.api.claimGoLiveToast('kick', 'zq7', 'online')).toBe(true)
  })

  test('only picked: an unpicked channel is refused, a picked one passes (any case)', async () => {
    const r = rig({ local: { hs_golive_mode: 'picked', hs_golive_picks: ['twitch/strm_4'] } })
    expect(await r.api.claimGoLiveToast('twitch', 'zq7', 'online')).toBe(false)
    expect(await r.api.claimGoLiveToast('kick', 'strm_4', 'online')).toBe(false)
    expect(await r.api.claimGoLiveToast('twitch', 'Strm_4', 'online')).toBe(true)
  })

  test('a refused channel does not spend the broadcast: picking it later still toasts', async () => {
    const r = rig({ local: { hs_golive_mode: 'picked', hs_golive_picks: [] } })
    expect(await r.api.claimGoLiveToast('twitch', 'strm_4', 'online')).toBe(false)
    r.store.hs_golive_picks = ['twitch/strm_4']
    expect(await r.api.claimGoLiveToast('twitch', 'strm_4', 'online')).toBe(true)
  })

  test('a repeat went-live for the same broadcast is refused, from any surface', async () => {
    const r = rig()
    expect(await r.api.claimGoLiveToast('twitch', 'strm_4', 'online')).toBe(true)
    expect(await r.api.claimGoLiveToast('twitch', 'strm_4', 'online')).toBe(false) // second tab / server replay
    r.now.t += 60_000
    expect(await r.api.claimGoLiveToast('twitch', 'strm_4', 'online')).toBe(false) // a minute later still
  })

  test('two tabs asking at the same instant get one toast between them', async () => {
    const r = rig()
    const got = await Promise.all([1, 2, 3].map(() => r.api.claimGoLiveToast('twitch', 'strm_4', 'online')))
    expect(got.filter(Boolean).length).toBe(1)
  })

  test('offline ends the broadcast: the next go-live toasts again', async () => {
    const r = rig()
    expect(await r.api.claimGoLiveToast('twitch', 'strm_4', 'online')).toBe(true)
    await r.api.endGoLiveBroadcast('twitch', 'strm_4')
    expect(await r.api.claimGoLiveToast('twitch', 'strm_4', 'online')).toBe(true)
  })

  test('a missed offline cannot silence a channel forever', async () => {
    const r = rig()
    expect(await r.api.claimGoLiveToast('twitch', 'strm_4', 'online')).toBe(true)
    r.now.t += 13 * 3600 * 1000
    expect(await r.api.claimGoLiveToast('twitch', 'strm_4', 'online')).toBe(true)
  })

  test('a game switch follows the pick but is not a second go-live', async () => {
    const r = rig({ local: { hs_golive_mode: 'picked', hs_golive_picks: ['twitch/strm_4'] } })
    expect(await r.api.claimGoLiveToast('twitch', 'strm_4', 'online')).toBe(true)
    expect(await r.api.claimGoLiveToast('twitch', 'strm_4', 'update')).toBe(true)
    expect(await r.api.claimGoLiveToast('twitch', 'zq7', 'update')).toBe(false)
  })

  test('junk in storage reads as all channels', async () => {
    const r = rig({ local: { hs_golive_mode: 'banana', hs_golive_picks: 'nope' } })
    expect(await r.api.claimGoLiveToast('twitch', 'strm_4', 'online')).toBe(true)
  })
})

describe('mode + picks reach the server through the site api', () => {
  test('mode: PUT /api/push/preferences going_live_mode', async () => {
    const r = rig()
    expect((await r.api.goLiveSetMode('picked')).ok).toBe(true)
    expect(r.state.mode).toBe('picked')
    expect(r.calls).toContain('PUT /api/push/preferences')
  })

  test('mode: signed out or a server error says no', async () => {
    const out = rig({ token: null })
    expect((await out.api.goLiveSetMode('picked')).ok).toBe(false)
    const bad = rig()
    bad.state.failPut = true
    expect((await bad.api.goLiveSetMode('picked')).ok).toBe(false)
  })

  test('pick: reads the saved set first so a pick made on the site is not wiped, then replaces it', async () => {
    const r = rig({ server: { picks: [{ platform: 'kick', channel: 'zq7' }] } })
    const res = await r.api.goLivePick(['twitch/strm_4'], true)
    expect(res.ok).toBe(true)
    expect(r.calls.indexOf('GET /api/push/picks')).toBeLessThan(r.calls.indexOf('PUT /api/push/picks'))
    expect(r.state.picks).toEqual([
      { platform: 'kick', channel: 'zq7' },
      { platform: 'twitch', channel: 'strm_4' },
    ])
    expect(r.store.hs_golive_picks).toEqual(['kick/zq7', 'twitch/strm_4'])
  })

  test('unpick removes only that channel', async () => {
    const r = rig({
      server: {
        picks: [
          { platform: 'kick', channel: 'zq7' },
          { platform: 'twitch', channel: 'strm_4' },
        ],
      },
    })
    await r.api.goLivePick(['twitch/strm_4'], false)
    expect(r.state.picks).toEqual([{ platform: 'kick', channel: 'zq7' }])
  })

  test('a failed save leaves the cached picks as they were', async () => {
    const r = rig({ local: { hs_golive_picks: ['kick/zq7'] } })
    r.state.failPut = true
    const res = await r.api.goLivePick(['twitch/strm_4'], true)
    expect(res.ok).toBe(false)
    expect(r.store.hs_golive_picks).toEqual(['kick/zq7'])
  })

  test('refresh copies the server mode + picks into the cache', async () => {
    const r = rig({ server: { mode: 'picked', picks: [{ platform: 'twitch', channel: 'a' }] } })
    await r.api.refreshGoLive('tok')
    expect(r.store.hs_golive_mode).toBe('picked')
    expect(r.store.hs_golive_picks).toEqual(['twitch/a'])
  })
})

describe('the gate sits at delivery, once', () => {
  test('the background toast path claims before it fires, poll + push', () => {
    const auth = read('background/02-auth-live.js')
    expect(auth).toContain("claimGoLiveToast(t.platform, t.username, 'online')")
    expect(auth).toContain("claimGoLiveToast(platform, channel, 'online')")
    // the only callers of the toast fire functions sit behind a claim
    const fires = [...auth.matchAll(/fireLive(?:Coalesced)?Notification(?:FromStream)?\(/g)].length
    expect(fires).toBe(5) // 2 definitions + the poll (coalesced + single) + the push path
  })

  test('the page toast asks the background and shows nothing on a no', () => {
    const m = read('multichat/mentions.js')
    const body = m.slice(m.indexOf('function notifyStreamEvent('), m.indexOf('Scan existing chat messages'))
    expect(body).toContain("type: 'golive_toast'")
    expect(body.indexOf("type: 'golive_toast'")).toBeLessThan(body.indexOf('resolveNotifIcon('))
  })

  test('offline hooks end the broadcast: ws stream + follow stream + poll', () => {
    expect(read('background/05-ws.js')).toContain('endGoLiveBroadcast(')
    expect(read('background/02-auth-live.js')).toContain('endGoLiveBroadcast(')
  })
})

describe('existing rate guard (kept, proven)', () => {
  // the background guard: lastSeenLive + the 30-minute throttle stop a repeat go-live for one person
  const { pushedGoLive } = new Function(
    [
      constLine('LIVE_NOTIFY_THROTTLE_MS'),
      constLine('LIVE_PLATFORMS'),
      fn('samePersonKeys'),
      fn('pushedGoLive'),
      'return { pushedGoLive }',
    ].join('\n'),
  )()
  test('a repeat push inside the throttle does not notify, one after it does', () => {
    const NOW = 10 * 3600 * 1000
    const state = (at) => ({
      lastSeenLive: {},
      lastNotifiedAt: at === undefined ? {} : { 'twitch:strm_4': at },
      peers: {},
    })
    expect(pushedGoLive('twitch:strm_4', state(NOW - 60_000), NOW).notify).toBe(false)
    expect(pushedGoLive('twitch:strm_4', state(), NOW).notify).toBe(true)
  })
})

describe('settings + edit panel + locales', () => {
  const schema = read('lib/settings-schema.js')
  const mgmt = read('multichat/channel-mgmt.js')
  const en = JSON.parse(read('_locales/en/messages.json'))
  const KEYS = [
    'lib_sec_alerts',
    'mc_set_push',
    'mc_set_push_desc',
    'mc_set_golive',
    'mc_set_golive_desc',
    'mc_set_golive_all',
    'mc_set_golive_picked',
    'mc_cfg_golive',
    'mc_cfg_golive_on',
    'mc_cfg_golive_off',
    'mc_set_alert_failed',
    'mc_set_push_signin',
  ]

  test('two registry rows: the push switch (off by default) and the went-live mode (all by default)', async () => {
    const { SETTINGS, lintSettings } = await import('../src/lib/settings-schema.js')
    const push = SETTINGS.find((d) => d.key === 'hs_push_on')
    const mode = SETTINGS.find((d) => d.key === 'hs_golive_mode')
    expect(push).toMatchObject({ type: 'bool', default: false, scope: 'local', category: 'notifs' })
    expect(mode).toMatchObject({ type: 'enum', default: 'all', scope: 'local', category: 'notifs' })
    expect(mode.options.map((o) => o.value)).toEqual(['all', 'picked'])
    expect(lintSettings()).toEqual([])
    expect(schema).toContain('hs_golive_mode')
  })

  test('the edit panel carries a pick row; the tab menu does not', () => {
    expect(mgmt).toContain('makeGoLiveRow(')
    expect(mgmt).toContain("type: 'golive_pick'")
    const ctx = read('multichat/ctx-menu.js')
    expect(ctx).not.toContain('golive')
  })

  test('every new string is in en, lowercase, terse', () => {
    for (const k of KEYS) {
      expect(en[k]).toBeDefined()
      const m = en[k].message
      expect(m).toBe(m.toLowerCase())
      expect(m.length).toBeLessThan(90)
    }
  })
})

describe('the switch outlives a lapsed session, not a sign-out', () => {
  const ON = { hs_push_on: true, hs_push_acct: 'acct-a' }
  const live = () => ({
    endpoint: 'https://push.example/old',
    toJSON: () => ({ endpoint: 'e', keys: { p256dh: 'a', auth: 'b' } }),
    unsubscribe: async () => {},
  })

  test('a cookie that expired or was evicted keeps the switch on and the subscription', async () => {
    for (const cause of ['expired', 'evicted']) {
      const r = rig({ local: { ...ON }, sub: live() })
      await r.api.pushSignedOut(cause, 'tok')
      expect(r.store.hs_push_on).toBe(true)
      expect(r.store.hs_push_acct).toBe('acct-a')
      expect(r.state.sub).not.toBe(null)
      expect(r.calls).toEqual([])
    }
  })

  test('an explicit sign-out (the site clears the cookie, or it is removed) clears the switch and unsubscribes', async () => {
    for (const cause of ['expired_overwrite', 'explicit']) {
      const r = rig({ local: { ...ON }, sub: live() })
      r.state.sub.unsubscribe = async () => {
        r.state.sub = null
      }
      await r.api.pushSignedOut(cause, 'tok')
      expect(r.store.hs_push_on).toBe(false)
      expect(r.store.hs_push_acct).toBeUndefined()
      expect(r.state.sub).toBe(null)
      expect(r.calls).toContain('DELETE /api/push/unsubscribe')
    }
  })

  test('the same account signing back in is restored: switch still on, registered on the server again', async () => {
    const r = rig({ local: { ...ON }, sub: live(), me: 'acct-a' })
    await r.api.pushSignedOut('expired', 'tok')
    expect(await r.api.confirmPushIfOn('tok')).toBe(true)
    expect(r.store.hs_push_on).toBe(true)
    expect(r.calls).toContain('POST /api/push/subscribe')
  })

  test('another account starts off: nothing subscribed, the old subscription dropped', async () => {
    const r = rig({ local: { ...ON }, sub: live(), me: 'acct-b' })
    r.state.sub.unsubscribe = async () => {
      r.state.sub = null
    }
    await r.api.pushSignedOut('expired', 'tok')
    expect(await r.api.confirmPushIfOn('tok')).toBe(false)
    expect(r.store.hs_push_on).toBe(false)
    expect(r.store.hs_push_acct).toBeUndefined()
    expect(r.state.sub).toBe(null)
    expect(r.calls).not.toContain('POST /api/push/subscribe')
  })

  test('turning it on records whose switch it is; a migrated switch adopts the first account that confirms it', async () => {
    const r = rig({ local: { hs_push_on: false }, me: 'acct-a' })
    await r.api.setPushSwitch(true)
    expect(r.store.hs_push_acct).toBe('acct-a')
    const m = rig({ local: { hs_push_on: true }, sub: live(), me: 'acct-c' })
    await m.api.confirmPushIfOn('tok')
    expect(m.store.hs_push_acct).toBe('acct-c')
    expect(m.store.hs_push_on).toBe(true)
  })

  test('an account lookup that fails changes nothing: the switch is kept for the next try', async () => {
    const r = rig({ local: { ...ON }, sub: live() })
    r.state.meFails = true
    expect(await r.api.confirmPushIfOn('tok')).toBe(false)
    expect(r.store.hs_push_on).toBe(true)
  })

  test('the settings pill shows on but disabled, with the sign-in line, while signed out', () => {
    const ui = read('multichat/settings-ui.js')
    expect(ui).toContain('mc_set_push_signin')
    expect(ui).toContain('hsAuthToken')
    expect(JSON.parse(read('_locales/en/messages.json')).mc_set_push_signin.message).toBe('sign in to keep alerts')
  })

  test('the four kinds under it are not clickable while signed out (no new words: the line sits on the switch)', () => {
    const ui = read('multichat/settings-ui.js')
    expect(ui).toMatch(/var kindShut = def\.apply === 'pushPref' && signedOut/)
    expect(ui).toMatch(/\(lapsed \|\| kindShut \? ' disabled' : ''\)/)
    // only the switch carries the sign-in words
    expect(ui.match(/mc_set_push_signin/g)).toHaveLength(1)
  })
})
