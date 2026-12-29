// emotes are re-sent, re-drawn and announced ONLY when the set really changed. Runs the real worker (tests/harness/sw.js)
// over a quiet stretch with every provider answering the same thing, and counts what the tabs were told.
//
// the visible notice is the emote-loading status line ("loading channel emotes...", "fetching third-party emotes...",
// "loading emotes...") in the overlay's status bar: it used to show for every revalidation of a set the tabs already
// hold (the 30 minute TTL, a rejoin, a retry round) and at every worker start, with nothing changed.

import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join as pathJoin } from 'node:path'
import { bootSw, disposeAll, json, tabSender } from './harness/sw.js'

afterEach(disposeAll)

const AUTH = { name: 'auth', value: 'tok', domain: 'heatsync.org' }
const TAB_URL = 'https://www.twitch.tv/vorbo'
const sender = tabSender(7, TAB_URL)
const MIN = 60_000
const TTL = 30 * MIN

const STV = { id: '01ABCDEFGHJKMNPQRSTVWXYZ01', name: 'SEVENone', flags: 0, data: { animated: false } }
const GLOBAL = {
  name: 'Kappa',
  url: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/1.0',
  provider: 'twitch',
  hash: 'g1',
}

/** every provider answers a fixed set; `state` is what a test edits to make a real change */
function providers(sw) {
  const state = { stv: [STV], ffz: [{ id: 11, name: 'FFZone', urls: { 1: '//cdn.frankerfacez.com/emote/11/1' } }] }
  sw.net.on(/^https:\/\/heatsync\.org\/api\/emotes\/user\/vorbo(\?|$)/, () => json({ emotes: [] }))
  sw.net.on('https://api.betterttv.net/3/cached/users/twitch/1', () =>
    json({ channelEmotes: [{ id: 'b1', code: 'BTTVone', animated: false }], sharedEmotes: [] }),
  )
  sw.net.on('https://api.frankerfacez.com/v1/room/vorbo', () => json({ sets: { 1: { emoticons: state.ffz } } }))
  sw.net.on('https://7tv.io/v3/users/twitch/1', () => json({ emote_set: { id: 'set-vorbo', emotes: state.stv } }))
  sw.net.on('https://heatsync.org/api/emotes/twitch/channel/vorbo', () => json({ emotes: [], count: 0 }))
  sw.net.on(/heatsync\.org\/api\/channel\/vorbo\/emotes/, json({ emotes: [] }))
  sw.net.on('https://gql.twitch.tv/gql', () => json({ data: { user: { id: '1' } } }))
  sw.net.on(/^https:\/\/heatsync\.org\/api\/emotes(\?|$)/, () => json({ emotes: [GLOBAL] }))
  sw.net.on(/^https:\/\/heatsync\.org\/api\/user\/emotes(\?|$)/, () =>
    json({ emotes: [{ custom_name: 'KEKW', url: 'https://cdn.heatsync.org/e/k.webp', hash: 'hk', slot_number: 1 }] }),
  )
  sw.net.on(/^https:\/\/heatsync\.org\/api\/emote-flags/, () => json({ flags: {} }))
  return state
}

const boot = (opts = {}) => bootSw({ cookies: [AUTH], tabs: [{ id: 7, url: TAB_URL }], sockets: 'open', ...opts })
const join = (sw) => sw.send({ type: 'join_channel', platform: 'twitch', channel: 'vorbo', channelId: '1' }, sender)
const EMOTE_TYPES = [
  'loading_status',
  'channel_emotes_update',
  'global_emotes_update',
  'inventory_update',
  'channel_emote_added',
  'channel_emote_removed',
  'channel_emote_renamed',
]
/** what the worker told tabs about emotes since `from` */
const told = (sw, from) => {
  const out = {}
  for (const m of sw.tabMessages.slice(from)) {
    const t = m.message.type
    if (EMOTE_TYPES.includes(t)) out[t] = (out[t] || 0) + 1
  }
  return out
}
const mark = (sw) => sw.tabMessages.length
async function warmed() {
  const sw = await boot()
  const state = providers(sw)
  await join(sw)
  await sw.advance(5 * MIN)
  return { sw, state }
}

describe('a quiet hour with nothing changed', () => {
  test('tells the tabs nothing about emotes and shows no loading line', async () => {
    const { sw } = await warmed()
    const from = mark(sw)
    for (let i = 0; i < 60; i++) await sw.advance(MIN)
    expect(told(sw, from)).toEqual({})
    // the timers that only look: one inventory request a minute, one ffz request a minute, no 7tv request at all
    expect(sw.net.callsTo('heatsync.org/api/user/emotes').length).toBeGreaterThan(55)
  })

  test('every poll by hand, unchanged: still nothing', async () => {
    const { sw } = await warmed()
    const from = mark(sw)
    for (let i = 0; i < 4; i++) {
      await sw.eval('poll7TVEmoteSet()')
      await sw.eval('pollThirdPartyEmotes()')
      await sw.advance(1000)
    }
    expect(told(sw, from)).toEqual({})
  })

  test('a 7tv name the join drops (over 100 letters) is not "added" at every look', async () => {
    const { sw, state } = await warmed()
    state.stv = [STV, { id: '01ABCDEFGHJKMNPQRSTVWXYZ02', name: 'x'.repeat(150), flags: 0, data: {} }]
    sw.eval('stvRevalidatedAt.clear()')
    const from = mark(sw)
    for (let i = 0; i < 3; i++) {
      await sw.eval('poll7TVEmoteSet()')
      await sw.advance(1000)
    }
    expect(told(sw, from)).toEqual({})
  })
})

describe('a set the tabs already hold, revalidated past its TTL', () => {
  test('an identical answer: the held list goes out once (the cached copy), no loading line, no second update', async () => {
    const { sw } = await warmed()
    await sw.advance(TTL + MIN)
    const from = mark(sw)
    await join(sw)
    await sw.advance(5000)
    expect(told(sw, from)).toEqual({ channel_emotes_update: 1 })
    expect(sw.net.callsTo('7tv.io/v3/users/twitch/1').length).toBeGreaterThan(1) // it did look again
  })

  test('a real change: the same refresh tells the tabs the new list, still no loading line', async () => {
    const { sw, state } = await warmed()
    state.stv = [STV, { id: '01ABCDEFGHJKMNPQRSTVWXYZ02', name: 'SEVENtwo', flags: 0, data: {} }]
    await sw.advance(TTL + MIN)
    const from = mark(sw)
    await join(sw)
    await sw.advance(5000)
    expect(told(sw, from)).toEqual({ channel_emotes_update: 2 })
    const last = sw.broadcasts('channel_emotes_update', 7).at(-1).message
    expect(last.emotes.map((e) => e.name)).toContain('SEVENtwo')
  })

  test('a changed outage line is a change too', async () => {
    const { sw } = await warmed()
    await sw.advance(TTL + MIN)
    sw.net.on('https://7tv.io/v3/users/twitch/1', () => new Response('x', { status: 503 }))
    const from = mark(sw)
    await join(sw)
    await sw.advance(5000)
    // one failed answer is a blip: the saved list keeps drawing and the line says nothing yet
    expect(told(sw, from)).toEqual({ channel_emotes_update: 1 }) // the held copy, as the fetch began
    expect(sw.broadcasts('channel_emotes_update', 7).at(-1).message.stale || []).toEqual([])
    await sw.advance(2 * MIN)
    await join(sw)
    await sw.advance(5000)
    const sent = sw.broadcasts('channel_emotes_update', 7)
    expect(told(sw, from).loading_status).toBeUndefined()
    expect(sent.at(-1).message.stale).toEqual(['7tv'])
  })
})

describe('the loading line is for a cold start only', () => {
  test('a first join shows it and clears it', async () => {
    const sw = await boot()
    providers(sw)
    const from = mark(sw)
    await join(sw)
    await sw.advance(5000)
    const lines = sw
      .broadcasts('loading_status', 7)
      .slice(0)
      .map((m) => m.message)
    expect(lines.some((m) => m.text === 'loading channel emotes...')).toBe(true)
    expect(lines.at(-1).done).toBe(true)
    expect(told(sw, from).loading_status).toBeGreaterThan(1)
  })

  test('a worker that wakes with the saved sets refreshes them without the line', async () => {
    const { sw } = await warmed()
    // what the first worker saved once its first round of fetches finished
    sw.storage.local.seed({ global_emotes: [{ name: 'Kappa', url: GLOBAL.url, source: 'twitch', hash: 'g1' }] })
    const woken = await sw.restart({ cookies: [AUTH], tabs: [{ id: 7, url: TAB_URL }] })
    providers(woken)
    await woken.advance(2 * MIN)
    // a woken worker's own log starts empty: it holds everything this one told the tabs
    expect(woken.tabMessages.length).toBeGreaterThan(0)
    expect(woken.tabMessages.filter((m) => m.message.type === 'loading_status')).toEqual([])
  })

  test('a worker with nothing saved says it is loading emotes, then clears it', async () => {
    const sw = await boot()
    providers(sw)
    await sw.advance(2 * MIN)
    const lines = sw.broadcasts('loading_status', 7).map((m) => m.message)
    expect(lines.some((m) => m.text === 'loading emotes...')).toBe(true)
    expect(lines.at(-1).done).toBe(true)
  })
})

describe('the page takes the same globals twice as one', () => {
  const CONTENT = readFileSync(pathJoin(import.meta.dir, '..', 'src', 'content', 'content.js'), 'utf8')
  const a = CONTENT.indexOf("case 'global_emotes_update': {")
  const b = CONTENT.indexOf("case 'channel_emotes_update': {", a)
  if (a === -1 || b === -1) throw new Error('global_emotes_update markers missing')
  const BODY = CONTENT.slice(a, b)

  function page(initial) {
    const calls = { reprocess: 0, bridge: 0 }
    const run = new Function(
      'initial',
      'calls',
      `let globalEmotes = initial, allEmotesDirty = false, emoteGeneration = 0
       const message = { emotes: null }
       const log = () => {}, rebuildEmoteMapIfDirty = () => {}
       const debouncedProcessExistingMessages = () => calls.reprocess++, updateEmoteBridge = () => calls.bridge++
       return (emotes) => { message.emotes = emotes; switch ('global_emotes_update') { ${BODY} } return globalEmotes }`,
    )
    return { calls, tell: run(initial, calls) }
  }
  const row = (name, extra = {}) => ({ name, url: `https://cdn.7tv.app/emote/${name}/1x.avif`, hash: name, ...extra })

  test('the same list changes nothing and re-reads nothing', () => {
    const p = page([row('a'), row('b')])
    p.tell([row('a'), row('b')])
    expect(p.calls).toEqual({ reprocess: 0, bridge: 0 })
  })
  test.each([
    ['a new emote', [row('a'), row('b'), row('c')]],
    ['one gone', [row('a')]],
    ['a flag', [row('a'), row('b', { zeroWidth: true })]],
    ['a content warning', [row('a'), row('b', { cw_cats: ['gore'] })]],
    ['another picture', [row('a'), row('b', { url: 'https://cdn.7tv.app/emote/other/1x.avif' })]],
  ])('%s is taken and re-read once', (_n, next) => {
    const p = page([row('a'), row('b')])
    p.tell(next)
    expect(p.calls).toEqual({ reprocess: 1, bridge: 1 })
  })
  test('a first list (nothing held yet) is always taken', () => {
    const p = page([])
    p.tell([row('a')])
    expect(p.calls).toEqual({ reprocess: 1, bridge: 1 })
  })
})
