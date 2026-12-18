/**
 * /status on a kick tab fetched kick.com/api/v2 from the content script: cross-origin (so refused) on a
 * twitch or youtube page that holds a kick tab. The background reads the record now, every other kick v2
 * read does, and answers with the few plain values the panel draws. Kick's real answer carries slow's
 * seconds (chatroom.message_interval) and followers-only's minutes (chatroom.following_min_duration)
 * beside the on/off flags, so the rows say them like twitch's do.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bgSource } from './bg-src.js'

const BG = bgSource()
const fnAt = BG.indexOf('function kickChannelStatusRecord')
const record = new Function(`${BG.slice(fnAt, BG.indexOf('\n}\n', fnAt) + 3)}; return kickChannelStatusRecord`)()

// the shape of a real answer (probed live 12-18, values replaced)
const real = {
  id: 1,
  slug: 'somechannel',
  user: { username: 'SomeChannel' },
  chatroom: {
    id: 9,
    slow_mode: true,
    followers_mode: true,
    subscribers_mode: false,
    emotes_mode: false,
    message_interval: 3,
    following_min_duration: 10,
  },
  livestream: {
    created_at: '2026-12-18 03:00:00',
    session_title: 'a title',
    viewer_count: 1234,
    categories: [{ name: 'a game' }],
  },
}

describe('kickChannelStatusRecord', () => {
  test('a real answer: modes with seconds and minutes, live with start, viewers, title, game', () => {
    expect(record(real)).toEqual({
      slug: 'somechannel',
      name: 'SomeChannel',
      live: { startedAt: '2026-12-18 03:00:00', viewers: 1234, title: 'a title', game: 'a game' },
      modes: { emote: false, followers: true, subs: false, slow: true, slowSecs: 3, followMins: 10 },
    })
  })
  test('offline = live null; no chatroom = modes null', () => {
    const r = record({ ...real, livestream: null, chatroom: undefined })
    expect(r.live).toBeNull()
    expect(r.modes).toBeNull()
  })
  test('the older object form of a mode still reads as on', () => {
    expect(
      record({ ...real, chatroom: { slow_mode: { enabled: true }, emotes_mode: { enabled: false } } }).modes,
    ).toMatchObject({
      slow: true,
      emote: false,
    })
  })
  test('nonsense is not a record, and odd values are bounded or zeroed', () => {
    for (const bad of [null, undefined, 'x', 3, [], {}, { user: {} }]) expect(record(bad)).toBeNull()
    const r = record({
      slug: 's'.repeat(500),
      chatroom: { message_interval: -5, following_min_duration: 'ten', slow_mode: 'yes' },
      livestream: { viewer_count: '9', session_title: 't'.repeat(900), created_at: { a: 1 }, categories: 'x' },
    })
    expect(r.slug.length).toBe(40)
    expect(r.live.title.length).toBe(200)
    expect(r.live).toMatchObject({ viewers: 0, startedAt: '', game: '' })
    expect(r.modes).toMatchObject({ slow: false, slowSecs: 0, followMins: 0 })
  })
})

describe('the wiring', () => {
  test('the background answers kick_channel_status from kick.com and the panel asks it', () => {
    const at = BG.indexOf("message.type === 'kick_channel_status'")
    expect(at).toBeGreaterThan(0)
    expect(BG.slice(at, at + 1500)).toContain('https://kick.com/api/v2/channels/')
    const API = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'twitch-api.js'), 'utf8')
    const panel = API.slice(
      API.indexOf('async function buildKickStatusPanel'),
      API.indexOf('// Best-effort own twitch login'),
    )
    expect(panel).toContain("safeSendMessage({ type: 'kick_channel_status'")
    expect(panel).not.toContain('fetch(')
  })
  test('the panel draws the slow seconds and the follower minutes', async () => {
    const API = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'twitch-api.js'), 'utf8')
    const a = API.indexOf('async function buildKickStatusPanel')
    const src = API.slice(a, API.indexOf('// Best-effort own twitch login'))
    const rec = record(real)
    const els = []
    const mk = () => {
      const el = {
        children: [],
        textContent: '',
        className: '',
        appendChild(c) {
          this.children.push(c)
          return c
        },
        append(...c) {
          this.children.push(...c)
        },
      }
      els.push(el)
      return el
    }
    const build = new Function('safeSendMessage', 't', 'document', `${src}; return buildKickStatusPanel`)(
      async () => ({ ok: true, rec }),
      (k, a2) => (a2 ? `${k}:${a2.join('|')}` : k),
      { createElement: mk },
    )
    const panel = await build('somechannel', null)
    const texts = []
    const walk = (e) => {
      if (e.textContent) texts.push(e.textContent)
      for (const c of e.children) walk(c)
    }
    walk(panel)
    expect(texts).toContain('mc_cm_on (3mc_cm_secs)')
    expect(texts).toContain('mc_cm_on (10 mc_cm_min)')
    expect(texts).toContain('mc_cm_off')
  })
  test('a refused or unreadable answer is no panel', async () => {
    const API = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'twitch-api.js'), 'utf8')
    const a = API.indexOf('async function buildKickStatusPanel')
    const src = API.slice(a, API.indexOf('// Best-effort own twitch login'))
    for (const answer of [{ ok: false, error: 'kick api 403' }, null, { ok: true }]) {
      const build = new Function('safeSendMessage', 't', 'document', `${src}; return buildKickStatusPanel`)(
        async () => answer,
        (k) => k,
        {},
      )
      expect(await build('somechannel', null)).toBeNull()
    }
  })
})
