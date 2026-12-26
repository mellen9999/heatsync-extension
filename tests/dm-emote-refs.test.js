/**
 * The emotes of a heatsync DM (src/multichat/dm-refs.js, whispers.js).
 *
 * A DM has no room: what it ships is the law's roomless send, what it draws starts from the refs that
 * came with it. Four things, each through the real code:
 *   send     the body of POST /api/dm carries emoteRefs: a typed inventory emote, a 7tv pick; never a
 *            twitch emote you cannot use; a twitch whisper (twitch's api) carries nothing
 *   keep     a ref that arrives (history, dm:new, a thread frame) is cleaned to the shape a row keeps
 *   draw     the line's refs first, then (your own dm) your own set, then globals; never a channel's set (a dm has no room)
 *   retry    a failed send goes again with the refs it was written with
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cwCatsOf } from '../src/lib/emote-cw.js'
import * as mods from '../src/lib/modifiers.js'
import { escapeHtml, unescapeHtml } from '../src/lib/utils.js'
import './emote-law-globals.js'
import './emote-rungs-globals.js'
import { lawSendRig } from './helpers/law-send-rig.js'

Object.assign(globalThis, mods)
globalThis.escapeHtml = escapeHtml
globalThis.unescapeHtml = unescapeHtml
globalThis.cwCatsOf = cwCatsOf
globalThis.cleanup = { setIntervalIfVisible: () => {}, persistInterval: () => {} }
globalThis.HS_MOD_C_HEX_RE = /^c!#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
globalThis.currentTab = 'whispers'
globalThis.getCurrentChannel = () => 'chan-a'
globalThis.getLiveChannel = () => 'chan-a'
globalThis.linksEnabled = false
globalThis.getSetting = () => undefined
globalThis.t = (k) => k
globalThis.hsXButtonHtml = () => ''

const { processEmotes, channelEmoteCaches, emoteCache, viewerPersonalEmotes } = await import(
  '../src/multichat/emotes.js'
)
const ML = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const SITE =
  /^https:\/\/(?:cdn\.7tv\.app|cdn\.frankerfacez\.com|cdn\.betterttv\.net|static-cdn\.jtvnw\.net|files\.kick\.com|(?:cdn\.)?heatsync\.org)\//

const rig = lawSendRig({ viewerPersonalEmotes, emoteCache, channelEmoteCaches })
// the sender sets the tab holds, and the ones it asked for (main-state.js keeps both)
const senderSets = new Map()
const asked = []
const dm = new Function(
  'lawShip',
  'HS_SPRITE_HOSTS',
  'cwCatsOf',
  'processEmotes',
  'escapeHtml',
  'hsMsgRefsMap',
  'viewerPersonalEmotes',
  'resolveSenderEmoteKey',
  'getSenderEmotes',
  'queueSenderEmoteFetch',
  'highlightMentionsInHtml',
  'highlightHashtagsInHtml',
  `${ML('dm-refs.js')}\nreturn { dmRefsShip, dmRefsClean, dmRowRefs, dmBodyHtml }`,
)(
  rig.lawShip,
  SITE,
  cwCatsOf,
  processEmotes,
  escapeHtml,
  globalThis.hsMsgRefsMap,
  viewerPersonalEmotes,
  (m) => (m?.userId ? `twitch:${m.userId}` : null),
  (key) => senderSets.get(key),
  (key) => asked.push(key),
  (h) => h,
  (h) => h,
)

const HASH = 'a1b2c3d4e5f6a7b8'
const STV = '01H55ZZKHR0001KZFCFR2TRJ9K'
const stvUrl = (id) => `https://cdn.7tv.app/emote/${id}/2x.webp`
const mine = (name) => [
  name,
  { url: `https://cdn.heatsync.org/e/${HASH}.webp`, source: 'heatsync', hash: HASH, state: 'owned', zeroWidth: false },
]
const reset = () => {
  rig.reset()
  viewerPersonalEmotes.clear()
  emoteCache.clear()
  for (const k of Object.keys(channelEmoteCaches)) delete channelEmoteCaches[k]
}

describe('send: what a dm ships, by the law, with no room', () => {
  test('a typed inventory emote ships its ref', () => {
    reset()
    viewerPersonalEmotes.set(...mine('MyEmote'))
    const { refs, used } = dm.dmRefsShip('hi MyEmote', rig.box)
    expect(Object.keys(refs)).toEqual(['MyEmote'])
    expect(refs.MyEmote.url).toContain(HASH)
    expect(refs.MyEmote.hash).toBe(HASH)
    expect(used.map((u) => u.name)).toEqual(['MyEmote'])
  })

  test('a 7tv pick made in the box ships its ref', () => {
    reset()
    rig.lawPin('Pick', { url: stvUrl(STV), source: '7tv', id: STV })
    const { refs } = dm.dmRefsShip('Pick hello', rig.box)
    expect(refs.Pick.id).toBe(STV)
    expect(refs.Pick.provider).toBe('7tv')
  })

  test('a name0 overlay of your emote ships the base name', () => {
    reset()
    viewerPersonalEmotes.set(...mine('MyEmote'))
    const { refs } = dm.dmRefsShip('MyEmote0', rig.box)
    expect(Object.keys(refs)).toEqual(['MyEmote'])
  })

  test('a twitch emote you cannot use is never a ref: held or picked', () => {
    reset()
    viewerPersonalEmotes.set('KappaUncommon', {
      url: 'https://static-cdn.jtvnw.net/emoticons/v2/9999/default/dark/2.0',
      source: 'twitch',
      state: 'owned',
    })
    rig.lawPin('Seen', {
      url: 'https://static-cdn.jtvnw.net/emoticons/v2/8888/default/dark/2.0',
      source: 'twitch',
      id: '8888',
    })
    expect(dm.dmRefsShip('KappaUncommon Seen', rig.box).refs).toBeUndefined()
  })

  test('a line with no emote ships no refs', () => {
    reset()
    viewerPersonalEmotes.set(...mine('MyEmote'))
    expect(dm.dmRefsShip('just words', rig.box).refs).toBeUndefined()
  })
})

// whispers.js sendWhisperMessage + retryWhisperSend over a stubbed network edge
const WH = ML('whispers.js')
const CODE = WH.slice(WH.indexOf('const hsDmPending = new Map()'), WH.indexOf('\n// Server shapes:'))
function harness({ refs, answers = [] } = {}) {
  const calls = []
  const timeline = []
  const stubs = {
    whisperUsers: new Map([
      ['hs:7', { platform: 'heatsync', userId: '7', displayName: 'a', color: '#fff' }],
      ['twitch:b', { platform: 'twitch', userId: '9', displayName: 'b', color: '#fff' }],
    ]),
    whisperTimeline: timeline,
    trimWhisperTimeline: () => {},
    lastWhisperKey: null,
    currentTab: 'whispers',
    renderWhispersTab: () => {},
    injectInlineNotif: () => {},
    whisperSaveDebounced: () => {},
    sendTwitchWhisper: async (...a) => {
      calls.push(['twitch', ...a])
      return { ok: true }
    },
    apiFetch: async (path, o) => {
      calls.push(['api', path, o.body])
      return answers.shift() ?? { ok: true }
    },
    showToast: () => {},
    dmRefsShip: (text) => {
      calls.push(['ship', text])
      return { refs, used: refs ? [{ name: 'X', url: 'u' }] : [] }
    },
    dmRefsClean: (r) => dm.dmRefsClean(r, 'hi MyEmote'),
    lawNoteSent: (u) => calls.push(['noted', u.length]),
    t: (k) => k,
    document: { querySelectorAll: () => [], createElement: () => ({}) },
  }
  const names = Object.keys(stubs)
  const fns = new Function(...names, `${CODE}\nreturn { sendWhisperMessage, retryWhisperSend }`)(
    ...names.map((n) => stubs[n]),
  )
  return { ...fns, calls, timeline }
}
const SHIPPED = {
  MyEmote: {
    name: 'MyEmote',
    url: `https://cdn.heatsync.org/e/${HASH}.webp`,
    provider: 'heatsync',
    hash: HASH,
    zeroWidth: false,
  },
}

describe('send: the body of the dm', () => {
  test('carries emoteRefs, the laws, beside the content', async () => {
    const h = harness({ refs: SHIPPED })
    await h.sendWhisperMessage('hs:7', 'hi MyEmote', { box: rig.box })
    const api = h.calls.find((c) => c[0] === 'api')
    expect(api[1]).toBe('/api/dm')
    expect(api[2].emoteRefs).toBe(SHIPPED)
    expect(api[2].content).toBe('hi MyEmote')
    expect(h.calls).toContainEqual(['noted', 1])
  })

  test('a line with no refs sends no emoteRefs key', async () => {
    const h = harness({ refs: undefined })
    await h.sendWhisperMessage('hs:7', 'hello', { box: rig.box })
    expect('emoteRefs' in h.calls.find((c) => c[0] === 'api')[2]).toBe(false)
  })

  test('a twitch whisper is untouched: text only, nothing shipped, nothing asked of the law', async () => {
    const h = harness({ refs: SHIPPED })
    await h.sendWhisperMessage('twitch:b', 'hi MyEmote', { box: rig.box })
    expect(h.calls).toEqual([['twitch', '9', 'hi MyEmote', 'twitch:b']])
    expect(h.timeline[0].refs).toBeUndefined()
  })

  test('the row keeps the cleaned refs for the echo and the retry', async () => {
    const h = harness({ refs: SHIPPED })
    await h.sendWhisperMessage('hs:7', 'hi MyEmote', { box: rig.box })
    expect(Object.keys(h.timeline[0].refs)).toEqual(['MyEmote'])
    expect(h.timeline[0].refs.MyEmote).toEqual({
      url: `https://cdn.heatsync.org/e/${HASH}.webp`,
      provider: 'heatsync',
      zeroWidth: false,
    })
  })

  test('a failed send goes again with the refs it was written with, the law not asked a second time', async () => {
    const h = harness({ refs: SHIPPED, answers: [{ ok: false, error: 'nope' }] })
    await h.sendWhisperMessage('hs:7', 'hi MyEmote', { box: rig.box })
    const first = h.timeline[0]
    expect(first.status).toBe('failed')
    // the retry reads the row's own refs: the box is gone by then
    first.refs = { MyEmote: first.refs.MyEmote }
    await h.retryWhisperSend(first.sendId)
    const bodies = h.calls.filter((c) => c[0] === 'api').map((c) => c[2])
    expect(bodies).toHaveLength(2)
    expect(Object.keys(bodies[1].emoteRefs)).toEqual(['MyEmote'])
    expect(h.calls.filter((c) => c[0] === 'ship')).toHaveLength(1)
  })
})

describe('keep: what arrives is cleaned to the shape a row holds', () => {
  const url = stvUrl(STV)
  test('a ref for a word of the line keeps its picture, provider and flags', () => {
    const out = dm.dmRefsClean({ Pog: { url, provider: '7tv', zeroWidth: true, animated: false, width: 32 } }, 'Pog hi')
    expect(out).toEqual({ Pog: { url, provider: '7tv', zeroWidth: true, animated: false } })
  })
  test('a name0 overlay word is held by its base name', () => {
    expect(Object.keys(dm.dmRefsClean({ Pog: { url, provider: '7tv' } }, 'Pog0'))).toEqual(['Pog'])
  })
  test('a ref for a word the line does not hold is dropped', () => {
    expect(dm.dmRefsClean({ Pog: { url, provider: '7tv' } }, 'hello')).toBeNull()
  })
  test("only the server's emote hosts, only https, no markup in a url", () => {
    const bad = [
      'http://cdn.7tv.app/emote/x/1x.webp',
      'https://evil.example/emote/x/1x.webp',
      'https://cdn.7tv.app.evil.example/x.webp',
      'javascript:alert(1)',
      `https://cdn.7tv.app/emote/x/1x.webp"onerror="x`,
      `https://cdn.7tv.app/${'a'.repeat(600)}`,
    ]
    for (const u of bad) expect(dm.dmRefsClean({ Pog: { url: u, provider: '7tv' } }, 'Pog')).toBeNull()
  })
  test('a content-warning stub stays a stub: no picture, the kind it holds back', () => {
    expect(dm.dmRefsClean({ Gore: { cw: 'gore' } }, 'Gore').Gore).toEqual({
      url: '',
      provider: 'heatsync',
      zeroWidth: false,
      cw: 'gore',
    })
    expect(dm.dmRefsClean({ Gore: { cw: '<b>' } }, 'Gore')).toBeNull()
  })
  test('at most 48 refs, __proto__ is a name like any other, junk is junk', () => {
    const many = {}
    const words = []
    for (let i = 0; i < 60; i++) {
      many[`e${i}`] = { url, provider: '7tv' }
      words.push(`e${i}`)
    }
    expect(Object.keys(dm.dmRefsClean(many, words.join(' '))).length).toBe(48)
    const odd = JSON.parse(`{"__proto__":{"url":"${url}","provider":"7tv"}}`)
    const out = dm.dmRefsClean(odd, '__proto__')
    expect(Object.keys(out)).toEqual(['__proto__'])
    expect({}.url).toBeUndefined()
    for (const junk of [null, 'x', 5, [], [{ url }]]) expect(dm.dmRefsClean(junk, 'Pog')).toBeNull()
    expect(dm.dmRefsClean({ Pog: { url, provider: '7tv' } }, 5)).toBeNull()
  })
  test('dmRowRefs is the row field, or nothing at all', () => {
    expect(dm.dmRowRefs({ Pog: { url, provider: '7tv' } }, 'Pog').refs.Pog.url).toBe(url)
    expect(dm.dmRowRefs(null, 'Pog')).toBeNull()
    expect({ ...dm.dmRowRefs(null, 'Pog') }).toEqual({})
  })
})

describe('draw: the order a dm line reads in', () => {
  const draw = (m) => dm.dmBodyHtml({ platform: 'heatsync', ...m })
  const img = (html, name) => html.includes(`data-emote-name="${name}"`)

  test('a ref that came with the line draws it, in a room that has no such emote anywhere', () => {
    reset()
    const refs = dm.dmRefsClean({ Pog: { url: stvUrl(STV), provider: '7tv' } }, 'Pog hi')
    expect(img(draw({ text: 'Pog hi', refs }), 'Pog')).toBe(true)
    expect(img(draw({ text: 'Pog hi' }), 'Pog')).toBe(false)
  })

  test("the same for the other person's line and for your own", () => {
    reset()
    const refs = dm.dmRefsClean({ Pog: { url: stvUrl(STV), provider: '7tv' } }, 'Pog')
    expect(img(draw({ text: 'Pog', refs, self: false }), 'Pog')).toBe(true)
    expect(img(draw({ text: 'Pog', refs, self: true, time: Date.now() }), 'Pog')).toBe(true)
  })

  test("the line's own pick beats a same-named emote loaded in some channel", () => {
    reset()
    channelEmoteCaches['chan-a'] = new Map([
      ['Pog', { url: stvUrl('01AAAAAAAAAAAAAAAAAAAAAAAA'), source: '7tv', state: 'channel' }],
    ])
    const refs = dm.dmRefsClean({ Pog: { url: stvUrl(STV), provider: '7tv' } }, 'Pog')
    expect(draw({ text: 'Pog', refs })).toContain(STV)
    expect(draw({ text: 'Pog', refs })).not.toContain('01AAAAAAAAAAAAAAAAAAAAAAAA')
  })

  test("your own line reads your own set; the other person's line does not", () => {
    reset()
    viewerPersonalEmotes.set(...mine('MyEmote'))
    expect(img(draw({ text: 'MyEmote', self: true, time: Date.now() }), 'MyEmote')).toBe(true)
    expect(img(draw({ text: 'MyEmote', self: false }), 'MyEmote')).toBe(false)
    expect(img(draw({ text: 'MyEmote', outgoing: true, time: Date.now() }), 'MyEmote')).toBe(true)
  })

  // 12-24: "hey" and "clauding" in a whisper drew some open channel's emotes the sender never sent
  test('globals draw; a word only an open channel has stays text, in the whispers tab and the inline row', () => {
    reset()
    emoteCache.set('KEKW', { url: stvUrl(STV), source: '7tv', state: 'global' })
    channelEmoteCaches['chan-a'] = new Map([
      ['hey', { url: stvUrl('01BBBBBBBBBBBBBBBBBBBBBBBB'), source: '7tv', state: 'channel' }],
    ])
    for (const platform of ['twitch', 'heatsync']) {
      const html = dm.dmBodyHtml({ platform, text: 'KEKW hey', userId: '1' })
      expect(img(html, 'KEKW')).toBe(true)
      expect(img(html, 'hey')).toBe(false)
      expect(html).not.toContain('01BBBBBBBBBBBBBBBBBBBBBBBB')
    }
  })

  test('your own twitch whisper reads your own set (no refs: only text travels), never a ref', () => {
    reset()
    viewerPersonalEmotes.set(...mine('MyEmote'))
    const refs = dm.dmRefsClean({ Pog: { url: stvUrl(STV), provider: '7tv' } }, 'Pog MyEmote')
    const html = dm.dmBodyHtml({ platform: 'twitch', text: 'Pog MyEmote', refs, self: true, time: Date.now() })
    expect(img(html, 'Pog')).toBe(false)
    expect(img(html, 'MyEmote')).toBe(true)
    // outgoing:true (a row in flight) reads the same, and asks nobody for a set
    asked.length = 0
    expect(
      img(dm.dmBodyHtml({ platform: 'twitch', text: 'MyEmote', outgoing: true, time: Date.now() }), 'MyEmote'),
    ).toBe(true)
    expect(asked).toEqual([])
  })

  test("an incoming twitch whisper reads its sender's own set, then the globals", () => {
    reset()
    senderSets.clear()
    asked.length = 0
    emoteCache.set('KEKW', { url: stvUrl(STV), source: '7tv', state: 'global' })
    senderSets.set('twitch:42', new Map([mine('TheirEmote')]))
    const html = dm.dmBodyHtml({ platform: 'twitch', text: 'TheirEmote KEKW', userId: '42', time: Date.now() })
    expect(img(html, 'TheirEmote')).toBe(true)
    expect(img(html, 'KEKW')).toBe(true)
    // someone else's whisper does not read it, and it is asked for once per row drawn
    expect(img(dm.dmBodyHtml({ platform: 'twitch', text: 'TheirEmote', userId: '43' }), 'TheirEmote')).toBe(false)
    expect(asked).toEqual(['twitch:42', 'twitch:43'])
  })

  test('a whisper from a sender not met yet draws text, asks for the set, and your own set is never used', () => {
    reset()
    senderSets.clear()
    asked.length = 0
    viewerPersonalEmotes.set(...mine('MyEmote'))
    const html = dm.dmBodyHtml({ platform: 'twitch', text: 'MyEmote', userId: '77', time: Date.now() })
    expect(img(html, 'MyEmote')).toBe(false)
    expect(asked).toEqual(['twitch:77'])
    // no id (a row from before ids were kept): plain, and nothing asked
    asked.length = 0
    dm.dmBodyHtml({ platform: 'twitch', text: 'MyEmote' })
    expect(asked).toEqual([])
  })

  test("a channel's own emote the sender does not hold stays text", () => {
    reset()
    senderSets.clear()
    senderSets.set('twitch:42', new Map())
    const html = dm.dmBodyHtml({ platform: 'twitch', text: 'ChanOnly', userId: '42', time: Date.now() })
    expect(img(html, 'ChanOnly')).toBe(false)
  })

  test('both rows draw through the one function', () => {
    expect(ML('whispers.js')).toContain('dmBodyHtml(m)')
    expect(ML('main-messages.js')).toContain('dmBodyHtml(m)')
  })
})

describe('keep: a dm that arrives', () => {
  test('handleIncomingDm puts the cleaned refs on the timeline row and the inline row', () => {
    const src = ML('whispers.js')
    const code = src.slice(src.indexOf('function handleIncomingDm('), src.indexOf('// ── live threaded DMs'))
    const timeline = []
    const inline = []
    const stubs = {
      _whisperMarkSeen: () => false,
      _whisperDedupKey: () => 'k',
      whisperUsersSet() {},
      whisperTimeline: timeline,
      trimWhisperTimeline() {},
      lastWhisperKey: '',
      noteSeenEvent() {},
      currentTab: 'live',
      bumpSeen() {},
      renderWhispersTab() {},
      injectInlineNotif: (_k, msg) => inline.push(msg),
      whisperSaveDebounced() {},
      dmRowRefs: dm.dmRowRefs,
    }
    const names = Object.keys(stubs)
    const fn = new Function(...names, `${code}\nreturn handleIncomingDm`)(...names.map((n) => stubs[n]))
    fn({
      id: '1',
      from_user_id: '7',
      from_display_name: 'zed',
      content: 'Pog hi',
      created_at: 1700000000000,
      emote_refs: { Pog: { url: stvUrl(STV), provider: '7tv' }, Evil: { url: 'https://evil.example/x.png' } },
    })
    expect(Object.keys(timeline[0].refs)).toEqual(['Pog'])
    expect(Object.keys(inline[0].refs)).toEqual(['Pog'])
    fn({ id: '2', from_user_id: '7', from_display_name: 'zed', content: 'plain', created_at: 1700000001000 })
    expect('refs' in timeline[1]).toBe(false)
  })

  test('the thread frame keeps emote_refs through the background shaper, bounded', () => {
    const ws = readFileSync(join(import.meta.dir, '..', 'src', 'background', '05-ws.js'), 'utf8')
    const a = ws.indexOf('function shapeDmThreadMessage(')
    const shape = new Function(`${ws.slice(a, ws.indexOf('\n}\n', a) + 2)}\nreturn shapeDmThreadMessage`)()
    const frame = (refs) => ({
      threadId: 't',
      message: {
        id: '1',
        sender_id: '7',
        sender_display_name: 'zed',
        content: 'Pog',
        created_at: '2026-12-12T00:00:00Z',
        emote_refs: refs,
      },
    })
    expect(shape(frame({ Pog: { url: stvUrl(STV) } })).emote_refs).toEqual({ Pog: { url: stvUrl(STV) } })
    expect('emote_refs' in shape(frame(null))).toBe(false)
    expect('emote_refs' in shape(frame([1]))).toBe(false)
    const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`e${i}`, {}]))
    expect('emote_refs' in shape(frame(many))).toBe(false)
  })
})
