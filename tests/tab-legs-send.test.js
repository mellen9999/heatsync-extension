/**
 * Where a line, a reply and a mod action go in a tab that holds extra channels: the send rule over leg ids, the
 * platform slot and the channels beside it, a retry, a reply (to the channel of the line it answers, alone), a typed
 * mod command, and a mod action on a row of an extra channel. The real files are run, not copies of them.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const MOD = read('mod-toolbar.js')
const modResolve = MOD.slice(MOD.indexOf('function _resolveModTargets'), MOD.indexOf('// THE unified dispatch'))

/** send-targets.js + tab-legs.js + leg-unlinked.js as one scope, the way the bundle is, over the globals handed in */
function load(globals = {}) {
  const names = Object.keys(globals)
  const body = `${read('send-targets.js')}\n${read('tab-legs.js')}\n${read('leg-unlinked.js')}\n${modResolve}
    return { resolveSendTargets, nextSendTargets, nextSendLeg, replyLegOf, replyAsideLeg, replyAloneLeg, sendLegsOf,
      tabPickSendLegs, tabRetryLegs, tabRetryExact, tabViewerSum, tabSendRooms, tabSlashLeg, tabRowOnLeg, tabJoinedLegs, tabLegList, tabKeepChoice,
      tabRowYtFeed, tabYtLegVideoId, _resolveModTargets }`
  return new Function('hsTabLegs', ...names, body)(globalThis.hsTabLegs, ...names.map((n) => globals[n]))
}

const two = () => ({ id: 'a', twitch: 'a', kick: 'k', youtube: '', more: [{ twitch: 'b' }, { kick: 'k2' }] })
const rig = (channels, over = {}) => {
  const g = { config: { channels }, currentTab: channels[0].id, isChannelLive: () => false, ...over }
  const api = load({
    ...g,
    log: () => {},
    lookupFor: null,
    getChannelLookup: () => ({
      byId: new Map(channels.map((c) => [c.id, c])),
      twitch: new Map(
        channels.flatMap((c) => [[c.twitch, c], ...(c.more || []).flatMap((m) => (m.twitch ? [[m.twitch, c]] : []))]),
      ),
      kick: new Map(
        channels.flatMap((c) => [[c.kick, c], ...(c.more || []).flatMap((m) => (m.kick ? [[m.kick, c]] : []))]),
      ),
    }),
  })
  return api
}

describe('where a line goes with extra channels', () => {
  test('nothing chosen: one channel, the first platform primary', () => {
    const { resolveSendTargets, tabJoinedLegs } = rig([two()])
    const on = resolveSendTargets(undefined, tabJoinedLegs(two()), {})
    expect(Object.entries(on).filter(([, v]) => v)).toEqual([['twitch', true]])
    expect(on['twitch:b']).toBe(false)
    expect(on['kick:k2']).toBe(false)
  })

  test('the strip choice is read by leg id', () => {
    const t = two()
    const { resolveSendTargets, tabJoinedLegs, tabPickSendLegs } = rig([t])
    const on = resolveSendTargets({ twitch: true, 'twitch:b': true, kick: false }, tabJoinedLegs(t), {})
    const { slot, rest } = tabPickSendLegs(t, on)
    expect(slot.twitch).toMatchObject({ id: 'twitch', channel: 'a', value: 'a', n: 1 })
    expect(rest.map((l) => l.id)).toEqual(['twitch:b'])
    expect(slot.kick).toBeNull()
  })

  test('an extra on and its primary off sends to the extra alone, in the platform slot', () => {
    const t = two()
    const { resolveSendTargets, tabJoinedLegs, tabPickSendLegs, tabSendRooms } = rig([t])
    const on = resolveSendTargets({ twitch: false, 'twitch:b': true }, tabJoinedLegs(t), {})
    const pick = tabPickSendLegs(t, on)
    expect(pick.slot.twitch).toMatchObject({ id: 'twitch:b', channel: 'b', value: 'b', n: 2 })
    expect(pick.rest).toEqual([])
    expect(tabSendRooms(pick)).toEqual({ twitch: 'b', kick: '', youtube: '' })
  })

  test('every channel a line goes to is a room of its own for the emote law', () => {
    const t = two()
    const { tabPickSendLegs, tabSendRooms, resolveSendTargets, tabJoinedLegs } = rig([t], { lawYtKey: (v) => v })
    const on = resolveSendTargets({ twitch: true, 'twitch:b': true, kick: true, 'kick:k2': true }, tabJoinedLegs(t), {})
    expect(tabSendRooms(tabPickSendLegs(t, on))).toEqual({ twitch: ['a', 'b'], kick: ['k', 'k2'], youtube: '' })
  })

  test('a reply to a row of an extra channel goes there alone', () => {
    const t = two()
    const { resolveSendTargets, tabJoinedLegs, replyLegOf } = rig([t])
    const rs = { msgId: '1', user: 'bob', platform: 'twitch', channel: 'b' }
    expect(replyLegOf(rs)).toBe('twitch:b')
    const on = resolveSendTargets({ twitch: true, kick: true }, tabJoinedLegs(t), { replyTo: replyLegOf(rs) })
    expect(Object.entries(on).filter(([, v]) => v)).toEqual([['twitch:b', true]])
  })

  test('a reply to a row of the primary, in a platform with two channels, goes to the primary alone', () => {
    const t = two()
    const { resolveSendTargets, tabJoinedLegs, replyLegOf } = rig([t])
    const rs = { msgId: '1', user: 'bob', platform: 'twitch', channel: 'a' }
    expect(replyLegOf(rs)).toBe('twitch')
    const on = resolveSendTargets({ twitch: false, 'twitch:b': true, kick: true }, tabJoinedLegs(t), {
      replyTo: 'twitch',
    })
    expect(Object.entries(on).filter(([, v]) => v)).toEqual([['twitch', true]])
  })

  test('a reply on a platform with one channel adds that channel and leaves the choice', () => {
    const t = { id: 'a', twitch: 'a', kick: 'k', more: [{ twitch: 'b' }] }
    const { resolveSendTargets, tabJoinedLegs, replyLegOf } = rig([t])
    const rs = { msgId: '1', user: 'bob', platform: 'kick', channel: 'k' }
    const on = resolveSendTargets({ twitch: true }, tabJoinedLegs(t), { replyTo: replyLegOf(rs) })
    expect(on.twitch).toBe(true)
    expect(on.kick).toBe(true)
    expect(on['twitch:b']).toBe(false)
  })

  test('a reply in a tab with no extras names the platform, as before', () => {
    const { replyLegOf } = rig([{ id: 'a', twitch: 'a', kick: 'k' }])
    expect(replyLegOf({ platform: 'kick', channel: 'k' })).toBe('kick')
    expect(replyLegOf({ platform: 'yt' })).toBe('youtube')
    expect(replyLegOf({ msgId: '1' })).toBe('')
    expect(replyLegOf(null)).toBe('')
  })

  test('a reply to a leg you are signed out of steps aside by leg id', () => {
    const { replyAsideLeg } = rig([two()])
    expect(replyAsideLeg({ twitch: true, 'twitch:b': false }, { twitch: true, 'twitch:b': true }, 'twitch:b')).toBe(
      'twitch:b',
    )
    expect(replyAsideLeg({ twitch: true, 'twitch:b': true }, { twitch: true, 'twitch:b': true }, 'twitch:b')).toBe('')
    expect(replyAsideLeg({ twitch: true }, { twitch: true }, 'tiktok:x')).toBe('')
  })

  test('sendLegsOf answers by leg id for a tab with extras and by platform for one without', () => {
    const t = two()
    const { sendLegsOf } = rig([t])
    expect(sendLegsOf({ ...t, sendTargets: { 'twitch:b': true } }, '')['twitch:b']).toBe(true)
    const plain = { id: 'p', twitch: 'a', kick: 'k' }
    expect(Object.keys(sendLegsOf(plain, '')).sort()).toEqual(['kick', 'twitch', 'youtube'])
  })

  test('alt+t steps through the channels of the tab, extras included', () => {
    const t = two()
    const { nextSendLeg, tabJoinedLegs } = rig([t])
    const joined = tabJoinedLegs(t)
    expect(nextSendLeg(undefined, joined, {})).toBe('kick')
    expect(nextSendLeg({ kick: true }, joined, {})).toBe('twitch:b')
    expect(nextSendLeg({ 'kick:k2': true }, joined, {})).toBe('twitch')
  })

  test('a chip flip keeps every other channel as it stands', () => {
    const t = two()
    const { nextSendTargets, tabJoinedLegs } = rig([t])
    const next = nextSendTargets(undefined, tabJoinedLegs(t), 'twitch:b', true, {})
    expect(next).toEqual({ twitch: true, kick: false, 'twitch:b': true, 'kick:k2': false })
    expect(nextSendTargets({ twitch: true }, tabJoinedLegs(t), 'twitch', false, {})).toBeNull() // the last one stays on
  })
})

describe('a retry', () => {
  test('goes where the tab sends now, on the platforms that never confirmed', () => {
    const t = two()
    const { tabRetryLegs } = rig([t])
    const now = { twitch: false, kick: false, youtube: false, 'twitch:b': true, 'kick:k2': true }
    expect(tabRetryLegs(t, new Set(['twitch']), now)).toMatchObject({
      twitch: false,
      'twitch:b': true,
      'kick:k2': false,
      kick: false,
    })
  })
  test('a platform the tab sends nowhere on now goes to its primary', () => {
    const t = two()
    const { tabRetryLegs } = rig([t])
    const out = tabRetryLegs(t, new Set(['kick']), { twitch: true, kick: false, 'twitch:b': false, 'kick:k2': false })
    expect(out.kick).toBe(true)
    expect(out.twitch).toBe(false)
  })
  test("'yt' is youtube", () => {
    const t = { id: 'a', twitch: 'a', youtube: 'https://www.youtube.com/@x', more: [{ twitch: 'b' }] }
    const { tabRetryLegs } = rig([t])
    expect(tabRetryLegs(t, new Set(['yt']), { twitch: true, youtube: false }).youtube).toBe(true)
  })
})

describe('a typed mod command', () => {
  const mc = (entry) => ({ channel: entry.id, entry, twitch: entry.twitch, kick: entry.kick, platform: undefined })
  test('a tab with no extras is as it was', () => {
    const t = { id: 'a', twitch: 'a', kick: 'k' }
    const { tabSlashLeg } = rig([t])
    const m = mc(t)
    expect(tabSlashLeg(m)).toBe(m)
  })
  test('acts in the one channel the tab sends to, on its platform alone', () => {
    const t = { ...two(), sendTargets: { 'twitch:b': true, twitch: false } }
    const { tabSlashLeg } = rig([t])
    expect(tabSlashLeg(mc(t))).toMatchObject({ channel: 'b', twitch: 'b', kick: null })
    const k = { ...two(), sendTargets: { 'kick:k2': true } }
    expect(rig([k]).tabSlashLeg(mc(k))).toMatchObject({ channel: 'k2', twitch: null, kick: 'k2', platform: 'kick' })
  })
  test('a tab that sends to several channels is refused', () => {
    const t = { ...two(), sendTargets: { twitch: true, 'twitch:b': true } }
    expect(rig([t]).tabSlashLeg(mc(t))).toBeNull()
  })
})

describe('a mod action on a row', () => {
  test('a row of an extra twitch channel is moderated in that channel, not the primary', () => {
    const t = two()
    const { _resolveModTargets } = rig([t])
    expect(_resolveModTargets('b', 'twitch')).toEqual({ twitchName: 'b', kickSlug: null })
    expect(_resolveModTargets('a', 'twitch')).toEqual({ twitchName: 'a', kickSlug: 'k' })
  })
  test('a row of an extra kick channel acts on that kick channel', () => {
    const { _resolveModTargets } = rig([two()])
    expect(_resolveModTargets('k2', 'kick')).toEqual({ twitchName: null, kickSlug: 'k2' })
    expect(_resolveModTargets('k', 'kick')).toEqual({ twitchName: 'a', kickSlug: 'k' })
  })
  test('the same name on twitch and kick is told apart by the row platform', () => {
    const t = { id: 'a', twitch: 'a', more: [{ twitch: 'same' }, { kick: 'other' }] }
    const { tabRowOnLeg } = rig([t])
    expect(tabRowOnLeg(t, 'twitch', 'SAME')).toBe(true)
    expect(tabRowOnLeg(t, 'kick', 'same')).toBe(false)
    expect(tabRowOnLeg(t, 'kick', 'other')).toBe(true)
    expect(tabRowOnLeg(t, 'twitch', 'a')).toBe(false)
    expect(tabRowOnLeg(null, 'twitch', 'a')).toBe(false)
  })
  test('a youtube row of an extra channel names its own stream', () => {
    const t = { id: 'a', twitch: 'a', youtube: '@main', more: [{ youtube: '@side' }] }
    const youtubeLinks = new Map([['a~y2', { videoId: 'abcdefghijk' }]])
    const { tabRowYtFeed, tabYtLegVideoId } = rig([t], { youtubeLinks, extractYoutubeVideoId: () => '' })
    expect(tabRowYtFeed({ dataset: { msgLeg: 'youtube:@side' } })).toBe('a~y2')
    expect(tabRowYtFeed({ dataset: {} })).toBe('')
    expect(tabRowYtFeed({ dataset: { msgLeg: 'twitch:b' } })).toBe('')
    expect(tabYtLegVideoId(t, { n: 2, value: '@side' })).toBe('abcdefghijk')
    expect(tabYtLegVideoId(t, { n: 3, value: '@none' })).toBe('')
  })
})

describe('a send choice kept to the channels a tab still holds', () => {
  test('a channel that left takes its place with it, and nothing on is no choice', () => {
    const { tabKeepChoice } = rig([two()])
    expect(tabKeepChoice({ twitch: true, 'twitch:gone': true, kick: false }, { twitch: true, kick: true })).toEqual({
      twitch: true,
      kick: false,
    })
    expect(tabKeepChoice({ 'twitch:gone': true }, { twitch: true })).toBeUndefined()
    expect(tabKeepChoice(undefined, { twitch: true })).toBeUndefined()
  })
})

describe('a twitch row names no platform', () => {
  test('its channel alone says which leg a reply answers', () => {
    const t = two()
    const { replyLegOf } = rig([t])
    expect(replyLegOf({ msgId: '1', user: 'bob', platform: '', channel: 'b' })).toBe('twitch:b')
    expect(replyLegOf({ msgId: '1', user: 'bob', platform: '', channel: 'a' })).toBe('twitch')
    // a retried reply carries no row: nothing is answered
    expect(replyLegOf({ msgId: '1', user: 'bob' })).toBe('')
  })
})

describe("a tab's viewers", () => {
  const ask = (answers) => async (path) => {
    const q = new URL(`https://x${path}`).searchParams
    const hit = answers[`${q.get('platform')}:${q.get('channel')}`]
    if (hit === 'throw') throw new Error('down')
    return hit ?? null
  }
  const tab = {
    id: 'a',
    twitch: 'Main',
    kick: 'mk',
    youtube: 'https://www.youtube.com/@Primary',
    more: [{ twitch: 'b' }, { youtube: '@Second' }],
  }

  test('every live channel adds up, the primary and the extras, youtube included', async () => {
    const { tabViewerSum } = rig([tab])
    const got = await tabViewerSum(
      tab,
      ask({
        'twitch:main': { isLive: true, viewerCount: 100 },
        'kick:mk': { isLive: true, viewerCount: 20 },
        'youtube:primary': { isLive: true, viewerCount: 3 },
        'twitch:b': { isLive: true, viewerCount: 40 },
        'youtube:second': { isLive: true, viewerCount: 7 },
      }),
    )
    expect(got).toEqual({ viewers: 170, live: 5 })
  })

  test('a channel that is offline, unknown or down adds nothing', async () => {
    const { tabViewerSum } = rig([tab])
    const got = await tabViewerSum(
      tab,
      ask({
        'twitch:main': { isLive: true, viewerCount: 100 },
        'kick:mk': { isLive: false, viewerCount: 55 },
        'twitch:b': 'throw',
      }),
    )
    expect(got).toEqual({ viewers: 100, live: 1 })
  })

  test('each leg is asked by its own channel, youtube by its handle without the @', async () => {
    const { tabViewerSum } = rig([tab])
    const paths = []
    await tabViewerSum(tab, async (p) => {
      paths.push(p)
      return null
    })
    expect(paths.sort()).toEqual(
      [
        '/api/live/info?platform=twitch&channel=main',
        '/api/live/info?platform=kick&channel=mk',
        '/api/live/info?platform=youtube&channel=primary',
        '/api/live/info?platform=twitch&channel=b',
        '/api/live/info?platform=youtube&channel=second',
      ].sort(),
    )
  })

  test('the status pane hands the sum to the panel for a tab with extras, and only then', () => {
    const OV = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-overlay.js'), 'utf8')
    expect(OV).toContain('tab?.more?.length ? await tabViewerSum(tab, _infoFetch) : null')
    expect(OV).toContain('buildKickStatusPanel(ch, total)')
    expect(OV).toContain('buildChatStatusPanel(ch, total)')
  })
})

describe('a retry that names its channels', () => {
  test('those channels on, every other off', () => {
    const t = two()
    const { tabRetryExact } = rig([t])
    expect(tabRetryExact(t, new Set(['twitch:b']))).toMatchObject({
      twitch: false,
      'twitch:b': true,
      kick: false,
      'kick:k2': false,
    })
  })
  test('a channel that left the tab is dropped, and none left is null: it goes nowhere', () => {
    const t = two()
    const { tabRetryExact } = rig([t])
    expect(tabRetryExact(t, new Set(['twitch:gone', 'kick']))).toMatchObject({ kick: true, twitch: false })
    expect(tabRetryExact(t, new Set(['twitch:gone']))).toBeNull()
  })
})
