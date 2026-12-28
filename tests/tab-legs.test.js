/**
 * A tab's extra channels as the panel reads them (src/multichat/tab-legs.js): which legs a tab holds, which leg a row
 * came from, the number its tile wears, what the reconciler joins and parts, and the sources a tab with extras merges.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mcDroppedTwitch, mcTwitchStillShown } from '../src/multichat/rejoin.js'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'tab-legs.js'), 'utf8')
const NAMES = [
  'tabExtraLegs',
  'tabExtraOn',
  'tabMultiPlatforms',
  'tabRowLeg',
  'tabLegNumber',
  'tabLegTitle',
  'tabMoreSuffix',
  'tabLegList',
  'tabJoinedLegs',
  'tabReplyLegId',
  'tabPickSendLegs',
  'tabSendChips',
  'tabTargetWords',
  'tabKeepChoice',
  'ytLegId',
  'ytTabOf',
  'ytIsLegId',
  'reconcileLegs',
]
/** the file with the globals it reads from the bundle handed in */
function load(g = {}) {
  const names = Object.keys(g)
  return new Function('hsTabLegs', ...names, `${SRC}\nreturn { ${NAMES.join(', ')} }`)(
    globalThis.hsTabLegs,
    ...names.map((n) => g[n]),
  )
}
const L = load()

const tab = (o = {}) => ({ id: 't1', twitch: 'a', kick: '', youtube: '', ...o })

describe('the extra legs of a tab', () => {
  test('a tab with no extras answers from nothing and allocates nothing', () => {
    expect(L.tabExtraLegs(tab())).toBe(L.tabExtraLegs(tab({ more: [] })))
    expect(L.tabExtraLegs(null)).toEqual([])
    expect(L.tabMoreSuffix(tab())).toBe('')
    expect(L.tabMultiPlatforms(tab())).toEqual([])
  })
  test('numbered per platform, the primary is 1', () => {
    const t = tab({ kick: 'k', more: [{ twitch: 'B' }, { kick: 'c' }, { twitch: 'd' }] })
    expect(L.tabExtraLegs(t).map((l) => [l.key, l.n])).toEqual([
      ['twitch:b', 2],
      ['kick:c', 2],
      ['twitch:d', 3],
    ])
    expect(L.tabMoreSuffix(t)).toBe('+4') // five channels: four beyond the first
    expect(L.tabMultiPlatforms(t)).toEqual(['twitch', 'kick'])
  })
  test('a tab reads name, name+1, name+2 as the terminal app does (same cases as its tablabel tests)', () => {
    const label = (t) => `nl_kripp${L.tabMoreSuffix(t)}`
    // one channel
    expect(label(tab({ twitch: 'nl_kripp' }))).toBe('nl_kripp')
    expect(label(tab({ twitch: '', youtube: '@kripp' }))).toBe('nl_kripp')
    // twitch + youtube
    expect(label(tab({ twitch: 'nl_kripp', youtube: '@kripp' }))).toBe('nl_kripp+1')
    // twitch + kick + youtube
    expect(label(tab({ twitch: 'nl_kripp', kick: 'kripp', youtube: '@kripp' }))).toBe('nl_kripp+2')
    // two twitch + one youtube
    expect(label(tab({ twitch: 'nl_kripp', youtube: '@kripp', more: [{ twitch: 'other' }] }))).toBe('nl_kripp+2')
    expect(label(tab({ twitch: 'nl_kripp', more: [{ twitch: 'other' }, { youtube: '@kripp' }] }))).toBe('nl_kripp+2')
  })
  test('an extra that repeats a primary, or is malformed, is not a leg', () => {
    const t = tab({ more: [{ twitch: 'A' }, { twitch: 'bad name' }, { x: 'y' }, null, { twitch: 'b' }] })
    expect(L.tabExtraLegs(t).map((l) => l.key)).toEqual(['twitch:b'])
  })
  test('the reading follows the list when it is replaced', () => {
    const t = tab({ more: [{ twitch: 'b' }] })
    expect(L.tabExtraLegs(t)).toHaveLength(1)
    t.more = [{ twitch: 'b' }, { twitch: 'c' }]
    expect(L.tabExtraLegs(t)).toHaveLength(2)
    t.twitch = 'b' // the primary now holds what the first extra was: it is no longer a second leg
    expect(L.tabExtraLegs(t).map((l) => l.key)).toEqual(['twitch:c'])
  })
  test('the leg list is the primaries then the extras, and the joined ids name every one', () => {
    const t = tab({ kick: 'k', more: [{ twitch: 'b' }, { youtube: 'https://www.youtube.com/@Lofi/live' }] })
    expect(L.tabLegList(t).map((l) => [l.id, l.channel])).toEqual([
      ['twitch', 'a'],
      ['kick', 'k'],
      ['twitch:b', 'b'],
      ['youtube:@lofi', 'lofi'],
    ])
    expect(L.tabJoinedLegs(t)).toEqual({
      twitch: true,
      kick: true,
      youtube: false,
      'twitch:b': true,
      'youtube:@lofi': true,
    })
  })
})

describe('a row and its leg', () => {
  const t = tab({ kick: 'k', youtube: 'main', more: [{ twitch: 'b' }, { kick: 'c' }, { youtube: 'lofi' }] })
  const youtubeLeg = L.tabExtraLegs(t).find((l) => l.platform === 'youtube')
  test('a twitch row names its channel, a youtube row its buffer', () => {
    expect(L.tabRowLeg(t, { channel: 'b' })?.key).toBe('twitch:b')
    expect(L.tabRowLeg(t, { platform: 'kick', channel: 'c' })?.key).toBe('kick:c')
    expect(L.tabRowLeg(t, { platform: 'youtube', channel: 'youtube', _leg: youtubeLeg.key })?.key).toBe('youtube:@lofi')
    // the primary's rows, and rows that say nothing, are the primary's
    expect(L.tabRowLeg(t, { channel: 'a' })).toBeNull()
    expect(L.tabRowLeg(t, { text: 'hi' })).toBeNull()
    expect(L.tabRowLeg(t, { platform: 'kick', channel: 'b' })).toBeNull() // kick:b is not a leg of this tab
  })
  test('the tile wears a number only on a platform the tab reads twice', () => {
    expect(L.tabLegNumber(t, { channel: 'a' })).toBe('1')
    expect(L.tabLegNumber(t, { channel: 'b' })).toBe('2')
    expect(L.tabLegNumber(t, { platform: 'kick', channel: 'c' })).toBe('2')
    expect(L.tabLegNumber(t, { platform: 'youtube', channel: 'youtube', _leg: youtubeLeg.key })).toBe('2')
    const lone = tab({ kick: 'k', more: [{ twitch: 'b' }] })
    expect(L.tabLegNumber(lone, { platform: 'kick', channel: 'k' })).toBe('')
    expect(L.tabLegNumber(tab(), { channel: 'a' })).toBe('')
  })
  test('the hover names the platform and the channel', () => {
    expect(L.tabLegTitle(t, { channel: 'b' })).toBe('twitch · b')
    expect(L.tabLegTitle(t, { channel: 'a' })).toBe('twitch · a')
    expect(L.tabLegTitle(t, { platform: 'kick', channel: 'c' })).toBe('kick · c')
  })
  test('a line sent through heatsync is read by the platform it went out on', () => {
    expect(L.tabLegTitle(t, { platform: 'heatsync', _srcPlatform: 'twitch', channel: 'b' })).toBe('twitch · b')
    expect(L.tabLegTitle(t, { platform: 'heatsync', _srcPlatform: 'kick', channel: 'c' })).toBe('kick · c')
  })
  test('a reply answers the leg of its row', () => {
    expect(L.tabReplyLegId(t, { platform: 'twitch', channel: 'b' })).toBe('twitch:b')
    expect(L.tabReplyLegId(t, { platform: 'twitch', channel: 'a' })).toBe('twitch')
    expect(L.tabReplyLegId(t, { platform: 'kick', channel: 'c' })).toBe('kick:c')
    expect(L.tabReplyLegId(t, { platform: 'youtube', leg: 'youtube:@lofi' })).toBe('youtube:@lofi')
    expect(L.tabReplyLegId(t, { platform: 'yt' })).toBe('youtube')
    expect(L.tabReplyLegId(t, null)).toBe('')
  })
})

describe('where a send goes, as chips and words', () => {
  const t = tab({ kick: 'k', more: [{ twitch: 'b' }] })
  test('a chip per channel, numbered only where the platform has two', () => {
    const chips = L.tabSendChips(t, { twitch: true, kick: false, 'twitch:b': true })
    expect(chips.map((c) => [c.tile, c.channel, c.on])).toEqual([
      ['[T1]', 'a', true],
      ['[K]', 'k', false],
      ['[T2]', 'b', true],
    ])
  })
  test('a reply locks the chip it goes to, an alone reply locks them all, a skipped leg says unlinked', () => {
    const chips = L.tabSendChips(
      t,
      { twitch: false, kick: false, 'twitch:b': true },
      { forced: 'twitch:b', skip: new Set(['kick']) },
    )
    expect(chips.map((c) => [c.id, c.locked, c.unlinked])).toEqual([
      ['twitch', false, false],
      ['kick', false, true],
      ['twitch:b', true, false],
    ])
    expect(L.tabSendChips(t, {}, { alone: true }).every((c) => c.locked)).toBe(true)
  })
  test('the words: one channel by name, several counted, a shared name carries its platform', () => {
    const w = (on) => L.tabTargetWords(L.tabSendChips(t, on))
    expect(w({ twitch: true }).text).toBe('a')
    expect(w({ twitch: true, 'twitch:b': true })).toEqual({ n: 2, names: 'a, b', text: '2: a, b' })
    const same = tab({ kick: 'a', more: [{ twitch: 'b' }] })
    expect(L.tabTargetWords(L.tabSendChips(same, { twitch: true, kick: true })).names).toBe('twitch:a, kick:a')
  })
  test('the first leg of a platform that is on is its slot, the others are sent besides', () => {
    const many = tab({ kick: 'k', more: [{ twitch: 'b' }, { twitch: 'c' }, { kick: 'd' }] })
    const on = { twitch: false, kick: true, 'twitch:b': true, 'twitch:c': true, 'kick:d': true }
    const { slot, rest } = L.tabPickSendLegs(many, on)
    expect(slot.twitch).toMatchObject({ id: 'twitch:b', channel: 'b' })
    expect(slot.kick).toMatchObject({ id: 'kick', channel: 'k' })
    expect(slot.youtube).toBeNull()
    expect(rest.map((l) => l.id)).toEqual(['twitch:c', 'kick:d'])
  })
  test('a choice keeps to the channels the tab holds: a leg that left takes its place, a choice with none on is none', () => {
    expect(L.tabKeepChoice({ twitch: true, 'twitch:b': true }, { twitch: true })).toEqual({ twitch: true })
    expect(L.tabKeepChoice({ 'twitch:b': true, twitch: false }, { twitch: true })).toBeUndefined()
    expect(L.tabKeepChoice(undefined, { twitch: true })).toBeUndefined()
  })
})

describe('youtube leg ids', () => {
  test('the tab is the id before ~y', () => {
    expect(L.ytLegId('tab', 2)).toBe('tab~y2')
    expect(L.ytTabOf('tab~y2')).toBe('tab')
    expect(L.ytTabOf('tab')).toBe('tab')
    expect(L.ytTabOf('a~yb')).toBe('a~yb')
    expect(L.ytIsLegId('tab~y2')).toBe(true)
    expect(L.ytIsLegId('__live_yt_auto__')).toBe(false)
  })
})

describe('the reconciler', () => {
  function rig(channels, over = {}) {
    const calls = []
    const ytMaps = () => new Map()
    const g = {
      config: { channels },
      irc: {
        join: (c) => {
          calls.push(['irc.join', c])
          return Promise.resolve()
        },
      },
      kickChat: {
        join: (c) => {
          calls.push(['kick.join', c])
          return Promise.resolve()
        },
      },
      isEnabled: () => true,
      gateAtBoot: () => true,
      trackJoin: (id, p) => {
        calls.push(['track', id])
        return p
      },
      joinExtraChannel: (p, c) => calls.push(['extra', p, c]),
      mcLeaveUnshown: (p, c) => calls.push(['leave', p, c]),
      ytSubscribe: (id, url, key) => calls.push(['yt.sub', id, url, key]),
      youtubeLinks: ytMaps(),
      ytSubscribedUrls: ytMaps(),
      ytChanLastSeen: ytMaps(),
      ytChanRejoinAttempts: ytMaps(),
      channelYtMessages: ytMaps(),
      chrome: {
        runtime: {
          sendMessage: (m) => {
            calls.push(['bg', m.type, m.channelId])
            return Promise.resolve()
          },
        },
      },
      ...over,
    }
    return { L: load(g), calls, g }
  }
  test('joins every extra once, each platform its own way', () => {
    const { L: R, calls } = rig([tab({ kick: 'k', more: [{ twitch: 'b' }, { kick: 'c' }, { youtube: 'lofi' }] })])
    R.reconcileLegs()
    expect(calls).toEqual([
      ['irc.join', 'b'],
      ['track', 't1'],
      ['extra', 'twitch', 'b'],
      ['kick.join', 'c'],
      ['track', 't1'],
      ['yt.sub', 't1~y2', 'lofi', 't1~y2'],
    ])
    calls.length = 0
    R.reconcileLegs() // nothing new: nothing joined again
    expect(calls).toEqual([])
  })
  test('a removed extra parts, and a removed tab takes its youtube feed with it', () => {
    const channels = [tab({ more: [{ twitch: 'b' }, { youtube: 'lofi' }] })]
    const { L: R, calls, g } = rig(channels)
    R.reconcileLegs()
    calls.length = 0
    channels[0].more = [{ youtube: 'lofi' }]
    R.reconcileLegs()
    expect(calls).toEqual([['leave', 'twitch', 'b']])
    calls.length = 0
    g.config.channels = []
    R.reconcileLegs()
    expect(calls).toEqual([['bg', 'youtube_ws_unsubscribe', 't1~y2']])
    expect(g.youtubeLinks.size).toBe(0)
  })
  test('a gate that is off opens nothing and asks again later; a client not up yet is no error', () => {
    const channels = [tab({ more: [{ twitch: 'b' }] })]
    const off = rig(channels, { isEnabled: () => false })
    off.L.reconcileLegs()
    expect(off.calls).toEqual([])
    const none = rig(channels, { irc: null })
    expect(() => none.L.reconcileLegs()).not.toThrow()
    expect(none.calls).toEqual([])
  })
  test('a tab with no extras costs it nothing', () => {
    const { L: R, calls } = rig([tab(), tab({ id: 't2', twitch: 'z' })])
    R.reconcileLegs()
    expect(calls).toEqual([])
  })
})

describe('the rooms a tab names', () => {
  const channels = [{ id: 't1', twitch: 'a', more: [{ twitch: 'B' }, { kick: 'c' }] }]
  test('a room an extra names is still shown, and a dropped one comes back', () => {
    expect(mcTwitchStillShown('b', channels)).toBe(true)
    expect(mcTwitchStillShown('z', channels)).toBe(false)
    expect(mcDroppedTwitch(channels, new Set(['a']))).toEqual(['b'])
    expect(mcDroppedTwitch(channels, new Set(['a', 'b']))).toEqual([])
  })
})
