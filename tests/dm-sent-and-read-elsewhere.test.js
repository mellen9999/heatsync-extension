/**
 * What happens to your dms on another client of yours is heard here.
 *
 * Three frames reached the worker and were dropped: dm:sent (a dm you sent from the site or the phone), dm:read
 * (a thread opened there) and inbox:read (the inbox cleared there). The truth before this: the extension's only
 * unread mark for dms and whispers is the whispers dot, the whispers seen mark; it came down when the site's inbox
 * view moved that mark (seen:update), but not when a thread was read, or the inbox cleared, any other way, so the
 * dot stayed lit here for what was already read. A dm sent from another client never showed.
 * Worker half: the real service worker (frame in, what the tabs are told out). Panel half: the shipped functions.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bootSw, disposeAll } from './harness/sw.js'

afterEach(disposeAll)

const AUTH = { name: 'auth', value: 'tok-1', domain: 'heatsync.org' }
const got = async (frame, type) => {
  const sw = await bootSw({ cookies: [AUTH], tabs: [{ id: 7, url: 'https://www.twitch.tv/kripp' }], sockets: 'open' })
  sw.socket().receive(frame)
  await sw.settle()
  return sw.broadcasts(type).map((m) => m.message)
}

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const src = (f) => readFileSync(join(MC, f), 'utf8')
const fn = (code, name) => {
  const a = code.indexOf(`function ${name}(`)
  if (a < 0) throw new Error(`${name} not found`)
  return code.slice(a, code.indexOf('\n}', a) + 2)
}

describe('dm:sent', () => {
  const frame = {
    type: 'dm:sent',
    id: 'd-77',
    from_user_id: '1',
    to_user_id: '2',
    content: 'hey\u0007 you ',
    created_at: '2026-12-18T10:00:00.000Z',
    emote_refs: { Kappa: { u: 'x' } },
  }
  test('reaches the tabs shaped: the id, the recipient, the words, the time, the emote refs', async () => {
    const [m] = await got(frame, 'dm_sent')
    expect(m.data).toEqual({
      id: 'd-77',
      to_user_id: '2',
      content: 'hey  you',
      created_at: '2026-12-18T10:00:00.000Z',
      emote_refs: { Kappa: { u: 'x' } },
    })
  })
  test('a frame with no id, no recipient or no words reaches nobody; a pile of refs is left off', async () => {
    expect(await got({ ...frame, id: '' }, 'dm_sent')).toEqual([])
    expect(await got({ ...frame, to_user_id: null }, 'dm_sent')).toEqual([])
    expect(await got({ ...frame, content: '  ' }, 'dm_sent')).toEqual([])
    const refs = Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`e${i}`, {}]))
    const [m] = await got({ ...frame, emote_refs: refs }, 'dm_sent')
    expect(m.data.emote_refs).toBeUndefined()
  })

  function rig({ users = [['hs:2', { platform: 'heatsync', userId: '2' }]], timeline = [], tab = 'chan' } = {}) {
    const g = {
      whisperTimeline: timeline,
      whisperUsers: new Map(users),
      gateAtBoot: () => true,
      renders: 0,
      reloaded: false,
    }
    const body = `
      const _seen = new Set()
      const _whisperDedupKey = (p, id) => p + ':' + id
      const _whisperMarkSeen = (k) => (_seen.has(k) ? true : (_seen.add(k), false))
      const _WHISPER_SENT_MATCH_MS = 60000
      let whisperDmsLoaded = true
      let lastWhisperKey = null
      let currentTab = ${JSON.stringify(tab)}
      const trimWhisperTimeline = () => {}
      const whisperSaveDebounced = () => {}
      const dmRowRefs = () => ({})
      const renderWhispersTab = () => { g.renders++ }
      ${fn(src('whispers.js'), 'handleSentDm')}
      return { run: handleSentDm, last: () => lastWhisperKey, loaded: () => whisperDmsLoaded }`
    const api = new Function('g', 'whisperTimeline', 'whisperUsers', 'gateAtBoot', body)(
      g,
      g.whisperTimeline,
      g.whisperUsers,
      g.gateAtBoot,
    )
    return { ...api, g }
  }
  const data = { id: 'd-77', to_user_id: '2', content: 'hey you', created_at: '2026-12-18T10:00:00.000Z' }

  test('a dm sent from another client is drawn once, as yours, and /r points at that person', () => {
    const r = rig()
    r.run(data)
    r.run(data)
    expect(r.g.whisperTimeline).toHaveLength(1)
    expect(r.g.whisperTimeline[0]).toMatchObject({
      self: true,
      platform: 'heatsync',
      key: 'hs:2',
      id: 'd-77',
      text: 'hey you',
    })
    expect(r.last()).toBe('hs:2')
  })
  test('the row a send made here already drew takes the id; nothing is added', () => {
    const t = Date.parse(data.created_at)
    const mine = { self: true, platform: 'heatsync', key: 'hs:2', text: 'hey you', time: t - 800, status: 'sent' }
    const r = rig({ timeline: [mine] })
    r.run(data)
    expect(r.g.whisperTimeline).toEqual([{ ...mine, id: 'd-77' }])
  })
  test('a person this panel has no conversation with: nothing made up, the list is read again at the next draw', () => {
    const r = rig({ users: [] })
    r.run(data)
    expect(r.g.whisperTimeline).toEqual([])
    expect(r.loaded()).toBe(false)
  })
})

describe('dm:read and inbox:read', () => {
  test.each(['dm:read', 'inbox:read'])('%s reaches the tabs as one inbox_read', async (type) => {
    const sent = await got({ type, threadId: 't1' }, 'inbox_read')
    expect(sent).toEqual([{ type: 'inbox_read' }])
  })

  function rig({ total, unseen = true, signedIn = true } = {}) {
    const g = { bumped: [], asked: [], timers: [] }
    const body = `
      let _inboxReadTimer = null
      const cleanup = {
        setTimeout: (f, ms) => { g.timers.push({ f, ms }); return g.timers.length },
        clearTimeout: (id) => { g.timers[id - 1] = null },
      }
      const hsAuthToken = ${signedIn ? "'tok'" : 'false'}
      const hasUnseen = () => ${unseen}
      const bumpSeen = (s) => g.bumped.push(s)
      const apiFetch = async (p) => { g.asked.push(p); return total == null ? { ok: false } : { ok: true, data: { dms: 0, whispers: 0, total } } }
      ${fn(src('whispers.js'), 'handleInboxRead')}
      return handleInboxRead`
    const run = new Function('g', 'total', body)(g, total)
    return { run, g }
  }

  test('nothing unread left on the server: the whispers dot comes down (and is told to every client)', async () => {
    const r = rig({ total: 0 })
    r.run()
    r.run() // a thread read and the inbox cleared come as a burst: one ask
    expect(r.g.timers.filter(Boolean)).toHaveLength(1)
    await r.g.timers.find(Boolean).f()
    expect(r.g.asked).toEqual(['/api/inbox/unread'])
    expect(r.g.bumped).toEqual(['whispers'])
  })
  test('something still unread elsewhere, or no answer: the dot stays', async () => {
    for (const total of [2, null]) {
      const r = rig({ total })
      r.run()
      await r.g.timers.find(Boolean).f()
      expect(r.g.bumped).toEqual([])
    }
  })
  test('no dot to clear, or signed out: nothing is asked', () => {
    for (const o of [
      { total: 0, unseen: false },
      { total: 0, signedIn: false },
    ]) {
      const r = rig(o)
      r.run()
      expect(r.g.timers).toEqual([])
    }
  })
  test('the panel routes both frames', () => {
    const s = src('whispers.js')
    expect(s).toMatch(/msg\?\.type === 'dm_sent' && msg\.data\) handleSentDm\(msg\.data\)/)
    expect(s).toMatch(/msg\?\.type === 'inbox_read'\) handleInboxRead\(\)/)
  })
})
