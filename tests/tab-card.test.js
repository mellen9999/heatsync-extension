/**
 * The card behind a channel tab (src/multichat/tab-card.js): what each leg says, where it is read from, how long it is
 * kept, the pictures it may draw, and that nothing is asked before the dwell is up or on a key. The file has top-level
 * declarations plus setupTabCardHandlers, evaluated here with stand-ins for the bundle's globals.
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const SRC = read('src', 'multichat', 'tab-card.js')
const FOLLOWS = read('src', 'multichat', 'follows-view.js')

const calls = []
let gqlAnswer
let liveAnswer
function load(snap = []) {
  calls.length = 0
  const env = {
    apiFetch: async (path) => {
      calls.push(path)
      return typeof liveAnswer === 'function' ? liveAnswer(path) : liveAnswer
    },
    twitchGql: async (q) => {
      calls.push(`gql ${q.slice(0, 30)}`)
      if (gqlAnswer instanceof Error) throw gqlAnswer
      return gqlAnswer
    },
    hsProxyImg: (u) => (/jtvnw\.net/.test(u) ? u : `https://heatsync.org/api/img?url=${encodeURIComponent(u)}`),
    followsAbbrev: (n) => String(n),
    followsUptime: (iso, now) => `${Math.floor((now - Date.parse(iso)) / 60000)}m`,
    followsSnap: snap,
    _onceGuardsTooltips: {},
  }
  const keys = Object.keys(env)
  return new Function(
    ...keys,
    `${SRC}\nreturn { tabCardThumb, tabCardTwitchThumb, tabCardFromLive, tabCardFromTwitch, tabCardFromFollow, tabCardBuild, tabCardGather, tabCardLeg, _tabCardKept, TAB_CARD_FRESH_MS, TAB_CARD_RETRY_MS }`,
  )(...keys.map((k) => env[k]))
}

const NOW = Date.parse('2026-12-30T04:00:00Z')
const words = { watching: (n) => `${n} watching`, now: NOW }
let C
beforeEach(() => {
  gqlAnswer = { data: { user: null } }
  liveAnswer = { ok: true, data: { isLive: false } }
  C = load()
})

describe('the pictures a card may draw', () => {
  test('https on twitch, youtube or kick hosts only; the rest never; the proxy takes what is not loaded direct', () => {
    expect(C.tabCardThumb('https://static-cdn.jtvnw.net/previews-ttv/live_user_x-320x180.jpg')).toContain('jtvnw.net')
    expect(C.tabCardThumb('https://i.ytimg.com/vi/abc/hqdefault.jpg')).toStartWith('https://heatsync.org/api/img?url=')
    expect(C.tabCardThumb('https://images.kick.com/video_thumbnails/a.jpg')).toStartWith('https://heatsync.org/api/img')
    expect(C.tabCardThumb('http://i.ytimg.com/a.jpg')).toBe('')
    expect(C.tabCardThumb('https://evil.example/ytimg.com.jpg')).toBe('')
    expect(C.tabCardThumb('https://u:p@i.ytimg.com/a.jpg')).toBe('')
    expect(C.tabCardThumb('https://i.ytimg.com.evil.example/a.jpg')).toBe('')
    expect(C.tabCardThumb(`https://i.ytimg.com/${'a'.repeat(600)}`)).toBe('')
    expect(C.tabCardThumb(undefined)).toBe('')
  })
  test('twitch: its own template for a real login, with a five minute window; junk is none', () => {
    expect(C.tabCardTwitchThumb('Kripp', 600_000)).toBe(
      'https://static-cdn.jtvnw.net/previews-ttv/live_user_kripp-320x180.jpg?t=2',
    )
    expect(C.tabCardTwitchThumb('a/b')).toBe('')
    expect(C.tabCardTwitchThumb('')).toBe('')
  })
})

describe('what an answer says', () => {
  test('heatsync: live words, one line each, capped; a channel it does not know is not live', () => {
    const i = C.tabCardFromLive({
      isLive: true,
      displayName: 'Kripp',
      viewerCount: 12345,
      title: `ranked\n  ${'x'.repeat(300)}`,
      gameName: 'Chess',
      thumbnailUrl: 'https://i.ytimg.com/a.jpg',
    })
    expect(i.live && i.viewers === 12345 && i.name === 'Kripp' && i.game === 'Chess').toBe(true)
    expect(i.title.length).toBe(140)
    expect(i.title).not.toContain('\n')
    expect(i.thumb).toContain('heatsync.org/api/img')
    expect(C.tabCardFromLive({ isLive: true, exists: false }).live).toBe(false)
    expect(C.tabCardFromLive({ isLive: false, viewerCount: 9 }).viewers).toBe(0)
    expect(C.tabCardFromLive(null)).toBeNull()
    expect(C.tabCardFromLive([1])).toBeNull()
  })
  test('twitch: the page knows when the stream began; a start in the future is none', () => {
    const user = {
      displayName: 'Kripp',
      stream: { type: 'live', viewersCount: 7, createdAt: '2026-12-30T01:00:00Z', game: { name: 'Chess' } },
      broadcastSettings: { title: 'hi' },
    }
    const i = C.tabCardFromTwitch(user, 'kripp', NOW)
    expect(i.since).toBe(Date.parse('2026-12-30T01:00:00Z'))
    expect(i.thumb).toContain('live_user_kripp')
    expect(
      C.tabCardFromTwitch({ ...user, stream: { ...user.stream, createdAt: '2027-01-01T00:00:00Z' } }, 'k', NOW).since,
    ).toBe(0)
    expect(C.tabCardFromTwitch({ displayName: 'K', stream: null, broadcastSettings: { title: 'old' } }, 'k').live).toBe(
      false,
    )
    expect(C.tabCardFromTwitch(null, 'k')).toBeNull()
  })
})

describe('the card from what the legs said', () => {
  const legs = [
    { platform: 'twitch', channel: 'kripp' },
    { platform: 'kick', channel: 'kripp' },
    { platform: 'youtube', channel: 'kripp' },
  ]
  const live = (name, v, since = 0) => ({ live: true, name, viewers: v, since, title: 't', game: 'g', thumb: '' })
  const off = { live: false, name: '', viewers: 0, since: 0, title: 'last stream', game: 'Chess', thumb: '' }
  test('live legs are blocks in the tab order, the rest one offline line with what the first last said', () => {
    const said = { 'twitch/kripp': live('Kripp', 1200, NOW - 3 * 3_600_000), 'kick/kripp': off, 'youtube/kripp': null }
    const c = C.tabCardBuild(legs, (l) => said[`${l.platform}/${l.channel}`], words)
    expect(c.state).toBe('known')
    expect(c.live.length).toBe(1)
    expect(c.live[0].meta).toBe('1200 watching · 180m')
    expect(c.off).toEqual([{ platform: 'kick', name: 'kripp' }])
    expect(c.last).toBe('"last stream" · Chess')
  })
  test('nothing asked yet is loading; asked and nothing answered is unknown', () => {
    expect(C.tabCardBuild(legs, () => undefined, words).state).toBe('loading')
    expect(C.tabCardBuild(legs, () => null, words).state).toBe('unknown')
  })
})

describe('where each leg is read from', () => {
  const tw = { platform: 'twitch', channel: 'kripp' }
  const kk = { platform: 'kick', channel: 'kripp' }
  test('a followed live twitch leg is read from the snapshot: nothing is asked', async () => {
    C = load([
      {
        platform: 'twitch',
        username: 'kripp',
        name: 'Kripp',
        viewers: 5,
        game: 'Chess',
        title: 'hi',
        startedAt: '2026-12-30T01:00:00Z',
      },
    ])
    const got = await C.tabCardGather([tw], NOW)
    expect(calls).toEqual([])
    expect(got.get('twitch/kripp').title).toBe('hi')
    expect(got.get('twitch/kripp').thumb).toContain('live_user_kripp')
  })
  test('a followed kick leg keeps the snapshot words and asks only for its picture', async () => {
    C = load([
      { platform: 'kick', username: 'kripp', name: 'Kripp', viewers: 5, game: 'g', title: 'snap', startedAt: '' },
    ])
    liveAnswer = { ok: true, data: { isLive: true, title: 'other', thumbnailUrl: 'https://images.kick.com/a.jpg' } }
    const got = await C.tabCardGather([kk], NOW)
    expect(calls.length).toBe(1)
    expect(got.get('kick/kripp').title).toBe('snap')
    expect(got.get('kick/kripp').thumb).toContain('images.kick.com')
  })
  test('any other twitch leg asks its own page once; a failed page falls back to heatsync', async () => {
    gqlAnswer = new Error('nope')
    liveAnswer = { ok: true, data: { isLive: true, title: 'from heatsync' } }
    const got = await C.tabCardGather([tw], NOW)
    expect(calls.map((c) => c.split(' ')[0])).toEqual(['gql', '/api/live/info?platform=twitch&channel=kripp'])
    expect(got.get('twitch/kripp').title).toBe('from heatsync')
  })
  test('kick and youtube ask heatsync, the channel encoded', async () => {
    await C.tabCardGather([{ platform: 'youtube', channel: '@Ki pp' }], NOW)
    expect(calls).toEqual(['/api/live/info?platform=youtube&channel=ki%20pp'])
  })
})

describe('kept for a minute, a failure for ten seconds, one ask at a time', () => {
  const kk = { platform: 'kick', channel: 'kripp' }
  test('a second hover inside a minute asks nothing; after it, asks again', async () => {
    liveAnswer = { ok: true, data: { isLive: true, title: 'a' } }
    await C.tabCardLeg(kk, NOW)
    await C.tabCardLeg(kk, NOW + 59_000)
    expect(calls.length).toBe(1)
    await C.tabCardLeg(kk, NOW + 61_000)
    expect(calls.length).toBe(2)
  })
  test('a failed ask is asked again after ten seconds, not before', async () => {
    liveAnswer = { ok: false }
    await C.tabCardLeg(kk, NOW)
    await C.tabCardLeg(kk, NOW + 9_000)
    expect(calls.length).toBe(1)
    await C.tabCardLeg(kk, NOW + 11_000)
    expect(calls.length).toBe(2)
  })
  test('two hovers at once share one ask, and the kept legs are bounded', async () => {
    liveAnswer = { ok: true, data: { isLive: false } }
    await Promise.all([C.tabCardLeg(kk, NOW), C.tabCardLeg(kk, NOW)])
    expect(calls.length).toBe(1)
    for (let i = 0; i < 100; i++) await C.tabCardLeg({ platform: 'kick', channel: `c${i}` }, NOW)
    expect(C._tabCardKept.size).toBeLessThanOrEqual(64)
  })
})

describe('wired in, and off the typing path', () => {
  test('the handlers are pointer ones: no key listener, nothing asked before the dwell', () => {
    expect(SRC).not.toMatch(/'key(down|up|press)'/)
    expect(SRC).toContain('TAB_CARD_DWELL_MS = 350')
    const setup = SRC.slice(SRC.indexOf('function setupTabCardHandlers'))
    expect(setup.lastIndexOf('show(target)')).toBeGreaterThan(setup.indexOf('cleanup.setTimeout'))
  })
  test('built into the bundle, set up with the other hover cards, and its picture rule is the card hosts', () => {
    expect(read('build.js')).toContain("'tab-card.js'")
    expect(read('src', 'multichat', 'main.js')).toContain('setupTabCardHandlers()')
    expect(FOLLOWS).toContain('title:')
  })
})
