/**
 * A channel's 7tv/bttv/ffz sets come straight from the providers, so they know
 * nothing of heatsync's own scan. The background asks the site's per-emote
 * `cw_cats` as the join starts and stamps it on by (provider, name) so the render
 * gate can hide the category the viewer turned off. A failed lookup costs a
 * channel nothing, and never makes a flagged emote clean: the last good answer's
 * flags stay on and the caller is told to ask again.
 */
import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'
import { CW_LIB } from './helpers/ticket-lib.js'

const SRC = bgSource()
const carve = (marker) => {
  const start = SRC.indexOf(marker)
  if (start === -1) throw new Error(`${marker} not found — source drifted, update this test`)
  return SRC.slice(start, SRC.indexOf('\n}\n', start) + 3)
}
const FETCH = carve('async function fetchThirdPartyFlags(')
const STAMP = carve('function stampThirdPartyFlags(')

function load(fetchWithTimeout) {
  const logs = []
  const make = new Function(
    'API_URL',
    'fetchWithTimeout',
    'log',
    `${CW_LIB}\n${FETCH}\n${STAMP}\nreturn { fetchThirdPartyFlags, stampThirdPartyFlags }`,
  )
  const api = make('https://heatsync.org', fetchWithTimeout, (...a) => logs.push(a.join(' ')))
  // the join's two steps, as fetchChannelOwnerEmotes runs them
  const stamp = async (emotes, channel, platform, prev = null) =>
    api.stampThirdPartyFlags(emotes, await api.fetchThirdPartyFlags(channel, platform), prev)
  return { stamp, logs, ...api }
}

const answer = (emotes) => async () => ({ ok: true, json: async () => ({ emotes }) })

describe('stampThirdPartyFlags', () => {
  test('stamps the scanner categories onto the matching provider emote', async () => {
    const { stamp } = load(answer([{ name: 'pissChilling', provider: '7tv', cw_cats: ['weapons'] }]))
    const emotes = [
      { name: 'pissChilling', source: '7tv' },
      { name: 'KEKW', source: '7tv' },
    ]
    expect(await stamp(emotes, 'somechannel', 'twitch')).toBe(true)
    expect(emotes[0].cw_cats).toEqual(['weapons'])
    expect(emotes[1].cw_cats).toBeUndefined()
  })

  test("7tv's own flag in the answer counts as sexual", async () => {
    const { stamp } = load(answer([{ name: 'agagao', provider: '7tv', nsfw: true, cw_cats: [] }]))
    const emotes = [{ name: 'agagao', source: '7tv' }]
    await stamp(emotes, 'c', 'twitch')
    expect(emotes[0].cw_cats).toEqual(['sexual'])
  })

  test('the same name from another provider is a different emote', async () => {
    const { stamp } = load(answer([{ name: 'Gun', provider: 'bttv', cw_cats: ['weapons'] }]))
    const emotes = [{ name: 'Gun', source: '7tv' }]
    await stamp(emotes, 'c', 'twitch')
    expect(emotes[0].cw_cats).toBeUndefined()
  })

  test('kick asks with its own platform, so it never previews a twitch namesake', async () => {
    let asked = ''
    const { stamp } = load(async (url) => {
      asked = url
      return { ok: true, json: async () => ({ emotes: [] }) }
    })
    await stamp([], 'slug', 'kick')
    expect(asked).toContain('/api/channel/slug/emotes?platform=kick')
  })

  test('youtube has no third-party lookup: no request, and nothing failed', async () => {
    let called = false
    const { stamp } = load(async () => {
      called = true
      return { ok: true, json: async () => ({}) }
    })
    expect(await stamp([{ name: 'a', source: '7tv' }], 'UCabc', 'youtube')).toBe(true)
    expect(called).toBe(false)
  })

  test('a failed lookup leaves a first set as the providers sent it, and says it failed', async () => {
    for (const f of [
      async () => {
        throw new Error('offline')
      },
      async () => ({ ok: false, status: 500 }),
      async () => ({ ok: true, json: async () => ({ error: 'nope' }) }),
    ]) {
      const { stamp } = load(f)
      const emotes = [{ name: 'a', source: '7tv' }]
      expect(await stamp(emotes, 'c', 'twitch')).toBe(false)
      expect(emotes).toEqual([{ name: 'a', source: '7tv' }])
    }
  })

  test('a failed lookup on a refresh keeps every flag the last answer stamped: unknown is never clean', async () => {
    const { stamp } = load(async () => ({ ok: false, status: 503 }))
    const prev = [
      { name: 'Dog', source: '7tv', cw_cats: ['sexual'] },
      { name: 'JointTime', source: 'bttv', cw_cats: ['drugs'] },
      { name: 'KEKW', source: '7tv' },
    ]
    const fresh = [
      { name: 'Dog', source: '7tv' },
      { name: 'JointTime', source: 'bttv' },
      { name: 'JointTime', source: '7tv' },
      { name: 'KEKW', source: '7tv' },
    ]
    expect(await stamp(fresh, 'c', 'twitch', prev)).toBe(false)
    expect(fresh.map((e) => e.cw_cats ?? null)).toEqual([['sexual'], ['drugs'], null, null])
  })

  test('a good answer is the truth: a flag it no longer gives is gone', async () => {
    const { stamp } = load(answer([]))
    const fresh = [{ name: 'Dog', source: '7tv' }]
    expect(await stamp(fresh, 'c', 'twitch', [{ name: 'Dog', source: '7tv', cw_cats: ['sexual'] }])).toBe(true)
    expect(fresh[0].cw_cats).toBeUndefined()
  })
})

describe('the join', () => {
  const BG = SRC.slice(SRC.indexOf('async function fetchChannelOwnerEmotes('))
  test('asks for the flags as it starts, stamps every partial before it is broadcast, and retries a failed lookup', () => {
    expect(BG.indexOf('fetchThirdPartyFlags(channelName, platform)')).toBeLessThan(
      BG.indexOf('fetchBTTVChannelEmotes('),
    )
    expect(BG).toMatch(/stampThirdPartyFlags\(partial, await flagsAsk, prevCached\)\n\s+broadcastToTabs/)
    expect(BG).toMatch(/const anyFailed = [^\n]*!flagsKnown/)
  })
})
