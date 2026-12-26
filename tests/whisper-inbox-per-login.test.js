/**
 * The whisper inbox kept on this device is per login: a twitch whisper under the twitch account's id, a heatsync dm
 * under the heatsync account's. A second login, or none, reads an empty one, and switching deletes nothing.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bootSw, tabSender } from './harness/sw.js'

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const SRC = readFileSync(join(MC, 'whispers.js'), 'utf8')
const BODY = SRC.slice(SRC.indexOf('// The inbox on this device'), SRC.indexOf('function handleIncomingWhisper('))
const INCOMING = SRC.slice(
  SRC.indexOf('function handleIncomingWhisper('),
  SRC.indexOf("// The server's whisper:new push"),
)

function panel(disk, login) {
  const get = async (keys) =>
    Object.fromEntries(keys.filter((k) => k in disk).map((k) => [k, structuredClone(disk[k])]))
  const set = async (o) => void Object.assign(disk, structuredClone(o))
  const remove = async (keys) => {
    for (const k of keys) delete disk[k]
  }
  return new Function(
    'browser',
    'safeSendMessage',
    `const whisperTimeline = [], whisperUsers = new Map(), _whisperSeen = new Set(), _whisperRecent = [], dmThreads = new Map()
     let lastWhisperKey = null, armedReplyKey = null, whisperDmsLoaded = false, whisperServerLoaded = false, dmListAt = 0
     const currentTab = 'live', cleanup = { setTimeout: (f) => (f(), 1), clearTimeout() {} }
     const warn = () => {}, noteSeenEvent = () => {}, refreshSeenBadges = () => {}, trimWhisperTimeline = () => {}
     const _whisperTimelineHasTwin = () => false
     const gateAtBoot = () => true, bumpSeen = () => {}, renderWhispersTab = () => {}, injectInlineNotif = () => {}
     const _whisperMarkSeen = () => false, _whisperTwinSeen = () => false, _whisperDedupKey = () => ''
     const whisperUsersSet = (k, v) => whisperUsers.set(k, v)
     ${BODY}
     ${INCOMING}
     return { loadWhispers, whisperAccountChanged, whisperCheckLogins, whisperSaveDebounced, handleIncomingWhisper,
       whisperTimeline }`,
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

  test('a second load finds no old keys and changes nothing', async () => {
    const disk = { hs_whispers_v2: { timeline: [line('before')], users: {} } }
    const login = { twitch: '100000001' }
    const first = panel(disk, login)
    first.loadWhispers()
    await settle()
    const after = structuredClone(disk)
    const second = panel(disk, login)
    second.loadWhispers()
    await settle()
    expect(texts(second)).toEqual(['before'])
    expect(disk).toEqual(after)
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

  test('the older per-conversation list is claimed the same way', async () => {
    const disk = { hs_whispers: { 'twitch:chatter_a': { msgs: [{ user: 'chatter_a', text: 'oldest', time: 1 }] } } }
    const p = panel(disk, { twitch: '100000001' })
    p.loadWhispers()
    await settle()
    expect(texts(p)).toEqual(['oldest'])
    expect('hs_whispers' in disk).toBe(false)
  })
})

describe('no readable twitch login (signed out, a refused cookie read, an odd cookie, kick only)', () => {
  const incoming = (p, text) => p.handleIncomingWhisper({ user: 'chatter_a', text, time: 2, id: text })

  for (const unreadable of ['', null]) {
    test(`a whisper is shown and nothing is written (${JSON.stringify(unreadable)})`, async () => {
      const disk = {}
      const p = panel(disk, { twitch: unreadable })
      p.loadWhispers()
      await settle()
      incoming(p, 'live')
      await settle()
      await p.whisperCheckLogins()
      await settle()
      expect(texts(p)).toEqual(['live'])
      expect(disk).toEqual({})
    })
  }

  test('a login read later keeps it on screen and still never writes it', async () => {
    const disk = {}
    const login = { twitch: null }
    const p = panel(disk, login)
    p.loadWhispers()
    await settle()
    incoming(p, 'unowned')
    login.twitch = '100000001'
    await p.whisperCheckLogins()
    await settle()
    incoming(p, 'mine')
    await settle()
    expect(texts(p)).toEqual(['unowned', 'mine'])
    expect(disk['hs_whispers_v3:twitch:100000001'].timeline.map((m) => m.text)).toEqual(['mine'])
  })

  test('a read that fails later is not a new login: the list stays up and keeps saving', async () => {
    const disk = {}
    const login = { twitch: '100000001' }
    const p = panel(disk, login)
    p.loadWhispers()
    await settle()
    incoming(p, 'before')
    login.twitch = null
    await p.whisperCheckLogins()
    await settle()
    incoming(p, 'after')
    await settle()
    expect(texts(p)).toEqual(['before', 'after'])
    expect(disk['hs_whispers_v3:twitch:100000001'].timeline.map((m) => m.text)).toEqual(['before', 'after'])
  })
})

test('a changed heatsync account reaches the inbox', () => {
  const storage = readFileSync(join(MC, 'main-storage.js'), 'utf8')
  expect(storage).toContain("if (String(was?.id ?? '') !== String(now?.id ?? '')) whisperAccountChanged()")
})

describe('which twitch login this browser holds, asked from a kick page', () => {
  const KICK = 'https://kick.com/streamer_one'
  const cookie = (name, value) => ({ name, value, domain: '.twitch.tv' })
  async function ask(cookies) {
    const sw = await bootSw({ cookies, tabs: [{ id: 8, url: KICK }] })
    const before = sw.net.calls.length
    const reply = await sw.send({ type: 'twitch_viewer_id' }, { ...tabSender(8, KICK), url: KICK, frameId: 0 })
    expect(sw.net.calls.slice(before).filter((c) => String(c.url).includes('twitch.tv'))).toEqual([])
    return reply
  }
  const token = cookie('auth-token', 'secret')
  const name = cookie('name', 'Chatter_A')

  test('the id in twitch’s own cookie, and never the token', async () => {
    const twilight = cookie('twilight-user', encodeURIComponent('{"id":"100000001","login":"chatter_a"}'))
    expect(await ask([token, name, twilight])).toEqual({ id: '100000001' })
  })
  test('a missing or broken cookie falls back to the login', async () => {
    expect(await ask([token, name])).toEqual({ id: 'chatter_a' })
    expect(await ask([token, name, cookie('twilight-user', '%7Bnot json')])).toEqual({ id: 'chatter_a' })
  })
  test('signed in with no readable name: unknown, not signed out', async () => {
    expect(await ask([token])).toEqual({ id: null })
  })
  test('signed out of twitch: nothing', async () => {
    expect(await ask([name])).toEqual({ id: '' })
  })
})
