/**
 * Tab-complete in a tab with extra channels reads every channel the tab holds: the emotes of each channel
 * (emote-law-offer.js) and the people who talked in each (input.js getRecencyMap), twitch, kick and youtube alike.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const e = (id, source = '7tv') => ({ url: `https://cdn.test/${source}/${id}.webp`, source, id, state: 'global' })
const m = (o) => new Map(Object.entries(o))
const names = (list) => list.map((x) => x.name)

describe('the emotes of every channel in the tab', () => {
  const tab = { id: 'a', twitch: 'chana', kick: 'kick-a', youtube: '', more: [{ twitch: 'chanb' }, { kick: 'kick-b' }] }
  const world = () => {
    const rig = lawOfferRig({
      channelEmoteCaches: {
        chana: m({ AlphaPog: e('a1') }),
        chanb: m({ BravoPog: e('b1') }),
        'kick-a': m({ KickAPog: e('ka') }),
        'kick-b': m({ KickBPog: e('kb') }),
      },
    })
    rig.config.channels.push(tab)
    rig.setTab('a')
    return rig
  }

  test("an extra channel's emote is offered while the line goes to the primary alone", () => {
    const rig = world()
    rig.legs = { twitch: 'chana', kick: 'kick-a' } // the default: the primary only
    expect(names(rig.findEmoteMatches('pog')).sort()).toEqual(['AlphaPog', 'BravoPog', 'KickAPog', 'KickBPog'])
  })

  test('a name two channels share is the picture of the room the line goes to', () => {
    const pictureWhenSendingTo = (room) => {
      const rig = lawOfferRig({
        channelEmoteCaches: { chana: m({ SamePog: e('from-a') }), chanb: m({ SamePog: e('from-b') }) },
      })
      rig.config.channels.push({ id: 'a', twitch: 'chana', more: [{ twitch: 'chanb' }] })
      rig.setTab('a')
      rig.legs = { twitch: room }
      return rig.findEmoteMatches('samepog').map((x) => x.url)
    }
    expect(pictureWhenSendingTo('chanb')).toEqual([e('from-b').url])
    expect(pictureWhenSendingTo('chana')).toEqual([e('from-a').url])
  })

  test('a tab with no extra channels reads its one room, as before', () => {
    const rig = lawOfferRig({
      channelEmoteCaches: { chana: m({ AlphaPog: e('a1') }), chanb: m({ BravoPog: e('b1') }) },
    })
    rig.config.channels.push({ id: 'a', twitch: 'chana', more: [] })
    rig.setTab('a')
    rig.legs = { twitch: 'chana' }
    expect(names(rig.findEmoteMatches('pog'))).toEqual(['AlphaPog'])
  })

  test('another tab open does not lend its channels', () => {
    const rig = world()
    rig.config.channels.push({ id: 'z', twitch: 'zed' })
    rig.setTab('z')
    rig.legs = { twitch: 'zed' }
    expect(rig.findEmoteMatches('pog')).toEqual([])
  })
})

describe('the people of every channel in the tab', () => {
  const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
  const INPUT = read('input.js')
  // tab-legs.js (which sources a tab's chatters) and the ranking in input.js, as one scope
  const carved = `${read('tab-legs.js')}\n${INPUT.slice(
    INPUT.indexOf('const RECENCY_MAX'),
    INPUT.indexOf('// Resolve the element a modifier should attach to'),
  )}`
  const NOW = Date.now()
  const line = (user, ago) => ({ user, time: NOW - ago })
  const buf = (...rows) => ({ getAll: () => rows })

  function world(over = {}) {
    const tab = {
      id: 'a',
      twitch: 'ta',
      kick: 'ka',
      youtube: 'https://www.youtube.com/@primary',
      more: [{ twitch: 'tb' }, { kick: 'kb' }, { youtube: '@second' }],
    }
    const g = {
      currentTab: 'a',
      config: { channels: [tab] },
      getLiveChannel: () => '',
      irc: {
        channels: new Map([
          ['ta', buf(line('talpha', 9000))],
          ['tb', buf(line('tbravo', 1000))],
        ]),
      },
      kickChat: {
        channels: new Map([
          ['ka', buf(line('kalpha', 8000))],
          ['kb', buf(line('kbravo', 2000))],
        ]),
      },
      channelYtMessages: new Map([
        ['a', [line('@ytprimary', 7000)]],
        ['a~y2', [line('@ytsecond', 500)]],
      ]),
      _isBlockedAnyPlat: () => false,
      ...over,
    }
    const names = Object.keys(g)
    const api = new Function('hsTabLegs', ...names, `${carved}\nreturn { getRecencyMap }`)(
      globalThis.hsTabLegs,
      ...names.map((k) => g[k]),
    )
    return { ...api, g }
  }

  test('a chatter of any channel of the tab ranks, newest first across all of them', () => {
    const { getRecencyMap } = world()
    expect([...getRecencyMap().keys()]).toEqual(['ytsecond', 'tbravo', 'kbravo', 'ytprimary', 'kalpha', 'talpha'])
  })

  test('a youtube extra channel is read by its own feed', () => {
    const { getRecencyMap } = world()
    expect(getRecencyMap().has('ytsecond')).toBe(true)
  })

  test('a blocked user is dropped, whichever channel they spoke in', () => {
    const { getRecencyMap } = world({ _isBlockedAnyPlat: (u) => u === 'kbravo' })
    expect(getRecencyMap().has('kbravo')).toBe(false)
  })

  test('only the open tab is read', () => {
    const { getRecencyMap } = world()
    const other = world({
      currentTab: 'z',
      config: { channels: [{ id: 'z', twitch: 'zed' }] },
      irc: { channels: new Map([['zed', buf(line('zedfan', 100))]]) },
    })
    expect([...other.getRecencyMap().keys()]).toEqual(['zedfan'])
    expect(getRecencyMap().has('zedfan')).toBe(false)
  })

  test('nobody older than ten minutes ranks', () => {
    const { getRecencyMap } = world({ irc: { channels: new Map([['ta', buf(line('stale', 11 * 60 * 1000))]]) } })
    expect(getRecencyMap().has('stale')).toBe(false)
  })
})
