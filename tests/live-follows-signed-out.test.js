import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Went-live toasts and the live badge for someone with no account: the follows kept on this device are
 * asked about at the public /api/platform/live-status, and the rest (transitions, throttle, badge, the
 * went-live gate) is the signed-in pipeline. Real code (pollFollowedLive and what it calls), sliced.
 */
const BG = readFileSync(join(import.meta.dir, '..', 'src', 'background', '02-auth-live.js'), 'utf8')
const from = BG.indexOf('const LIVE_PLATFORMS')
const CODE = BG.slice(from, BG.indexOf('// A stream frame', from))

const follow = (id, username) => ({ id, username })

function rig({
  token = null,
  follows = [],
  watch = [],
  account = [],
  status = () => ({ live: [], kickLive: [] }),
  gate = () => true,
} = {}) {
  const r = { urls: [], toasts: [], announced: [], badge: [], snapshots: [], saved: 0, headers: [], frames: [] }
  const env = {
    API_URL: 'https://heatsync.org',
    LIVE_NOTIFY_THROTTLE_MS: 30 * 60 * 1000,
    LIVE_FETCH_TIMEOUT_MS: 8000,
    getAuthCookie: async () => token,
    LF_WATCH_KEY: 'heatsync_local_watch',
    lfRead: async (_s, key) => (key === 'heatsync_local_watch' ? watch : follows),
    handleFollowStreamEvent: (m) => r.frames.push(m),
    // the poll's own switch decision is what is under test; the frame it builds is told by live-poll-hears-a-switch
    announceSwitched: (u, p, s, was) =>
      r.frames.push({ type: 'follow:stream:update', platform: p, channel: u, game: s.game, prevGame: was }),
    browser: { storage: { local: {} } },
    fetchWithTimeout: async (url, opts) => {
      r.urls.push(url)
      r.headers.push(opts?.headers || null)
      if (url.includes('/api/live/following')) return { ok: true, json: async () => ({ streams: account }) }
      const body = status(url)
      if (body === 'down') return { ok: false, status: 500, body: { cancel() {} } }
      return { ok: true, json: async () => body }
    },
    loadLiveStatusState: async () => {},
    saveLiveStatusState: async () => {
      r.saved++
    },
    recomputeBadge: () => r.badge.push(r.count()),
    updateLiveBadgeTooltip: () => {},
    broadcastToTabs: (m) => m.type === 'live_followed_updated' && r.snapshots.push(m.snapshot),
    endGoLiveBroadcast: async () => {},
    announceWentLive: (u, p) => r.announced.push(`${p}:${u}`),
    claimGoLiveToast: async (p, u) => gate(p, u),
    fireLiveCoalescedNotification: (t) => r.toasts.push(['many', t.length]),
    fireLiveNotificationFromStream: (_s, u, p) => r.toasts.push([p, u]),
  }
  const names = Object.keys(env)
  const fn = new Function(
    ...names,
    `let _liveStatusState = { lastSeenLive: {}, lastNotifiedAt: {}, peers: {}, lastGame: {} }
let _liveStatusInitialized = true, _liveFollowedCount = 0, _liveFollowedSnapshot = [], _livePollInflight = false
${CODE}
return { pollFollowedLive, count: () => _liveFollowedCount, snap: () => _liveFollowedSnapshot, state: () => _liveStatusState, setInit: (v) => (_liveStatusInitialized = v) }`,
  )
  const api = fn(...names.map((n) => env[n]))
  r.count = api.count
  return { ...r, ...api, count: api.count, r }
}

const params = (u) => new URL(u).searchParams

describe('device follows asked about at the public route', () => {
  const follows = [
    follow('123', 'Strm_4'),
    follow('kick_9', 'Foo_Bar'),
    follow('yt_UCabc', 'someone'),
    follow('456', 'bad name!'),
  ]
  test('twitch by login, kick by slug, youtube and unnamed ones left out; no login sent', async () => {
    const w = rig({ follows })
    await w.pollFollowedLive()
    expect(w.r.urls).toHaveLength(1)
    const q = params(w.r.urls[0])
    expect(w.r.urls[0].startsWith('https://heatsync.org/api/platform/live-status?')).toBe(true)
    expect(q.get('channels')).toBe('strm_4')
    expect(q.get('kick_channels')).toBe('foo-bar')
    expect(w.r.headers[0]).toBe(null)
  })
  test('twenty a platform per call', async () => {
    const many = Array.from({ length: 45 }, (_, i) => follow(String(1000 + i), `chan${i}`))
    const w = rig({ follows: many })
    await w.pollFollowedLive()
    expect(w.r.urls.map((u) => params(u).get('channels').split(',').length)).toEqual([20, 20, 5])
  })
  test('a live one lights the badge, the snapshot and one toast through the gate', async () => {
    const w = rig({ follows, status: () => ({ live: ['strm_4'], kickLive: ['foo-bar'] }) })
    w.setInit(true)
    await w.pollFollowedLive()
    expect(w.count()).toBe(2)
    expect(
      w
        .snap()
        .map((s) => s.key)
        .sort(),
    ).toEqual(['kick:foo-bar', 'twitch:strm_4'])
    expect(w.r.toasts.map((t) => t.join(':')).sort()).toEqual(['kick:foo-bar', 'twitch:strm_4'])
    expect(w.r.announced.sort()).toEqual(['kick:foo-bar', 'twitch:strm_4'])
  })
  test('the went-live pick gate still decides who toasts, the badge counts everyone', async () => {
    const w = rig({ follows, status: () => ({ live: ['strm_4'], kickLive: ['foo-bar'] }), gate: (p) => p === 'kick' })
    await w.pollFollowedLive()
    expect(w.count()).toBe(2)
    expect(w.r.toasts).toEqual([['kick', 'foo-bar']])
  })
  test('already live and still live is no new toast; a quiet poll adopts without announcing', async () => {
    const w = rig({ follows, status: () => ({ live: ['strm_4'], kickLive: [] }) })
    await w.pollFollowedLive({ quiet: true })
    expect(w.count()).toBe(1)
    expect(w.r.toasts).toEqual([])
    await w.pollFollowedLive()
    expect(w.r.toasts).toEqual([])
  })
  test('a channel that was offline and comes up toasts once', async () => {
    let live = []
    const w = rig({ follows, status: () => ({ live, kickLive: [] }) })
    await w.pollFollowedLive()
    live = ['strm_4']
    await w.pollFollowedLive()
    expect(w.r.toasts).toEqual([['twitch', 'strm_4']])
    await w.pollFollowedLive()
    expect(w.r.toasts).toHaveLength(1)
  })
  test('a failed call leaves the badge and snapshot as they were', async () => {
    let body = { live: ['strm_4'], kickLive: [] }
    const w = rig({ follows, status: () => body })
    await w.pollFollowedLive({ quiet: true })
    body = 'down'
    await w.pollFollowedLive()
    expect(w.count()).toBe(1)
  })
  test('no follow that can be asked about: nothing fetched, the badge reads zero', async () => {
    const w = rig({ follows: [follow('yt_UCabc', 'x')] })
    await w.pollFollowedLive()
    expect(w.r.urls).toEqual([])
    expect(w.count()).toBe(0)
  })
  test('signed in it is still the account route, with the bearer', async () => {
    const w = rig({ token: 'tok', follows, status: () => ({ streams: [] }) })
    await w.pollFollowedLive()
    expect(w.r.urls).toEqual(['https://heatsync.org/api/live/following'])
    expect(w.r.headers[0].Authorization).toBe('Bearer tok')
  })
})

describe('channels followed by name only (no heatsync account behind them)', () => {
  const watch = [
    { id: 'w-twitch-shroud', username: 'shroud' },
    { id: 'w-kick-some-slug', username: 'some-slug' },
    { id: 'w-youtube-x', username: 'x' },
    { id: 'w-twitch-bad name', username: 'bad name' },
  ]
  test('signed out they are asked of the public route with no login, beside the device follows', async () => {
    const w = rig({ follows: [follow('123', 'Strm_4')], watch })
    await w.pollFollowedLive()
    const q = params(w.r.urls[0])
    expect(q.get('channels')).toBe('strm_4,shroud')
    expect(q.get('kick_channels')).toBe('some-slug')
    expect(w.r.headers[0]).toBe(null)
  })
  test('they alone start the poll, and a go-live lands as a row with its game', async () => {
    let body = { live: [], kickLive: [] }
    const w = rig({ watch, status: () => body })
    await w.pollFollowedLive()
    body = { live: ['shroud'], kickLive: [], games: { shroud: 'Chess' } }
    await w.pollFollowedLive()
    expect(w.r.toasts).toEqual([['twitch', 'shroud']])
    expect(w.count()).toBe(1)
  })
  test('a switch is told once a game is known and differs; the first read and a missing game never are', async () => {
    let body = { live: ['shroud'], kickLive: [] }
    const w = rig({ watch, status: () => body })
    await w.pollFollowedLive({ quiet: true })
    body = { live: ['shroud'], kickLive: [], games: { shroud: 'Chess' } }
    await w.pollFollowedLive()
    expect(w.r.frames).toEqual([])
    body = { live: ['shroud'], kickLive: [], games: { shroud: 'Doom' } }
    await w.pollFollowedLive()
    expect(w.r.frames).toEqual([
      { type: 'follow:stream:update', platform: 'twitch', channel: 'shroud', game: 'Doom', prevGame: 'Chess' },
    ])
    body = { live: ['shroud'], kickLive: [] }
    await w.pollFollowedLive()
    expect(w.r.frames).toHaveLength(1)
    await w.pollFollowedLive()
    expect(w.r.frames).toHaveLength(1)
  })
  test('signed in they are still read, the account keeps a channel it already has, and a failed read changes nothing', async () => {
    const account = [{ username: 'shroud', platform: 'twitch', displayName: 'Shroud', viewerCount: 9 }]
    let body = { live: ['shroud'], kickLive: ['some-slug'] }
    const w = rig({ token: 'tok', account, watch, status: () => body })
    await w.pollFollowedLive({ quiet: true })
    expect(w.r.urls.filter((u) => u.includes('live-status'))).toHaveLength(1)
    expect(
      w
        .snap()
        .map((s) => s.key)
        .sort(),
    ).toEqual(['kick:some-slug', 'twitch:shroud'])
    expect(w.snap().find((s) => s.key === 'twitch:shroud').viewers).toBe(9)
    const before = w.r.saved
    body = 'down'
    await w.pollFollowedLive()
    expect(w.r.saved).toBe(before)
    expect(w.count()).toBe(2)
  })
})
