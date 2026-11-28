import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

/**
 * A renamed 7TV emote shows its new name, and says so.
 *
 * 2026-11-28, nl_kripp: an alias on the channel's 7TV set was changed. The desktop app drew the new
 * name; the extension kept the old one through a hard refresh, and no app said anything.
 *
 * 7TV sends a rename as `updated: [{ key: 'emotes', old_value, value }]` on the same emote id. The
 * live handler only read `pushed` and `pulled`, and the fallback poll compared ids only, so the
 * same id under a new name was no change at all; the saved list is then served untouched for its
 * 30 minute TTL, reload or not.
 *
 * Runs the real handler, poll and join check, cut out of background.js, against stubbed state.
 */

const BG = bgSource()
function fn(name) {
  for (const marker of [`async function ${name}(`, `function ${name}(`]) {
    const a = BG.indexOf(marker)
    if (a === -1) continue
    return BG.slice(a, BG.indexOf('\n}\n', a) + 3)
  }
  throw new Error(`${name} not found in the background parts`)
}
function between(from, to) {
  const a = BG.indexOf(from)
  const b = BG.indexOf(to, a)
  if (a === -1 || b === -1) throw new Error(`carve ${from} … ${to} failed`)
  return BG.slice(a, b)
}

function run(program, scope, exportsList) {
  const proxy = new Proxy(scope, {
    has: (_t, k) => typeof k === 'string',
    get: (t, k) => (k in t ? t[k] : globalThis[k]),
    set: (t, k, v) => {
      t[k] = v
      return true
    },
  })
  return new Function('__scope', `with (__scope) {\n${program}\nreturn { ${exportsList} }\n}`)(proxy)
}

const SET = '01FHJ0QDXG0000Z4X2TRBKR5FG'
const CAT = '01H3JKSTXR000ENZBD66Q17TVN'
const DOG = '01H3JKSTXR000ENZBD66Q17TVP'
const actor = { display_name: 'mellen' }
const emote = (id, name, extra = {}) => ({ id, name, flags: 0, data: { animated: false, flags: 0 }, ...extra })
const rename = {
  id: SET,
  actor,
  updated: [{ key: 'emotes', index: 3, old_value: emote(CAT, 'cat'), value: emote(CAT, 'Cat') }],
}
const room = () => [
  { name: 'cat', hash: CAT, source: '7tv', url: 'u' },
  { name: 'Kappa', hash: 'k', source: 'twitch', url: 'u' },
]

// ── the live socket ──────────────────────────────────────────────────────────

const LIVE = between('function handle7TVEmoteSetUpdate(', '// ========== BTTV Live Socket')
function live(map, setIds = [['twitch/nl_kripp', SET]]) {
  const sent = []
  const refetched = []
  const persisted = []
  const env = {
    seventvEmoteSetIds: new Map(setIds),
    channelEmotesMap: map,
    splitChKey: (k) => ({ platform: k.split('/')[0], channel: k.split('/')[1] }),
    log: () => {},
    broadcastToTabs: (m) => sent.push(m),
    fetchChannelOwnerEmotes: async (ch, _id, platform) => {
      refetched.push(`${platform}/${ch}`)
    },
    bgPersistChannelEmotes: (k) => persisted.push(k),
  }
  const { handle } = run(LIVE, env, 'handle: handle7TVEmoteSetUpdate')
  return { handle, sent, refetched, persisted }
}

describe('a rename on the live socket', () => {
  test('the emote keeps its place and takes the new name; the whole list goes out, and is saved', () => {
    const map = { 'twitch/nl_kripp': room() }
    const { handle, sent, persisted } = live(map)
    handle(rename)
    expect(map['twitch/nl_kripp'].map((e) => e.name)).toEqual(['Cat', 'Kappa'])
    expect(map['twitch/nl_kripp'][0].hash).toBe(CAT)
    const full = sent.filter((m) => m.type === 'channel_emotes_update').at(-1)
    expect(full.emotes.map((e) => e.name)).toEqual(['Cat', 'Kappa'])
    expect(persisted).toEqual(['twitch/nl_kripp'])
  })

  test('one notice names who, from and to', () => {
    const { handle, sent } = live({ 'twitch/nl_kripp': room() })
    handle(rename)
    const said = sent.filter((m) => m.type === 'channel_emote_renamed')
    expect(said.length).toBe(1)
    expect(said[0]).toMatchObject({
      channel: 'nl_kripp',
      platform: 'twitch',
      from: 'cat',
      actor: 'mellen',
      emote: { name: 'Cat', hash: CAT },
      message: 'mellen renamed 7TV emote cat → Cat',
    })
  })

  test('the same event twice says it once and changes nothing the second time', () => {
    const { handle, sent } = live({ 'twitch/nl_kripp': room() })
    handle(rename)
    handle(rename)
    expect(sent.filter((m) => m.type === 'channel_emote_renamed').length).toBe(1)
  })

  test('only the 7tv entry moves: a same-named twitch emote is left alone', () => {
    const map = {
      'twitch/nl_kripp': [
        { name: 'cat', hash: 'twitchcat', source: 'twitch', url: 'u' },
        { name: 'cat', hash: CAT, source: '7tv', url: 'u' },
      ],
    }
    live(map).handle(rename)
    expect(map['twitch/nl_kripp'].map((e) => [e.source, e.name])).toEqual([
      ['twitch', 'cat'],
      ['7tv', 'Cat'],
    ])
  })

  test('an emote we do not hold is no rename of ours: no notice, no patch', () => {
    const map = { 'twitch/nl_kripp': [{ name: 'Kappa', hash: 'k', source: 'twitch', url: 'u' }] }
    const { handle, sent } = live(map)
    handle(rename)
    expect(sent).toEqual([])
    expect(map['twitch/nl_kripp'].map((e) => e.name)).toEqual(['Kappa'])
  })

  test('with no list: announces it, leaves the map alone, refetches', () => {
    const map = {}
    const { handle, sent, refetched } = live(map)
    handle(rename)
    expect(sent.map((m) => m.type)).toEqual(['channel_emote_renamed'])
    expect(map['twitch/nl_kripp']).toBeUndefined()
    expect(refetched).toEqual(['twitch/nl_kripp'])
  })

  test('the set renamed, an emote edited without a new name, a rename with no id: all nothing', () => {
    const map = { 'twitch/nl_kripp': room() }
    const { handle, sent } = live(map)
    handle({ id: SET, actor, updated: [{ key: 'name', old_value: 'main', value: 'primary' }] })
    handle({ id: SET, actor, updated: [{ key: 'emotes', old_value: emote(CAT, 'cat'), value: emote(CAT, 'cat') }] })
    handle({ id: SET, actor, updated: [{ key: 'emotes', old_value: { name: 'cat' }, value: { name: 'Cat' } }] })
    handle({ id: SET, actor, updated: [{ key: 'emotes', old_value: emote(CAT, 'cat'), value: emote(CAT, '') }] })
    expect(sent).toEqual([])
    expect(map['twitch/nl_kripp'].map((e) => e.name)).toEqual(['cat', 'Kappa'])
  })

  test('a rename rides beside an add and a removal in one event', () => {
    const map = { 'twitch/nl_kripp': [...room(), { name: 'Dog', hash: DOG, source: '7tv', url: 'u' }] }
    const { handle, sent } = live(map)
    handle({
      ...rename,
      pulled: [{ key: 'emotes', old_value: emote(DOG, 'Dog') }],
    })
    expect(map['twitch/nl_kripp'].map((e) => e.name)).toEqual(['Cat', 'Kappa'])
    expect(sent.map((m) => m.type).filter((t) => t !== 'channel_emotes_update')).toEqual([
      'channel_emote_removed',
      'channel_emote_renamed',
    ])
  })
})

// ── the fallback poll ────────────────────────────────────────────────────────

const POLL = [fn('poll7TVEmoteSet'), fn('resolve7TVEmoteSet')].join('\n')
function poller({ polled = true, healthy = false } = {}) {
  const sent = []
  const requests = []
  const map = { 'twitch/nl_kripp': room() }
  const answer = {
    emote_set: { id: SET, emotes: [emote(CAT, 'Cat')] },
  }
  const env = {
    seventvEmoteSetIds: new Map([['twitch/nl_kripp', SET]]),
    seventvSubscribedSets: new Set(healthy ? [SET] : []),
    seventvPolledChannels: new Set(polled ? ['twitch/nl_kripp'] : []),
    seventvUnhealthySince: Date.now() - 10 * 60 * 1000,
    SEVENTV_UNHEALTHY_GRACE_MS: 60000,
    isSeventvEventApiHealthy: () => healthy,
    channelEmotesMap: map,
    splitChKey: (k) => ({ platform: k.split('/')[0], channel: k.split('/')[1] }),
    channelOwnerKickId: new Map(),
    ytChannelIdCache: new Map(),
    lookupTwitchUserId: async () => '29795919',
    fetchWithTimeout: async (url) => {
      requests.push(url)
      return { ok: true, status: 200, body: { cancel() {} }, json: async () => answer }
    },
    stvCheckShape: () => false,
    subscribe7TVEmoteSet: () => {},
    broadcastToTabs: (m) => sent.push(m),
    bgPersistChannelEmotes: () => {},
    log: () => {},
  }
  const { poll7TVEmoteSet } = run(POLL, env, 'poll7TVEmoteSet')
  return { poll7TVEmoteSet, sent, requests, map }
}

describe('a rename found by the poll', () => {
  test('the same id under a new name is a change: patched, said once, list sent', async () => {
    const { poll7TVEmoteSet, sent, map } = poller()
    await poll7TVEmoteSet()
    expect(map['twitch/nl_kripp'].map((e) => e.name)).toEqual(['Cat', 'Kappa'])
    const said = sent.filter((m) => m.type === 'channel_emote_renamed')
    expect(said.length).toBe(1)
    expect(said[0]).toMatchObject({ channel: 'nl_kripp', from: 'cat', emote: { name: 'Cat', hash: CAT } })
    expect(
      sent
        .filter((m) => m.type === 'channel_emotes_update')
        .at(-1)
        .emotes.map((e) => e.name),
    ).toEqual(['Cat', 'Kappa'])
  })

  test('the first look this session patches without a notice (a stale copy, not news)', async () => {
    const { poll7TVEmoteSet, sent, map } = poller({ polled: false })
    await poll7TVEmoteSet()
    expect(map['twitch/nl_kripp'].map((e) => e.name)).toEqual(['Cat', 'Kappa'])
    expect(sent.filter((m) => m.type === 'channel_emote_renamed')).toEqual([])
  })

  test('asked for one channel, it looks even while the live socket is healthy', async () => {
    const all = poller({ healthy: true })
    await all.poll7TVEmoteSet()
    expect(all.requests).toEqual([])
    const one = poller({ healthy: true })
    await one.poll7TVEmoteSet('twitch/nl_kripp')
    expect(one.requests.length).toBe(1)
    expect(one.map['twitch/nl_kripp'].map((e) => e.name)).toEqual(['Cat', 'Kappa'])
  })

  test('asked for a channel with no 7tv set, it does nothing', async () => {
    const one = poller()
    await one.poll7TVEmoteSet('twitch/nobody')
    expect(one.requests).toEqual([])
  })
})

// ── a reload ─────────────────────────────────────────────────────────────────

const join = () =>
  [
    fn('canonPlatform'),
    fn('chKey'),
    'const SEVENTV_REVALIDATE_MS = ' + /const SEVENTV_REVALIDATE_MS = (.+)/.exec(BG)?.[1],
    'const stvRevalidatedAt = new Map()',
    fn('revalidate7TVChannel'),
    fn('fetchChannelOwnerEmotes'),
  ].join('\n')
function joiner({ ageMs, hasSet = true }) {
  const polled = []
  const now = 1_800_000_000_000
  const key = 'twitch/nl_kripp'
  const env = {
    channelEmotesMap: { [key]: room() },
    channelEmotesFetchedAt: { [key]: now - ageMs },
    channelEmotesStale: {},
    CHANNEL_EMOTES_TTL: 30 * 60 * 1000,
    CHANNEL_EMOTES_EMPTY_TTL: 5 * 60 * 1000,
    seventvEmoteSetIds: new Map(hasSet ? [[key, SET]] : []),
    broadcastToTabs: () => {},
    poll7TVEmoteSet: async (k) => {
      polled.push(k)
    },
    Date: { now: () => now },
  }
  const { fetchChannelOwnerEmotes } = run(join(), env, 'fetchChannelOwnerEmotes')
  return { fetchChannelOwnerEmotes, polled }
}

describe('a reload inside the 30 minute TTL', () => {
  test('a copy a few minutes old is checked against 7tv, that one channel, once', async () => {
    const { fetchChannelOwnerEmotes, polled } = joiner({ ageMs: 10 * 60 * 1000 })
    await fetchChannelOwnerEmotes('nl_kripp', null, 'twitch')
    await fetchChannelOwnerEmotes('nl_kripp', null, 'twitch')
    expect(polled).toEqual(['twitch/nl_kripp'])
  })

  test('a copy fetched a minute ago is left alone', async () => {
    const { fetchChannelOwnerEmotes, polled } = joiner({ ageMs: 60 * 1000 })
    await fetchChannelOwnerEmotes('nl_kripp', null, 'twitch')
    expect(polled).toEqual([])
  })

  test('a channel with no 7tv set asks 7tv nothing', async () => {
    const { fetchChannelOwnerEmotes, polled } = joiner({ ageMs: 10 * 60 * 1000, hasSet: false })
    await fetchChannelOwnerEmotes('nl_kripp', null, 'twitch')
    expect(polled).toEqual([])
  })
})
