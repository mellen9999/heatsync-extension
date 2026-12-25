import { describe, expect, test } from 'bun:test'
import { cwCatsOf } from '../src/lib/emote-cw.js'
import { bgSource } from './bg-src.js'

/**
 * An emote added live to a channel's 7TV set is held as words until heatsync's own flags for it land.
 *
 * 2026-12-19: the live add (EventAPI push, and the fallback poll) carried only 7tv's own sexual bit, never the
 * scanner's categories (gore, drugs, hate), so a flagged emote drew as a picture for a viewer with that category
 * off until the next full refetch. A personal set already asks /api/emote-flags first and holds on failure;
 * a live add does the same.
 *
 * Runs the real handler and poll, cut out of background.js, against a stubbed flags ask.
 */

const BG = bgSource()
const LIVE = BG.slice(BG.indexOf('function handle7TVEmoteSetUpdate('), BG.indexOf('// ========== BTTV Live Socket'))
const POLL = [
  BG.slice(BG.indexOf('async function stvStampLive('), BG.indexOf('async function settle7TVAdds(')),
  BG.slice(
    BG.indexOf('async function poll7TVEmoteSet('),
    BG.indexOf('\n}\n', BG.indexOf('Silent fail — poll will retry')) + 3,
  ),
].join('\n')

const SET = '01FHJ0QDXG0000Z4X2TRBKR5FG'
const KEY = 'nl_vorbo'
const GORE = '01AAAAAAAAAAAAAAAAAAAAAAAA'
const CLEAN = '01BBBBBBBBBBBBBBBBBBBBBBBB'
const BLOCKED = '01CCCCCCCCCCCCCCCCCCCCCCCC'

// flags: id -> { cats, nsfw, gone }; null = the ask fails
function world(answer, hold = null) {
  const sent = []
  const asked = []
  const map = { [KEY]: [{ name: 'Kappa', hash: 'k', source: 'twitch' }] }
  const env = {
    seventvEmoteSetIds: new Map([[KEY, SET]]),
    channelEmotesMap: map,
    channelEmotesFetchedAt: {},
    splitChKey: (k) => ({ platform: 'twitch', channel: k }),
    log: () => {},
    cwCatsOf,
    sevenTvSeason: () => null,
    broadcastToTabs: (m) => sent.push(m),
    fetchChannelOwnerEmotes: async () => {},
    bgPersistChannelEmotes: () => {},
    setTimeout: (fn) => fn(), // the retry wait, collapsed
    stvPersonalFlags: async (ids) => {
      asked.push(ids)
      await hold
      const a = answer()
      if (!a) return null
      return new Map(ids.map((id) => [id, a[id] || { cats: [], nsfw: false, gone: false }]))
    },
  }
  const handle = new Function(...Object.keys(env), `${LIVE}; return handle7TVEmoteSetUpdate`)(...Object.values(env))
  return { handle, sent, asked, map }
}
const push = (...ids) => ({
  id: SET,
  actor: { display_name: 'devown' },
  pushed: ids.map((id) => ({ value: { id, name: `E${id.slice(2, 4)}`, data: {} } })),
})
const drawn = (m) => m[KEY].map((e) => e.name)

describe('7TV live add carries heatsync flags', () => {
  test('a scanner-flagged add is stamped with its categories before it is listed or announced', async () => {
    const w = world(() => ({ [GORE]: { cats: ['gore'], nsfw: false, gone: false } }))
    await w.handle(push(GORE, CLEAN))
    const gore = w.map[KEY].find((e) => e.hash === GORE)
    expect(gore.cw_cats).toEqual(['gore'])
    expect(w.map[KEY].find((e) => e.hash === CLEAN).cw_cats).toBeUndefined()
    const added = w.sent.filter((m) => m.type === 'channel_emote_added')
    expect(added.find((m) => m.emote.hash === GORE).emote.cw_cats).toEqual(['gore'])
    // the list the tabs receive never holds the flagged emote unstamped
    for (const m of w.sent.filter((x) => x.type === 'channel_emotes_update'))
      expect(m.emotes.find((e) => e.hash === GORE)?.cw_cats).toEqual(['gore'])
  })

  test("7tv's own sexual bit and heatsync's mod nsfw both read as sexual", async () => {
    const w = world(() => ({ [CLEAN]: { cats: [], nsfw: true, gone: false } }))
    await w.handle(push(CLEAN))
    expect(w.map[KEY].find((e) => e.hash === CLEAN).cw_cats).toEqual(['sexual'])
  })

  test('always-blocked: shown to nobody, never listed or announced', async () => {
    const w = world(() => ({ [BLOCKED]: { cats: [], nsfw: false, gone: true } }))
    await w.handle(push(BLOCKED, CLEAN))
    expect(drawn(w.map)).toEqual(['Kappa', `E${CLEAN.slice(2, 4)}`])
    expect(w.sent.some((m) => m.emote?.hash === BLOCKED)).toBe(false)
  })

  test('flags unreadable: held as words, nothing listed or announced, asked once more', async () => {
    const w = world(() => null)
    await w.handle(push(GORE))
    expect(drawn(w.map)).toEqual(['Kappa'])
    expect(w.sent).toEqual([])
    expect(w.asked).toHaveLength(2)
  })

  test('a retry that lands stamps and lists it', async () => {
    let n = 0
    const w = world(() => (++n === 1 ? null : { [GORE]: { cats: ['gore'], nsfw: false, gone: false } }))
    await w.handle(push(GORE))
    expect(w.map[KEY].find((e) => e.hash === GORE).cw_cats).toEqual(['gore'])
  })

  test('pulled before its flags land: it never draws', async () => {
    let release
    const hold = new Promise((r) => {
      release = r
    })
    const w = world(() => ({}), hold)
    const ask = w.handle(push(GORE))
    await w.handle({ id: SET, pulled: [{ old_value: { id: GORE, name: 'EGo' } }] })
    release()
    await ask
    expect(drawn(w.map)).toEqual(['Kappa'])
    expect(w.sent.some((m) => m.type === 'channel_emote_added')).toBe(false)
  })
})

describe('7TV fallback poll carries heatsync flags', () => {
  function poller(answer) {
    const sent = []
    const remote = { emotes: [] }
    const env = {
      seventvEmoteSetIds: new Map([[`twitch/${KEY}`, SET]]),
      seventvPolledChannels: new Set([`twitch/${KEY}`]),
      channelEmotesMap: { [`twitch/${KEY}`]: [{ name: 'Kappa', hash: 'k', source: '7tv', url: 'u' }] },
      isSeventvEventApiHealthy: () => false,
      seventvUnhealthySince: 1,
      seventvSubscribedSets: new Set(),
      SEVENTV_UNHEALTHY_GRACE_MS: 0,
      splitChKey: (k) => ({ platform: k.split('/')[0], channel: k.split('/')[1] }),
      lookupTwitchUserId: async () => '1',
      fetchWithTimeout: async () => ({ ok: true, json: async () => ({}) }),
      stvCheckShape: () => false,
      resolve7TVEmoteSet: async () => ({
        id: SET,
        emotes: [{ id: 'k', name: 'Kappa', flags: 0, data: {} }, ...remote.emotes],
      }),
      subscribe7TVEmoteSet: () => {},
      broadcastToTabs: (m) => sent.push(m),
      bgPersistChannelEmotes: () => {},
      log: () => {},
      cwCatsOf,
      stvPersonalFlags: async (ids) => {
        const a = answer()
        return a ? new Map(ids.map((id) => [id, a[id] || { cats: [], nsfw: false, gone: false }])) : null
      },
      channelOwnerKickId: new Map(),
      ytChannelIdCache: new Map(),
    }
    const poll = new Function(...Object.keys(env), `${POLL}; return poll7TVEmoteSet`)(...Object.values(env))
    return { poll, sent, remote, map: env.channelEmotesMap }
  }
  const row = (id) => ({ id, name: 'Gory', flags: 0, data: {} })

  test('a polled add is stamped with its categories', async () => {
    const t = poller(() => ({ [GORE]: { cats: ['gore'], nsfw: false, gone: false } }))
    t.remote.emotes.push(row(GORE))
    await t.poll()
    expect(t.map[`twitch/${KEY}`].find((e) => e.hash === GORE).cw_cats).toEqual(['gore'])
  })

  test('flags unreadable: the add stays words until a look that can ask', async () => {
    let up = false
    const t = poller(() => (up ? {} : null))
    t.remote.emotes.push(row(GORE))
    await t.poll()
    expect(t.map[`twitch/${KEY}`].some((e) => e.hash === GORE)).toBe(false)
    expect(t.sent.some((m) => m.emote?.hash === GORE)).toBe(false)
    up = true
    await t.poll()
    expect(t.map[`twitch/${KEY}`].some((e) => e.hash === GORE)).toBe(true)
  })
})
