/**
 * Community mutes (opt-in): the names at least N people muted in a channel are hidden in that
 * channel only. The site (community-mute-manager.js) and the terminal (crowd.rs) have the same
 * switch; here the lists live in memory, the ask is anonymous, and off drops every list.
 *
 * The real community-mutes.js runs on a model of the bundle scope it leans on (the settings, the
 * open rooms, the background fetch, the render), with the real userSetMatches from lib/user-key.js.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { userSetMatches } from '../src/lib/user-key.js'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const SRC = read('src', 'multichat', 'community-mutes.js')

let env
let api

function rig(over = {}) {
  env = {
    now: 1_000_000,
    on: true,
    twitch: ['strm_2'],
    kick: ['zq7'],
    live: { twitch: '', kick: '' },
    me: '',
    answers: {}, // room → what the background answers ({ok, data}) or a function of it
    asked: [], // every message sent to the background
    repaints: [],
    tab: 'strm_2-tab',
    timers: [],
    intervals: [],
    ...over,
  }
  api = new Function(
    'env',
    'userSetMatches',
    `
    const Date = { now: () => env.now }
    let currentTab = env.tab
    const document = { getElementById: () => ({}) }
    const getSetting = (k) => (k === 'hs_community_mutes' ? env.on : undefined)
    const getChannelLookup = () => ({ twitch: new Map(env.twitch.map((n) => [n, {}])), kick: new Map(env.kick.map((n) => [n, {}])) })
    const getLivePlatformNames = () => env.live
    const isSelf = (m) => !!env.me && m.user.toLowerCase() === env.me
    const renderMessages = (id) => env.repaints.push(id)
    const safeSendMessage = async (msg) => {
      env.asked.push(msg)
      const room = msg.path.split('?')[0].split('/').pop()
      const a = env.answers[room]
      return typeof a === 'function' ? a(msg) : a
    }
    const cleanup = {
      setTimeout: (fn, ms) => { env.timers.push({ fn, ms }); return env.timers.length },
      clearTimeout: () => {},
      setIntervalIfVisible: (fn, ms) => { env.intervals.push({ fn, ms }); return env.intervals.length },
    }
    ${SRC}
    return {
      communityMuteNames, communityMuteHides, communityMuteRooms, communityMutesPump,
      communityMutesSettingChanged, initCommunityMutes,
      lists: () => _cmLists, askedAt: () => _cmAsked,
      setTab: (v) => { currentTab = v },
    }
  `,
  )(env, userSetMatches)
}

const list = (...rows) => ({ ok: true, data: { channel: 'x', mutes: rows, generated_at: 'z' } })
const at = (platform, username) => ({ username, platform, since_iso: '2026-12-01T00:00:00.000Z' })
const line = (user, channel, platform) => ({ user, channel, ...(platform ? { platform } : {}), text: 'hi' })

beforeEach(() => rig())
afterEach(() => {
  env = null
})

describe('a list off the wire', () => {
  test('keeps clean names with their platform, or bare when none is named; drops the rest', () => {
    const got = api.communityMuteNames({
      mutes: [
        at('kick', 'Bob'),
        at(null, 'amy'),
        at('twitch', 'no spaces'),
        at('twitch', 'x'.repeat(41)),
        { platform: 'twitch' },
        at('mastodon', 'zed'),
      ],
    })
    expect([...got].sort()).toEqual(['amy', 'kick:bob', 'zed'])
  })

  test('is not a list when it is not an array of rows', () => {
    expect(api.communityMuteNames({ error: 'x' })).toBeNull()
    expect(api.communityMuteNames(null)).toBeNull()
    expect(api.communityMuteNames({ mutes: 'no' })).toBeNull()
  })

  test('stops at the server cap', () => {
    const rows = Array.from({ length: 600 }, (_, i) => at('twitch', `user${i}`))
    expect(api.communityMuteNames({ mutes: rows }).size).toBe(500)
  })
})

describe('asking', () => {
  test('each open twitch and kick room, anonymously, with the count and the cap in the query', async () => {
    env.twitch = ['strm_2', 'Strm_pk8']
    env.kick = ['zq7']
    env.live = { twitch: 'strm_s_8', kick: 'strm_s_8' }
    await api.communityMutesPump()
    expect(env.asked.map((a) => a.path).sort()).toEqual([
      '/api/community-mutes/strm_2?threshold=25&limit=500',
      '/api/community-mutes/strm_pk8?threshold=25&limit=500',
      '/api/community-mutes/strm_s_8?threshold=25&limit=500',
      '/api/community-mutes/zq7?threshold=25&limit=500',
    ])
    for (const a of env.asked) {
      expect(a.type).toBe('api_fetch')
      expect(a.auth).toBeUndefined() // no login, no cookie: only the channel's name leaves
      expect(a.method).toBeUndefined() // a plain GET
    }
  })

  test('a room that is not a channel name is never asked (a youtube video id on a youtube page)', async () => {
    env.twitch = []
    env.kick = []
    env.live = { twitch: '@some handle', kick: 'a/b' }
    await api.communityMutesPump()
    expect(env.asked).toEqual([])
  })

  test('the count in the query is a fixed 25 (the count row is gone; no setting moves it)', async () => {
    env.twitch = ['strm_2']
    env.kick = []
    await api.communityMutesPump()
    expect(env.asked[0].path).toContain('threshold=25&')
  })

  test('off: nothing is asked', async () => {
    env.on = false
    await api.communityMutesPump()
    expect(env.asked).toEqual([])
  })

  test('a room is asked again after ten minutes, not before', async () => {
    env.kick = []
    env.answers.strm_2 = list(at('twitch', 'spammer'))
    await api.communityMutesPump()
    env.now += 9 * 60_000
    await api.communityMutesPump()
    expect(env.asked.length).toBe(1)
    env.now += 61_000
    await api.communityMutesPump()
    expect(env.asked.length).toBe(2)
  })

  test('a failed ask keeps the list the channel had, and is tried again in a minute', async () => {
    env.kick = []
    env.answers.strm_2 = list(at('twitch', 'spammer'))
    await api.communityMutesPump()
    expect(api.communityMuteHides(line('spammer', 'strm_2'))).toBe(true)
    env.now += 11 * 60_000
    env.answers.strm_2 = { ok: false, status: 429 }
    await api.communityMutesPump()
    expect(api.communityMuteHides(line('spammer', 'strm_2'))).toBe(true) // kept
    env.now += 30_000
    await api.communityMutesPump()
    expect(env.asked.length).toBe(2) // not yet
    env.now += 31_000
    env.answers.strm_2 = list(at('twitch', 'spammer'))
    await api.communityMutesPump()
    expect(env.asked.length).toBe(3)
  })

  test('the pump runs once at a time', async () => {
    env.kick = []
    const a = api.communityMutesPump()
    const b = api.communityMutesPump()
    await Promise.all([a, b])
    expect(env.asked.length).toBe(1)
  })

  test('a hidden page does not ask: the poll is the visible-only kind, and starts a few seconds after boot', () => {
    api.initCommunityMutes()
    expect(env.intervals.length).toBe(1)
    expect(env.timers[0].ms).toBeGreaterThanOrEqual(3000)
  })
})

describe('hiding', () => {
  beforeEach(async () => {
    env.answers.strm_2 = list(at('twitch', 'spammer'), at('kick', 'kickbot'), at(null, 'everywhere'))
    env.answers.zq7 = list(at('kick', 'zq7spam'))
    await api.communityMutesPump()
  })

  test("a name on a channel's list is hidden in that channel", () => {
    expect(api.communityMuteHides(line('spammer', 'strm_2'))).toBe(true)
    expect(api.communityMuteHides(line('Spammer', 'Strm_2'))).toBe(true)
  })

  test("not in another channel: the list is the channel's own", () => {
    expect(api.communityMuteHides(line('spammer', 'zq7'))).toBe(false)
    expect(api.communityMuteHides(line('zq7spam', 'strm_2', 'kick'))).toBe(false)
  })

  test('a platform-named entry hides on that platform only; a bare one on any', () => {
    expect(api.communityMuteHides(line('kickbot', 'strm_2', 'kick'))).toBe(true)
    expect(api.communityMuteHides(line('kickbot', 'strm_2', 'twitch'))).toBe(false)
    expect(api.communityMuteHides(line('spammer', 'strm_2', 'kick'))).toBe(false)
    expect(api.communityMuteHides(line('everywhere', 'strm_2', 'kick'))).toBe(true)
    expect(api.communityMuteHides(line('everywhere', 'strm_2'))).toBe(true)
  })

  test('twitch rows carry no platform and read as twitch', () => {
    expect(api.communityMuteHides(line('spammer', 'strm_2'))).toBe(true)
    expect(api.communityMuteHides(line('spammer', 'strm_2', 'twitch'))).toBe(true)
  })

  test('a youtube row is never hidden by a twitch or kick list', () => {
    expect(api.communityMuteHides(line('everywhere', 'strm_2', 'youtube'))).toBe(false)
  })

  test('your own line is never hidden', () => {
    env.me = 'spammer'
    expect(api.communityMuteHides(line('spammer', 'strm_2'))).toBe(false)
  })

  test('a row with no author or no room (a notice) is never hidden', () => {
    expect(api.communityMuteHides({ text: 'a raid', channel: 'strm_2' })).toBe(false)
    expect(api.communityMuteHides({ user: 'spammer', text: 'x' })).toBe(false)
  })

  test('the first answer with a list draws the open tab again; the same list again does not', async () => {
    expect(env.repaints).toEqual(['strm_2-tab'])
    env.now += 11 * 60_000
    await api.communityMutesPump()
    expect(env.repaints).toEqual(['strm_2-tab'])
  })

  test('a changed list draws it again', async () => {
    env.now += 11 * 60_000
    env.answers.strm_2 = list(at('twitch', 'someone-else'))
    await api.communityMutesPump()
    expect(env.repaints.length).toBe(2)
    expect(api.communityMuteHides(line('spammer', 'strm_2'))).toBe(false)
    expect(api.communityMuteHides(line('someone-else', 'strm_2'))).toBe(true)
  })

  test('a channel that is no longer open loses its list', async () => {
    env.now += 11 * 60_000
    env.kick = []
    await api.communityMutesPump()
    expect(api.communityMuteHides(line('zq7spam', 'zq7', 'kick'))).toBe(false)
    expect(api.lists().has('zq7')).toBe(false)
  })
})

describe('the switch', () => {
  test('off drops every list at once and draws the tab again so the lines come back', async () => {
    env.kick = []
    env.answers.strm_2 = list(at('twitch', 'spammer'))
    await api.communityMutesPump()
    env.repaints.length = 0
    env.on = false
    api.communityMutesSettingChanged()
    expect(api.lists().size).toBe(0)
    expect(api.askedAt().size).toBe(0)
    expect(api.communityMuteHides(line('spammer', 'strm_2'))).toBe(false)
    expect(env.repaints).toEqual(['strm_2-tab'])
  })

  test('off with nothing held draws nothing', () => {
    env.on = false
    api.communityMutesSettingChanged()
    expect(env.repaints).toEqual([])
  })

  test('on again: every room is asked again, once the flips have stopped', async () => {
    env.kick = []
    await api.communityMutesPump()
    api.communityMutesSettingChanged()
    expect(env.timers.at(-1).ms).toBeGreaterThanOrEqual(500) // debounced
    await env.timers.at(-1).fn()
    expect(env.asked.length).toBe(2)
    expect(env.asked[1].path).toContain('threshold=25&')
  })

  test('an answer that lands after the switch went off is thrown away', async () => {
    env.kick = []
    let release
    env.answers.strm_2 = () => new Promise((r) => (release = () => r(list(at('twitch', 'spammer')))))
    const pump = api.communityMutesPump()
    await new Promise((r) => setTimeout(r, 0))
    env.on = false
    api.communityMutesSettingChanged()
    release()
    await pump
    expect(api.communityMuteHides(line('spammer', 'strm_2'))).toBe(false)
    expect(api.lists().size).toBe(0)
  })

  test('the settings tab is not drawn over', async () => {
    env.kick = []
    api.setTab('settings')
    env.answers.strm_2 = list(at('twitch', 'spammer'))
    await api.communityMutesPump()
    expect(env.repaints).toEqual([])
  })
})

describe('wired into the page', () => {
  test('a block-style drop: isMsgUserDropped asks the lists too, so the render pass and a live append both leave the line out', () => {
    const src = read('src', 'multichat', 'main-messages.js')
    const fn = src.slice(
      src.indexOf('function isMsgUserDropped'),
      src.indexOf('\n}\n', src.indexOf('function isMsgUserDropped')) + 2,
    )
    expect(fn).toContain('communityMuteHides(m)')
    // the real function, on stubs: the lists are consulted for a line that no block touches
    const drop = new Function(
      'isUserBlocked',
      'isUserHiddenInTab',
      'communityMuteHides',
      `${fn}; return isMsgUserDropped`,
    )(
      () => false,
      () => false,
      (m) => m.user === 'spammer',
    )
    expect(drop({ user: 'spammer' }, 'tab')).toBe(true)
    expect(drop({ user: 'amy' }, 'tab')).toBe(false)
    expect(drop({ text: 'a raid' }, 'tab')).toBe(false)
  })

  test('the module is in the build, started once, and the switch has an applier', () => {
    expect(read('build.js')).toContain("'community-mutes.js',")
    expect(read('src', 'multichat', 'main-overlay.js')).toContain('initCommunityMutes()')
    expect(read('src', 'multichat', 'main-settings.js')).toContain(
      'communityMutes: () => communityMutesSettingChanged()',
    )
  })

  test('one local setting in the filters section, off; the count row is gone and the count stays 25', () => {
    const schema = read('src', 'lib', 'settings-schema.js')
    expect(schema).toMatch(
      /key: 'hs_community_mutes',\s+type: 'bool',\s+default: false,\s+scope: 'local',\s+category: 'filters'/,
    )
    expect(schema).not.toContain('hs_community_mute_threshold')
    expect(read('src', 'multichat', 'community-mutes.js')).not.toMatch(/getSetting\('hs_community_mute_threshold/)
  })

  test('every new word is in all 34 catalogs', () => {
    const dirs = readdirSync(join(ROOT, 'src', '_locales'))
    expect(dirs.length).toBe(34)
    for (const d of dirs) {
      const cat = JSON.parse(read('src', '_locales', d, 'messages.json'))
      for (const k of ['mc_settings_community_mutes', 'mc_settings_community_mutes_desc'])
        expect(cat[k]?.message, `${d}.${k}`).toBeTruthy()
    }
  })
})
