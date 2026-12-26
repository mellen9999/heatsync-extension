/**
 * The whisper inbox kept on this device is per login: a twitch whisper under the twitch account's id, a heatsync dm
 * under the heatsync account's. A second login, or none, reads an empty one, and switching deletes nothing.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const SRC = readFileSync(join(MC, 'whispers.js'), 'utf8')
const BODY = SRC.slice(SRC.indexOf('// The inbox on this device'), SRC.indexOf('function handleIncomingWhisper('))

function panel(disk, login, page = {}) {
  const get = async (keys) =>
    Object.fromEntries(keys.filter((k) => k in disk).map((k) => [k, structuredClone(disk[k])]))
  const set = async (o) => void Object.assign(disk, structuredClone(o))
  const remove = async (keys) => {
    for (const k of keys) delete disk[k]
  }
  return new Function(
    'chrome',
    'safeSendMessage',
    'localStorage',
    `const whisperTimeline = [], whisperUsers = new Map(), _whisperSeen = new Set(), _whisperRecent = [], dmThreads = new Map()
     let lastWhisperKey = null, armedReplyKey = null, whisperDmsLoaded = false, whisperServerLoaded = false, dmListAt = 0
     const currentTab = 'live', cleanup = { setTimeout: (f) => (f(), 1), clearTimeout() {} }
     const warn = () => {}, noteSeenEvent = () => {}, refreshSeenBadges = () => {}, trimWhisperTimeline = () => {}
     const _whisperTimelineHasTwin = () => false
     ${BODY}
     return { loadWhispers, whisperAccountChanged, whisperCheckLogins, whisperSaveDebounced, whisperTimeline }`,
  )({ storage: { local: { get, set, remove } } }, async () => ({ id: login.twitch }), {
    getItem: (k) => page[k] ?? null,
  })
}
const settle = () => new Promise((r) => setTimeout(r, 0))
const line = (text, platform = 'twitch') => ({ user: 'chatter_a', text, time: 1, self: false, platform, key: 'k' })
const texts = (p) => p.whisperTimeline.map((m) => m.text)

describe('whisper inbox per login', () => {
  test('two twitch logins never share, and switching back returns each list', async () => {
    const disk = {}
    const login = { twitch: '100000001' }
    const p = panel(disk, login)
    p.loadWhispers()
    await settle()
    p.whisperTimeline.push(line('for one'))
    p.whisperSaveDebounced()

    login.twitch = '100000002'
    await p.whisperCheckLogins()
    await settle()
    expect(texts(p)).toEqual([])
    p.whisperTimeline.push(line('for two'))
    p.whisperSaveDebounced()

    login.twitch = '100000001'
    await p.whisperCheckLogins()
    await settle()
    expect(texts(p)).toEqual(['for one'])
    expect(disk['hs_whispers_v3:twitch:100000002'].timeline.map((m) => m.text)).toEqual(['for two'])
  })

  test('a heatsync sign-out hides the dms and leaves the twitch whispers', async () => {
    const disk = {
      user_info: { id: 7 },
      'hs_whispers_v3:twitch:100000001': { timeline: [line('whisper')] },
      'hs_whispers_v3:heatsync:7': { timeline: [line('dm', 'heatsync')] },
    }
    const p = panel(disk, { twitch: '100000001' })
    p.loadWhispers()
    await settle()
    expect(texts(p).sort()).toEqual(['dm', 'whisper'])
    delete disk.user_info
    p.whisperAccountChanged()
    await settle()
    expect(texts(p)).toEqual(['whisper'])
    expect(disk['hs_whispers_v3:heatsync:7'].timeline.map((m) => m.text)).toEqual(['dm'])
  })

  test('the old list is claimed exactly once, by the first twitch login, then removed', async () => {
    const old = { timeline: [line('before'), line('old dm', 'heatsync')], users: {} }
    const disk = { hs_whispers_v2: structuredClone(old) }
    const login = { twitch: '' }
    const p = panel(disk, login)
    p.loadWhispers()
    await settle()
    expect(texts(p)).toEqual([])
    expect(disk).toEqual({ hs_whispers_v2: old })

    login.twitch = '100000001'
    p.whisperAccountChanged()
    await settle()
    expect(texts(p)).toEqual(['before'])
    expect('hs_whispers_v2' in disk).toBe(false)
    expect(disk['hs_whispers_v3:twitch:100000001'].timeline.map((m) => m.text)).toEqual(['before'])

    login.twitch = '100000002'
    await p.whisperCheckLogins()
    await settle()
    expect(texts(p)).toEqual([])
    const fresh = panel(disk, login)
    fresh.loadWhispers()
    await settle()
    expect(texts(fresh)).toEqual([])
    expect(disk['hs_whispers_v3:twitch:100000001'].timeline.map((m) => m.text)).toEqual(['before'])
  })

  test('signed out of heatsync, the twitch rows are kept and come back after a reload', async () => {
    const disk = {}
    const p = panel(disk, { twitch: '100000001' })
    p.loadWhispers()
    await settle()
    p.whisperTimeline.push(line('kept'))
    p.whisperSaveDebounced()
    const again = panel(disk, { twitch: '100000001' })
    again.loadWhispers()
    await settle()
    expect(texts(again)).toEqual(['kept'])
  })

  test("on twitch's page the id is read off the page, and the background is not asked", async () => {
    const disk = { 'hs_whispers_v3:twitch:100000003': { timeline: [line('here')] } }
    const p = panel(disk, { twitch: 'never asked' }, { 'twilight-user': '{"id":"100000003"}' })
    p.loadWhispers()
    await settle()
    expect(texts(p)).toEqual(['here'])
  })

  test('the older per-conversation list is claimed the same way', async () => {
    const disk = { hs_whispers: { 'twitch:chatter_a': { msgs: [{ user: 'chatter_a', text: 'oldest', time: 1 }] } } }
    const p = panel(disk, { twitch: '100000001' })
    p.loadWhispers()
    await settle()
    expect(texts(p)).toEqual(['oldest'])
    expect('hs_whispers' in disk).toBe(false)
  })
})

test('a changed heatsync account reaches the inbox', () => {
  const storage = readFileSync(join(MC, 'main-storage.js'), 'utf8')
  expect(storage).toContain("if (String(was?.id ?? '') !== String(now?.id ?? '')) whisperAccountChanged()")
})
