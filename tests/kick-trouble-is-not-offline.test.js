/**
 * the live-dot poll: kick having trouble is not "kick is offline". the route takes 20
 * names per platform a call and the poll sent all of them (tab 21 on a platform read
 * offline), and a failed kick answer, with the twitch half fine or not asked, cleared
 * every kick dot. fetchLiveStatusBatched asks 20 at a time and names a platform in its
 * answer only when every call for it answered; updateLiveStatus keeps a platform's
 * last dots when its half is missing.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mainSource } from './main-src.js'

const MAIN = mainSource()
const a = MAIN.indexOf('const LIVE_DOT_BATCH')
const b = MAIN.indexOf('async function updateLiveStatus')
if (a < 0 || b < a) throw new Error('live poll markers moved')

const batched = (sendMessage) =>
  new Function('browser', 'liveKey', `${MAIN.slice(a, b)}; return fetchLiveStatusBatched`)(
    { runtime: { sendMessage } },
    (p, n) => `${p}:${String(n).toLowerCase()}`,
  )

const names = (p, n) => Array.from({ length: n }, (_, i) => `${p}${i}`)

// the live-status route's answer when helix could not be asked: 200, nobody named live, the asked names under
// `unknown` (server/routes/platform/top-streams.ts getLiveStatusBatch); kick answered
const RECORDED = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', 'live-status-2026-12-28.json'), 'utf8'))

describe('fetchLiveStatusBatched', () => {
  test('45 kick + 3 twitch names go out 20 at a time, every name once', async () => {
    const calls = []
    const f = batched(async (m) => {
      calls.push(m)
      return { live: m.channels, kickLive: m.kickChannels.filter((_, i) => i % 2 === 0) }
    })
    const out = await f(names('t', 3), names('k', 45))
    expect(calls.length).toBe(3)
    for (const c of calls) {
      expect(c.type).toBe('fetch_live_status')
      expect(c.channels.length).toBeLessThanOrEqual(20)
      expect(c.kickChannels.length).toBeLessThanOrEqual(20)
    }
    expect(calls.flatMap((c) => c.kickChannels).sort()).toEqual(names('k', 45).sort())
    expect(out.live).toEqual(names('t', 3))
    expect(out.kickLive.length).toBe(Math.ceil(20 / 2) + Math.ceil(20 / 2) + Math.ceil(5 / 2))
  })
  test('one call when 20 or fewer, and none when nothing is asked', async () => {
    let n = 0
    const f = batched(async () => {
      n++
      return { live: [], kickLive: ['k1'] }
    })
    expect((await f([], ['k1'])).kickLive).toEqual(['k1'])
    expect(n).toBe(1)
    expect(await f([], [])).toEqual({})
    expect(n).toBe(1)
  })
  test('a failed kick call leaves kickLive OUT of the answer; twitch still comes back', async () => {
    const f = batched(async (m) => (m.kickChannels.length ? null : { live: ['t1'], kickLive: [] }))
    const out = await f(['t1'], ['k1'])
    expect('kickLive' in out).toBe(false)
  })
  test('a late chunk failing makes its platform unknown, not a short list', async () => {
    let i = 0
    const f = batched(async (m) => (i++ === 1 ? null : { live: [], kickLive: m.kickChannels }))
    const out = await f([], names('k', 30))
    expect('kickLive' in out).toBe(false)
  })
  test('a thrown call is a failed call', async () => {
    const f = batched(async () => {
      throw new Error('worker gone')
    })
    expect(await f(['t1'], ['k1'])).toEqual({})
  })
  test('the names the server could not ask about come back flattened, only when there are any', async () => {
    const f = batched(async (m) => ({ live: [], kickLive: m.kickChannels, unknown: m.channels }))
    const out = await f(names('t', 25), ['k1'])
    expect(out.unknownKeys.sort()).toEqual(
      names('t', 25)
        .map((n) => `twitch:${n}`)
        .sort(),
    )
    const kk = batched(async () => ({ live: [], kickLive: [], kickUnknown: ['K1'] }))
    expect((await kk([], ['k1'])).unknownKeys).toEqual(['kick:k1'])
    const ok = batched(async () => ({ live: ['t1'], kickLive: [] }))
    expect('unknownKeys' in (await ok(['t1'], ['k1']))).toBe(false)
  })
  test('an answer with the wrong shape (a string, an object) is not a list', async () => {
    const f = batched(async () => ({ live: 'x', kickLive: { a: 1 } }))
    expect(await f(['t1'], ['k1'])).toEqual({})
  })
})

describe('updateLiveStatus keeps what it does not know', () => {
  const upd = MAIN.slice(b, MAIN.indexOf('function applyLiveDotsFromCache'))
  test("it asks through the batched door, and a missing half keeps that platform's last dots", () => {
    expect(upd).toContain('fetchLiveStatusBatched(twitchNames, kickAll)')
    expect(upd).toMatch(/kickAll\.length\s*>\s*0\s*&&\s*!Array\.isArray\(data\?\.kickLive\)/)
  })
  test('run: a kick-only failure keeps the kick dots, twitch refreshes', async () => {
    // the real function text, its surroundings handed in
    const run = async (answer, before) => {
      const state = { liveChannelSet: new Set(before), applied: 0 }
      const fn = new Function(
        'ctx',
        `const { config, getCurrentChannel, hostPlatform, _swLiveSet, liveSetHas, liveKey, tabExtraLegs, tabBarElement, fetchLiveStatusBatched, applyLiveDotsFromCache, getLiveChannel, syncLiveTab, _dropTabCache, currentTab, renderMessages, keepTabRows, tellTabRows } = ctx
         let liveChannelSet = ctx.state.liveChannelSet, _liveStatusInFlight = false, _lastLiveStatusPoll = 0, liveChannel = null
         ${upd}
         return async () => { await updateLiveStatus(); return liveChannelSet }`,
      )
      return fn({
        state,
        config: { channels: [{ id: 'a', twitch: 'tw1', kick: 'kk1' }] },
        getCurrentChannel: () => '',
        hostPlatform: 'twitch',
        _swLiveSet: null,
        liveSetHas: () => false,
        liveKey: (p, n) => `${p}:${String(n).toLowerCase()}`,
        tabExtraLegs: () => [],
        tabBarElement: { querySelector: () => null },
        fetchLiveStatusBatched: async () => answer,
        applyLiveDotsFromCache: () => state.applied++,
        getLiveChannel: () => '',
        syncLiveTab() {},
        _dropTabCache() {},
        currentTab: 'a',
        renderMessages() {},
        keepTabRows() {},
        tellTabRows() {},
      })()
    }
    const kept = await run({ live: ['tw1'] }, ['twitch:old', 'kick:kk1'])
    expect([...kept].sort()).toEqual(['kick:kk1', 'twitch:tw1'])
    const answered = await run({ live: [], kickLive: [] }, ['kick:kk1'])
    expect([...answered]).toEqual([])
    const both = await run({}, ['twitch:old', 'kick:kk1'])
    expect([...both].sort()).toEqual(['kick:kk1', 'twitch:old'])
  })
  test('run: a name the server could not ask about keeps its dot, the ones it answered move', async () => {
    // the route answers 200 with nobody live and the asked names under `unknown` when helix could not be asked
    const down = RECORDED.twitch_down
    const run = async (answer, before) => {
      const state = { liveChannelSet: new Set(before), applied: 0 }
      const fn = new Function(
        'ctx',
        `const { config, getCurrentChannel, hostPlatform, _swLiveSet, liveSetHas, liveKey, tabExtraLegs, tabBarElement, fetchLiveStatusBatched, applyLiveDotsFromCache, getLiveChannel, syncLiveTab, _dropTabCache, currentTab, renderMessages, keepTabRows, tellTabRows } = ctx
         let liveChannelSet = ctx.state.liveChannelSet, _liveStatusInFlight = false, _lastLiveStatusPoll = 0, liveChannel = null
         ${upd}
         return async () => { await updateLiveStatus(); return liveChannelSet }`,
      )
      return fn({
        state,
        config: {
          channels: [
            { id: 'a', twitch: 'x_q', kick: 'ad_x' },
            { id: 'b', twitch: 'fo_one' },
          ],
        },
        getCurrentChannel: () => '',
        hostPlatform: 'twitch',
        _swLiveSet: null,
        liveSetHas: () => false,
        liveKey: (p, n) => `${p}:${String(n).toLowerCase()}`,
        tabExtraLegs: () => [],
        tabBarElement: { querySelector: () => null },
        fetchLiveStatusBatched: async () => answer,
        applyLiveDotsFromCache: () => state.applied++,
        getLiveChannel: () => '',
        syncLiveTab() {},
        _dropTabCache() {},
        currentTab: 'a',
        renderMessages() {},
        keepTabRows() {},
        tellTabRows() {},
      })()
    }
    // x_q and fo_one were live and kick's ad_x was not: twitch could not be asked, kick answered it is live
    const out = await run({ ...down, unknownKeys: ['twitch:x_q', 'twitch:fo_one'] }, ['twitch:x_q', 'twitch:fo_one'])
    expect([...out].sort()).toEqual(['kick:ad_x', 'twitch:fo_one', 'twitch:x_q'])
    // a name it did answer for still clears, next to one it could not ask about
    const mixed = await run({ live: [], kickLive: [], unknownKeys: ['twitch:x_q'] }, ['twitch:x_q', 'twitch:fo_one'])
    expect([...mixed]).toEqual(['twitch:x_q'])
  })
})

test('the live picker asks through the batched door and falls back to the last kick dots', () => {
  const picker = MAIN.slice(MAIN.indexOf('async function showLiveChannelPicker'))
  expect(picker).toContain('fetchLiveStatusBatched(twitchNames, kickNames)')
  expect(picker).toContain("let kickLive = liveNames(liveChannelSet, 'kick')")
  expect(picker).not.toMatch(/sendMessage\(\{\s*type: 'fetch_live_status'/)
})

test('the follow import asks through the batched door too (more than 20 kick follows)', () => {
  const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'channel-mgmt.js'), 'utf8')
  expect(src).toContain('await fetchLiveStatusBatched(')
  expect(src).not.toMatch(/type: 'fetch_live_status'/)
})
