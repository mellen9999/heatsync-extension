/**
 * An emote removed from your set in another app or on the site reaches this one at once, signed in. The worker
 * runs the real handlers over stubbed state with the exact frames the server sends (today's, and the ones that
 * carry `ver`; every new field is optional):
 *   emote:removed { slot, name, hash?, ver? }   → the row leaves by hash, else slot, else name; a read checks it
 *   emotes:ver { ver }                          → after `authenticated`: same version = nothing, else one read
 *   no emotes:ver within a few seconds of a reconnect (an older server) → one read
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bgSource } from './bg-src.js'

const BG = bgSource()
const src = (f) => readFileSync(join(import.meta.dir, '..', 'src', f), 'utf8')

function extractFn(code, name) {
  const start = code.indexOf(`function ${name}(`)
  if (start === -1) throw new Error(`${name} not found — source drifted`)
  return code.slice(start, code.indexOf('\n}', start) + 2)
}

const row = (name, slot, hash, extra = {}) => ({
  name,
  slot,
  hash,
  url: `https://cdn.7tv.app/${hash}/2x.webp`,
  ...extra,
})

function world({ held = null, inventory = [] } = {}) {
  const w = { sent: [], reads: 0, stored: [], timers: [], cleared: 0, held, inventory }
  const api = new Function(
    'w',
    `let emoteInventory = w.inventory
     let inventoryTold = null
     let heldEmoteVer = w.held
     let emoteVerWait = null
     let wsAuthedOnce = false
     let wsState = 0
     let isAuthenticated = false
     const EMOTE_VER_WAIT_MS = 4000
     const WS_STATE = { AUTHENTICATED: 2 }
     const log = () => {}
     const sanitizeSenderKeys = (k) => k
     const refreshOwnerEmotes = () => {}
     const sanitizeVer = (v) => v
     const wsDebugNote = () => {}
     const flushMessageQueue = () => {}
     const fetchServerMutes = () => Promise.resolve()
     const fetchServerBlocks = () => Promise.resolve()
     const fetchServerPingIgnores = () => Promise.resolve()
     const hydrateUnreadNotifCount = () => Promise.resolve()
     const fetchUserInfo = () => Promise.resolve()
     const broadcastToTabs = (m) => w.sent.push(m)
     const browser = { storage: { local: { set: (o) => { w.stored.push(o); return Promise.resolve() } } } }
     const setTimeout = (fn, ms) => { w.timers.push({ fn, ms }); return w.timers.length }
     const clearTimeout = (id) => { if (id) { w.cleared++; w.timers[id - 1] && (w.timers[id - 1].dead = true) } }
     // the read itself is scheduleInventoryRefresh's (its own debounce): counted here
     const scheduleInventoryRefresh = () => { w.reads++ }
     ${extractFn(BG, 'onEmoteVer')}
     ${extractFn(BG, 'armEmoteVerFallback')}
     ${extractFn(BG, 'dropOwnInventoryRow')}
     ${extractFn(BG, 'handleWSMessage')}
     return { handle: handleWSMessage, held: () => heldEmoteVer, setHeld: (v) => { heldEmoteVer = v },
       inventory: () => emoteInventory, authedOnce: () => { wsAuthedOnce = true } }`,
  )(w)
  return { ...api, w }
}

const names = (x) => x.inventory().map((e) => e.name)
const cards = () => [row('cards', 3, 'h3'), row('pog', 4, 'h4'), row('sub', 0, 'hs', { subscription: true })]

describe('emote:removed acts on the event alone', () => {
  test('by hash (today’s frame plus the new fields)', () => {
    const x = world({ inventory: cards() })
    x.handle({ type: 'emote:removed', slot: 3, name: 'cards', hash: 'h3', ver: 9 })
    expect(names(x)).toEqual(['pog', 'sub'])
    expect(x.w.sent.at(-1)).toEqual({ type: 'inventory_update', emotes: x.inventory() })
    expect(x.w.reads).toBe(1) // the check, after its short wait
    expect(x.w.stored.at(-1).emote_inventory).toEqual(x.inventory())
  })

  test('today’s frame has no hash: by slot', () => {
    const x = world({ inventory: cards() })
    x.handle({ type: 'emote:removed', slot: 4, name: 'pog' })
    expect(names(x)).toEqual(['cards', 'sub'])
  })

  test('no hash and no slot: by name', () => {
    const x = world({ inventory: cards() })
    x.handle({ type: 'emote:removed', name: 'cards', slot: undefined, hardDeleted: true })
    expect(names(x)).toEqual(['cards', 'pog', 'sub'].filter((n) => n !== 'cards'))
  })

  test('a row of this device’s list, or a subscription emote, with the same picture stays', () => {
    const x = world({ inventory: [row('cards', 3, 'h3'), row('cards2', 0, 'h3', { device: { p: 'x' } })] })
    x.handle({ type: 'emote:removed', slot: 3, name: 'cards', hash: 'h3' })
    expect(names(x)).toEqual(['cards2'])
  })

  test('a name the list does not hold changes nothing and tells nobody, but still checks', () => {
    const x = world({ inventory: cards() })
    x.handle({ type: 'emote:removed', slot: 9, name: 'nope', hash: 'hx' })
    expect(x.w.sent).toEqual([])
    expect(x.w.reads).toBe(1)
  })

  test('the frame never sets the held version', () => {
    const x = world({ held: 5, inventory: cards() })
    x.handle({ type: 'emote:removed', slot: 3, name: 'cards', hash: 'h3', ver: 9 })
    expect(x.held()).toBe(5)
  })

  test('another user’s removal (a room relay) is not ours', () => {
    const x = world({ inventory: cards() })
    x.handle({ type: 'emote:removed', username: 'alice', emoteName: 'cards', senderKeys: ['twitch:1'], ver: 78 })
    expect(names(x)).toEqual(['cards', 'pog', 'sub'])
    expect(x.w.reads).toBe(0)
  })
})

describe('emotes:ver after authenticated', () => {
  test('held version unknown: nothing', () => {
    const x = world()
    x.handle({ type: 'emotes:ver', ver: 4 })
    expect(x.w.reads).toBe(0)
  })
  test('the same version: no request', () => {
    const x = world({ held: 4 })
    x.handle({ type: 'emotes:ver', ver: 4 })
    expect(x.w.reads).toBe(0)
  })
  test('zero and zero: no request', () => {
    const x = world({ held: 0 })
    x.handle({ type: 'emotes:ver', ver: 0 })
    expect(x.w.reads).toBe(0)
  })
  test('another version: one read', () => {
    const x = world({ held: 4 })
    x.handle({ type: 'emotes:ver', ver: 6 })
    expect(x.w.reads).toBe(1)
  })
  test('a frame that left the version out (unreadable): one read', () => {
    const x = world({ held: 4 })
    x.handle({ type: 'emotes:ver' })
    expect(x.w.reads).toBe(1)
  })
})

describe('a reconnect', () => {
  test('arms the fallback; emotes:ver cancels it', () => {
    const x = world({ held: 4 })
    x.authedOnce()
    x.handle({ type: 'authenticated', userId: 1 })
    const t = x.w.timers.at(-1)
    expect(t.ms).toBeGreaterThanOrEqual(2000)
    expect(t.ms).toBeLessThanOrEqual(10000)
    x.handle({ type: 'emotes:ver', ver: 4 })
    expect(t.dead).toBe(true)
    expect(x.w.reads).toBe(0)
  })
  test('no emotes:ver (an older server): one read, once', () => {
    const x = world({ held: null })
    x.authedOnce()
    x.handle({ type: 'authenticated', userId: 1 })
    x.w.timers.at(-1).fn()
    expect(x.w.reads).toBe(1)
  })
  test('the first authenticated of a worker arms nothing (startup read it)', () => {
    const x = world({ held: 4 })
    x.handle({ type: 'authenticated', userId: 1 })
    expect(x.w.timers).toEqual([])
  })
})

describe('the read keeps the version of the answer it applied', () => {
  test('/api/user/emotes `ver` becomes the held version, and only a number does', () => {
    const fetcher = src('background/02-auth-live.js')
    expect(fetcher).toContain('heldEmoteVer = Number.isSafeInteger(data.ver) ? data.ver : null')
  })
})

describe('the panel', () => {
  const PANEL = src('multichat/emotes.js')
  test('a name that left the list is applied like a right-click: rows invalidated, box chips read again', () => {
    const fn = PANEL.slice(
      PANEL.indexOf('function applyLeftOwnEmotes()'),
      PANEL.indexOf('// Read back what a restart keeps'),
    )
    expect(fn).toContain('invalidateRenderedForEmotes(left)')
    expect(fn).toContain('rereadInputChips()')
    expect(fn).toContain('dropPick(p, lawBox())')
    expect(fn).not.toContain('reprocessEmoteTextInPlace')
  })
})

beforeEach(() => {})
