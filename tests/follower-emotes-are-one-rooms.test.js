// a twitch follower emote is yours in ONE room: drawn and shipped there, plain text in every other
// room, never asked for twice inside the freshness window (emote-follower.js, emote-law-send.js).
import { beforeEach, describe, expect, test } from 'bun:test'
import './emote-rungs-globals.js'
import { lawSendRig } from './helpers/law-send-rig.js'

const asked = []
globalThis.browser = {
  runtime: {
    sendMessage: async (m) => {
      asked.push(m)
      return m.type === 'follower_emotes' && m.login === 'chan-a'
        ? {
            emotes: [
              { name: 'ChanHey', url: 'https://static-cdn.jtvnw.net/emoticons/v2/9/static/dark/3.0', hash: 'h9' },
            ],
          }
        : { emotes: [] }
    },
  },
}

const viewerPersonalEmotes = new Map()
const rig = lawSendRig({ viewerPersonalEmotes, emoteCache: new Map(), channelEmoteCaches: {} })
const tick = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => rig.reset())

describe('follower emotes', () => {
  test('first use asks the worker once for that room, then the word ships there', async () => {
    expect(rig.lawChip('ChanHey', { twitch: 'chan-a' })).toBe(null)
    await tick()
    expect(rig.lawChip('ChanHey', { twitch: 'chan-a' })?.e.url).toContain('/9/')
    rig.lawChip('ChanHey', { twitch: 'chan-a' })
    expect(asked.filter((m) => m.login === 'chan-a')).toHaveLength(1)
  })

  test('another room never draws or ships it', async () => {
    rig.lawChip('ChanHey', { twitch: 'chan-a' })
    await tick()
    expect(rig.lawChip('ChanHey', { twitch: 'chan-b' })).toBe(null)
    expect(rig.lawChip('ChanHey', { kick: 'chan-a' })).toBe(null)
    await tick()
    expect(rig.lawChip('ChanHey', { twitch: 'chan-b' })).toBe(null)
  })

  test('a name you already hold twitch-natively keeps your copy', async () => {
    viewerPersonalEmotes.set('ChanHey', {
      url: 'https://static-cdn.jtvnw.net/emoticons/v2/1/static/dark/3.0',
      source: 'twitch',
      state: 'owned',
      subscription: true,
    })
    rig.lawChip('ChanHey', { twitch: 'chan-a' })
    await tick()
    expect(rig.lawChip('ChanHey', { twitch: 'chan-a' })?.e.url).toContain('/1/')
    viewerPersonalEmotes.clear()
  })
})
