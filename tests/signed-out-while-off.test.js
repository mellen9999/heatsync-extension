// A sign-out made while the extension was switched off leaves no cookie event for it to hear. The site leaves `hs_out`
// (the time of the sign-out, nothing else) and the extension compares it with the last one it saw when it starts: a new
// one is a sign-out, and forgets the account's emotes as one pressed while it ran does. A lapse leaves no marker, so it
// keeps the list. The real functions run here against a stub browser.
import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const SRC = bgSource()
const a = SRC.indexOf('browser.cookies.onChanged.addListener(')
const b = SRC.indexOf('\nconst API_URL', a)
const REGION = SRC.slice(a, b)
const ACCOUNT = [{ name: 'KEKW', url: 'https://x/k.webp', hash: 'a' }]

function mk({ marker, seen, auth = null } = {}) {
  const ev = { removed: [], rebuilt: [], told: [], stored: seen === undefined ? {} : { hs_out_seen: seen } }
  let listener
  const browser = {
    cookies: {
      onChanged: { addListener: (f) => (listener = f) },
      get: async ({ name }) =>
        name === 'hs_out' && marker ? { value: marker } : name === 'auth' && auth ? { value: auth } : null,
    },
    storage: {
      local: {
        get: async (k) => ({ [k]: ev.stored[k] }),
        set: async (o) => Object.assign(ev.stored, o),
        remove: async (k) => {
          ev.removed.push(k)
        },
      },
      session: { remove: () => {} },
    },
  }
  const noop = () => Promise.resolve()
  const make = new Function(
    'browser',
    'ev',
    'noop',
    `let authToken = null, emoteInventory = ev.inv, blockedEmotes = new Set(), followedUsers = [], authFailedBlock = false, cwAccount = null
     let viewerShowSexual, viewerShowGore, viewerShowWeapon, viewerShowDrug, viewerShowHate
     const log = () => {}, pushSignedOut = noop, pingIgnoresSignedOut = () => {}, accountCacheKeys = () => []
     const broadcastToTabs = (m) => ev.told.push(m), storeToken = noop, fetchEmoteInventory = noop, fetchBlockedEmotes = noop
     const fetchFollowedUsers = noop, fetchUserInfo = noop, fetchViewerSettings = noop, connectWebSocket = noop
     const confirmPushIfOn = noop, refreshGoLive = noop, accountPrefsRefresh = noop
     const elRebuild = async (x) => { ev.rebuilt.push(x) }
     ${REGION}
     return { check: checkSignOutWhileOff, inv: () => emoteInventory }`,
  )
  ev.inv = [...ACCOUNT]
  const api = make(browser, ev, noop)
  return { ev, api, fire: (c) => listener(c) }
}

describe('a sign-out made while the extension was off', () => {
  test('a marker newer than the last one seen forgets the account like a sign-out does', async () => {
    const t = mk({ marker: '200', seen: '100' })
    await t.api.check()
    expect(t.api.inv()).toEqual([])
    expect(t.ev.rebuilt).toEqual([[]])
    const removed = t.ev.removed.flat()
    for (const k of [
      'emote_inventory',
      'emote_favorites',
      'emote_favorites_unsent',
      'emote_favorites_owner',
      'auth_token_encrypted',
      'user_info',
    ])
      expect(removed).toContain(k)
    expect(t.ev.stored.hs_out_seen).toBe('200')
    expect(t.ev.told).toEqual([{ type: 'auth_changed', loggedIn: false }])
  })
  test('the same marker again changes nothing (a restart is not a sign-out)', async () => {
    const t = mk({ marker: '200', seen: '200' })
    await t.api.check()
    expect(t.api.inv()).toEqual(ACCOUNT)
    expect(t.ev.rebuilt).toEqual([])
    expect(t.ev.removed).toEqual([])
  })
  test('a lapse leaves no marker: the list stays drawn', async () => {
    const t = mk({ marker: undefined, seen: '100' })
    await t.api.check()
    expect(t.api.inv()).toEqual(ACCOUNT)
    expect(t.ev.removed).toEqual([])
    expect(t.ev.rebuilt).toEqual([])
  })
  test('the first run that has never seen a marker only notes it (nothing says when that sign-out was)', async () => {
    const t = mk({ marker: '200', seen: undefined })
    await t.api.check()
    expect(t.api.inv()).toEqual(ACCOUNT)
    expect(t.ev.stored.hs_out_seen).toBe('200')
    expect(t.ev.removed).toEqual([])
  })
  test('a sign-out seen while running is noted, so the next start does not clear twice', () => {
    const t = mk({ seen: '100' })
    t.fire({ removed: false, cookie: { name: 'hs_out', domain: 'heatsync.org', value: '300' } })
    expect(t.ev.stored.hs_out_seen).toBe('300')
    expect(t.ev.removed).toEqual([])
  })
})

describe('where it runs', () => {
  test('at start, after the warm cache is read and before anything is fetched', () => {
    const init = SRC.slice(SRC.indexOf('async function initialize()'))
    const warm = init.indexOf('emoteInventory = stored.emote_inventory')
    const check = init.indexOf('await checkSignOutWhileOff()')
    const fetch = init.indexOf('fetchEmoteInventory()')
    expect(warm).toBeGreaterThan(0)
    expect(check).toBeGreaterThan(warm)
    expect(fetch).toBeGreaterThan(check)
  })
})
