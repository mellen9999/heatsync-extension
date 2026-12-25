// The BTTV / FFZ channel poll refetched the whole set every 60-120s per channel. It now sends back the ETag the last answer
// carried; a 304 reuses the list that answer parsed to. A provider with no ETag is fetched in full every time, as before.
// The real fetchers run here against stubbed responses.
import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const SRC = bgSource()
const slice = (from, to) => {
  const a = SRC.indexOf(from)
  const b = SRC.indexOf(to, a)
  if (a === -1 || b === -1) throw new Error(`markers missing: ${from}`)
  return SRC.slice(a, b)
}
const HELD = slice('// The last parsed list of each BTTV', '// Fetch FFZ channel emotes')
const FFZ = slice('// Fetch FFZ channel emotes', '// Cache Twitch user IDs')
const BTTV = slice('// Fetch BTTV channel emotes', '// Negative cache for FFZ room 404s')

function rig(plan) {
  const calls = []
  const make = new Function(
    'calls',
    'plan',
    `const log = () => {}, sanitizeEmoteList = (l) => l, ytChannelIdCache = new Map()
     const subscribeBTTVChannel = () => {}, chKey = (p, c) => p + '/' + c
     const bttvOversize = () => undefined, lookupTwitchUserId = async () => '123'
     const fetchWithTimeout = async (url, opts = {}) => { calls.push({ url, inm: opts.headers?.['If-None-Match'] || null }); return plan(calls.length) }
     const ffzRoom404At = new Map(), FFZ_ROOM_404_TTL = 1800000, FFZ_ROOM_404_MAX = 500
     ${HELD}
     ${BTTV}
     ${FFZ}
     return { fetchFFZChannelEmotes, fetchBTTVChannelEmotes, emoteListHeld }`,
  )
  return { calls, ...make(calls, plan) }
}

const hdr = (etag) => ({ get: (k) => (k === 'etag' ? etag : null) })
const ffzBody = (names) => ({
  sets: {
    1: {
      emoticons: names.map((n, i) => ({ id: i + 1, name: n, urls: { 1: `//cdn.frankerfacez.com/emote/${i + 1}/1` } })),
    },
  },
})
const ok = (json, etag) => ({
  ok: true,
  status: 200,
  headers: hdr(etag),
  body: { cancel() {} },
  json: async () => json,
})
const notModified = () => ({ ok: false, status: 304, headers: hdr(null), body: null })

describe('ffz room poll', () => {
  test('sends the ETag back and reuses the held list on a 304', async () => {
    const r = rig((n) => (n === 1 ? ok(ffzBody(['A', 'B']), '"v1"') : notModified()))
    const first = await r.fetchFFZChannelEmotes('somechan')
    const again = await r.fetchFFZChannelEmotes('somechan')
    expect(r.calls.map((c) => c.inm)).toEqual([null, '"v1"'])
    expect(again.map((e) => e.name)).toEqual(['A', 'B'])
    expect(again).toEqual(first)
  })
  test('a changed set (200 with a new ETag) replaces the held list', async () => {
    const r = rig((n) =>
      n === 1 ? ok(ffzBody(['A']), '"v1"') : n === 2 ? ok(ffzBody(['A', 'C']), '"v2"') : notModified(),
    )
    await r.fetchFFZChannelEmotes('somechan')
    expect((await r.fetchFFZChannelEmotes('somechan')).map((e) => e.name)).toEqual(['A', 'C'])
    expect((await r.fetchFFZChannelEmotes('somechan')).map((e) => e.name)).toEqual(['A', 'C'])
    expect(r.calls.map((c) => c.inm)).toEqual([null, '"v1"', '"v2"'])
  })
  test('no ETag from the provider: never conditional, full fetch every time', async () => {
    const r = rig(() => ok(ffzBody(['A']), null))
    await r.fetchFFZChannelEmotes('somechan')
    await r.fetchFFZChannelEmotes('somechan')
    expect(r.calls.map((c) => c.inm)).toEqual([null, null])
    expect(r.emoteListHeld.size).toBe(0)
  })
  test('nothing is held after a restart: the first fetch carries no validator', async () => {
    const r = rig(() => ok(ffzBody(['A']), '"v1"'))
    expect(r.emoteListHeld.size).toBe(0)
    await r.fetchFFZChannelEmotes('somechan')
    expect(r.calls[0].inm).toBe(null)
  })
  test('a 5xx keeps nothing stale: the held entry goes, the next fetch is plain', async () => {
    const r = rig((n) =>
      n === 1
        ? ok(ffzBody(['A']), '"v1"')
        : n === 2
          ? { ok: false, status: 503, body: { cancel() {} } }
          : ok(ffzBody(['A']), '"v1"'),
    )
    await r.fetchFFZChannelEmotes('somechan')
    expect(await r.fetchFFZChannelEmotes('somechan')).toBe(null)
    await r.fetchFFZChannelEmotes('somechan')
    expect(r.calls.map((c) => c.inm)).toEqual([null, '"v1"', null])
  })
  test('the held set is capped', async () => {
    const r = rig(() => ok(ffzBody(['A']), '"v"'))
    for (let i = 0; i < 200; i++) await r.fetchFFZChannelEmotes(`chan${i}`)
    expect(r.emoteListHeld.size).toBe(128)
  })
})

describe('bttv channel poll', () => {
  const bttvBody = (codes) => ({ channelEmotes: codes.map((c, i) => ({ id: `id${i}`, code: c })), sharedEmotes: [] })
  test('twitch: 304 reuses the held list, a new ETag replaces it', async () => {
    const r = rig((n) =>
      n === 1 ? ok(bttvBody(['X']), 'W/"a"') : n === 2 ? notModified() : ok(bttvBody(['X', 'Y']), 'W/"b"'),
    )
    const one = await r.fetchBTTVChannelEmotes('somechan', null, 'twitch')
    const two = await r.fetchBTTVChannelEmotes('somechan', null, 'twitch')
    const three = await r.fetchBTTVChannelEmotes('somechan', null, 'twitch')
    expect(two).toEqual(one)
    expect(three.map((e) => e.name)).toEqual(['X', 'Y'])
    expect(r.calls.map((c) => c.inm)).toEqual([null, 'W/"a"', 'W/"a"'])
  })
  test('youtube: the same, keyed by its own url', async () => {
    const uc = 'UC1234567890123456789012'
    const r = rig((n) => (n === 1 ? ok(bttvBody(['X']), '"y"') : notModified()))
    await r.fetchBTTVChannelEmotes('chan', uc, 'youtube')
    const two = await r.fetchBTTVChannelEmotes('chan', uc, 'youtube')
    expect(two.map((e) => e.name)).toEqual(['X'])
    expect(r.calls[1].url).toContain(`/youtube/${uc}`)
    expect(r.calls[1].inm).toBe('"y"')
  })
  test('a 404 drops the held list (the channel has no set now)', async () => {
    const r = rig((n) =>
      n === 1
        ? ok(bttvBody(['X']), '"a"')
        : n === 2
          ? { ok: false, status: 404, body: { cancel() {} } }
          : ok(bttvBody(['X']), '"a"'),
    )
    await r.fetchBTTVChannelEmotes('somechan', null, 'twitch')
    expect(await r.fetchBTTVChannelEmotes('somechan', null, 'twitch')).toEqual([])
    await r.fetchBTTVChannelEmotes('somechan', null, 'twitch')
    expect(r.calls.map((c) => c.inm)).toEqual([null, '"a"', null])
  })
})
