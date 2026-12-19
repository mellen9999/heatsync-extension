import { describe, expect, test } from 'bun:test'
import { cwCatsOf } from '../src/lib/emote-cw.js'
import { bgSource } from './bg-src.js'

/**
 * The fallback poll (the live socket is down) says so when an emote is added, even the first one.
 *
 * 2026-12-07: the poll armed a channel's notices only after it had seen a CHANGE, so a first look that
 * found nothing left the next look, the one that found the new emote, silent: the emote drew in
 * chat and no notice said who added it.
 *
 * Runs the real poll, cut out of background.js, against a stubbed 7TV.
 */

const BG = bgSource()
const SRC = [
  BG.slice(BG.indexOf('async function stvStampLive('), BG.indexOf('async function settle7TVAdds(')),
  BG.slice(
    BG.indexOf('async function poll7TVEmoteSet('),
    BG.indexOf('\n}\n', BG.indexOf('Silent fail — poll will retry')) + 3,
  ),
].join('\n')

const SET = '01K5TYZV0WRV2EBMKRN837ZJZ1'
const A = '01AAAAAAAAAAAAAAAAAAAAAAAA'
const PO = '01GRFD753000091TEC1A28HC2X'
const KEY = 'twitch/mellen9999'

function load() {
  const sent = []
  const remote = { emotes: [{ id: A, name: 'ratJAM', flags: 0, data: {} }] }
  const env = {
    seventvEmoteSetIds: new Map([[KEY, SET]]),
    seventvPolledChannels: new Set(),
    channelEmotesMap: {
      [KEY]: [{ name: 'ratJAM', hash: A, source: '7tv', url: 'u' }],
    },
    isSeventvEventApiHealthy: () => false,
    seventvUnhealthySince: 1,
    seventvSubscribedSets: new Set(),
    SEVENTV_UNHEALTHY_GRACE_MS: 0,
    splitChKey: (k) => ({ platform: k.split('/')[0], channel: k.split('/')[1] }),
    lookupTwitchUserId: async () => '73266147',
    fetchWithTimeout: async () => ({ ok: true, json: async () => ({}) }),
    stvCheckShape: () => false,
    resolve7TVEmoteSet: async () => ({ id: SET, emotes: remote.emotes }),
    subscribe7TVEmoteSet: () => {},
    broadcastToTabs: (m) => sent.push(m),
    bgPersistChannelEmotes: () => {},
    log: () => {},
    cwCatsOf,
    stvPersonalFlags: async (ids) => new Map(ids.map((id) => [id, { cats: [], nsfw: false, gone: false }])),
    channelOwnerKickId: new Map(),
    ytChannelIdCache: new Map(),
  }
  const poll = new Function(...Object.keys(env), `${SRC}; return poll7TVEmoteSet`)(...Object.values(env))
  return { poll, sent, remote }
}

describe('7TV fallback poll', () => {
  test('a look that finds nothing still arms notices: the next add is announced', async () => {
    const t = load()
    await t.poll()
    expect(t.sent).toEqual([])
    t.remote.emotes.push({ id: PO, name: 'Po', flags: 0, data: {} })
    await t.poll()
    const added = t.sent.filter((m) => m.type === 'channel_emote_added')
    expect(added.map((m) => m.emote.name)).toEqual(['Po'])
    expect(t.sent.some((m) => m.type === 'channel_emotes_update' && m.emotes.some((e) => e.name === 'Po'))).toBe(true)
  })

  test('catch-up against a saved copy stays quiet but still draws', async () => {
    const t = load()
    t.remote.emotes.push({ id: PO, name: 'Po', flags: 0, data: {} })
    await t.poll()
    expect(t.sent.filter((m) => m.type === 'channel_emote_added')).toEqual([])
    expect(t.sent.some((m) => m.type === 'channel_emotes_update' && m.emotes.some((e) => e.name === 'Po'))).toBe(true)
  })
})
