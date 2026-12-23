// A lapsed heatsync login (cookie expired or evicted, token refused) hides nothing: the account's list stays drawn
// from the copy the device holds. Only pressing sign out clears it (a shared computer must not hand it on).
// No popup says anything about it either. The real listener / poll run here against stubs.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { bgSource } from './bg-src.js'

const SRC = bgSource()
const slice = (from, to) => {
  const a = SRC.indexOf(from)
  const b = SRC.indexOf(to, a)
  if (a === -1 || b === -1) throw new Error(`markers missing: ${from}`)
  return SRC.slice(a, b)
}
const LISTENER = slice('browser.cookies.onChanged.addListener(', '\nconst API_URL')
const POLL = slice('function fetchEmoteInventory(', '// Fetch blocked emotes')
const ACCOUNT = [{ name: 'KEKW', url: 'https://x/k.webp', hash: 'a' }]

function removal(cause) {
  const state = { removed: null, rebuilt: [], told: [] }
  let listener
  const browser = {
    cookies: { onChanged: { addListener: (f) => (listener = f) } },
    storage: {
      local: {
        remove: async (k) => {
          state.removed = k
        },
        set: async () => {},
      },
      session: { remove: () => {} },
    },
  }
  const noop = () => Promise.resolve()
  const run = new Function(
    'browser',
    'state',
    'noop',
    `let authToken = 'tok', emoteInventory = state.inv, blockedEmotes = new Set(), followedUsers = [], authFailedBlock = false, cwAccount = null
     let viewerShowSexual, viewerShowGore, viewerShowWeapon, viewerShowDrug, viewerShowHate
     const log = () => {}, pushSignedOut = noop, pingIgnoresSignedOut = () => {}, accountCacheKeys = () => []
     const broadcastToTabs = (m) => state.told.push(m), storeToken = noop, fetchEmoteInventory = noop, fetchBlockedEmotes = noop
     const fetchFollowedUsers = noop, fetchUserInfo = noop, fetchViewerSettings = noop, connectWebSocket = noop
     const confirmPushIfOn = noop, refreshGoLive = noop, accountPrefsRefresh = noop
     const elRebuild = async (a) => { state.rebuilt.push(a) }
     ${LISTENER}
     return () => emoteInventory`,
  )
  state.inv = [...ACCOUNT]
  const inv = run(browser, state, noop)
  listener({ removed: true, cause, cookie: { name: 'auth', domain: 'heatsync.org', value: '' } })
  return new Promise((r) => setTimeout(() => r({ ...state, inventory: inv() }), 10))
}

describe('the auth cookie going away', () => {
  test.each(['expired', 'evicted', 'expired_overwrite'])('a lapse (%s) keeps the list drawn', async (cause) => {
    const s = await removal(cause)
    expect(s.inventory).toEqual(ACCOUNT)
    expect(s.rebuilt).toEqual([])
    for (const k of ['emote_inventory', 'emote_favorites', 'emote_favorites_unsent', 'emote_favorites_owner'])
      expect(s.removed).not.toContain(k)
    // the token itself is gone, and the pages hear it (account actions say "sign in" where they happen)
    expect(s.removed).toContain('auth_token_encrypted')
    expect(s.told).toEqual([{ type: 'auth_changed', loggedIn: false }])
  })
  test('pressing sign out clears the account list and its device copy', async () => {
    const s = await removal('explicit')
    expect(s.inventory).toEqual([])
    expect(s.rebuilt).toEqual([[]])
    for (const k of ['emote_inventory', 'emote_favorites', 'emote_favorites_unsent', 'emote_favorites_owner'])
      expect(s.removed).toContain(k)
  })
})

function poll(responses) {
  const state = { rebuilt: [], told: [], inv: [...ACCOUNT] }
  const make = new Function(
    'state',
    'getAuthCookie',
    'fetchWithTimeout',
    `let lastInventoryFetch = 0, inventoryFetchPromise = null, authConsecutiveFails = 0, inventoryFetchOK = true
     let emoteInventory = state.inv, lastBroadcastWasEmpty = false
     const log = () => {}, API_URL = 'https://x', withNsfwParam = (u) => u, absUrl = (u) => u, emoteAddedAtMs = () => 0
     const sanitizeEmoteList = (l) => l, elItems = async () => [], noteSignedIn = () => {}
     const noteSignedOut = async () => { state.told.push('notice') }
     const broadcastToTabs = (m) => state.told.push(m)
     const elRebuild = async (a) => { state.rebuilt.push(a) }
     ${POLL}
     return { run: async () => { lastInventoryFetch = 0; await fetchEmoteInventory() }, inv: () => emoteInventory }`,
  )
  return { state, ...make(state, responses.token, responses.fetch) }
}

describe('the inventory poll with no usable login', () => {
  test('no token, again and again: the list stays', async () => {
    const p = poll({ token: async () => null, fetch: async () => ({}) })
    for (let i = 0; i < 4; i++) await p.run()
    expect(p.inv()).toEqual(ACCOUNT)
    expect(p.state.rebuilt.some((a) => Array.isArray(a))).toBe(false) // the device list may go on beside it, never in its place
    expect(p.state.told).toEqual([])
  })
  test('a refused token (401, then 403): the list stays', async () => {
    let n = 0
    const p = poll({
      token: async () => 'tok',
      fetch: async () => ({ ok: false, status: n++ ? 403 : 401, body: { cancel() {} } }),
    })
    for (let i = 0; i < 4; i++) await p.run()
    expect(p.inv()).toEqual(ACCOUNT)
    expect(p.state.rebuilt.some((a) => Array.isArray(a))).toBe(false) // the device list may go on beside it, never in its place
    expect(p.state.told).toEqual([])
  })
})

describe('no popup about being signed out', () => {
  test('the background has no notice, no flag behind it', () => {
    for (const s of ['signed_out_notice', 'noteSignedOut', 'noteSignedIn', 'signedOutNoticeDue', 'hs_was_signed_in'])
      expect(SRC.includes(s)).toBe(false)
  })
  test('the panel has no such toast type and no words for it', () => {
    const page = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
    expect(page('../src/multichat/notifs.js')).not.toContain("'signed-out'")
    expect(page('../src/multichat/main-storage.js')).not.toContain('signed_out_notice')
    for (const l of ['en', 'de', 'ja']) {
      const m = JSON.parse(page(`../src/_locales/${l}/messages.json`))
      expect(m.mc_signed_out_notice).toBeUndefined()
      expect(m.mc_signed_out_action).toBeUndefined()
    }
  })
})

describe('a week of use keeps the login', () => {
  function mk({ now = 1e12, stored = {} } = {}) {
    const BLOCK = slice('const LOGIN_RENEW_EVERY_MS', '\n}\n')
    const calls = []
    const env = { now, stored: { ...stored } }
    const make = new Function(
      'env',
      'calls',
      `const log = () => {}, API_URL = 'https://x', Date = { now: () => env.now }
       const browser = { storage: { local: { get: async () => ({ ...env.stored }), set: async (o) => Object.assign(env.stored, o) } } }
       const fetchWithTimeout = async (u, o) => { calls.push([u, o]); return { ok: true, status: 200, body: { cancel() {} } } }
       const getAuthCookie = async () => 'tok'
       ${BLOCK}
       }
       return renewLogin`,
    )
    return { renew: make(env, calls), calls, env }
  }
  test('asks the site to extend the login (credentials sent, so its new cookie lands) at most every 6 hours', async () => {
    const t = mk()
    await t.renew()
    await t.renew()
    expect(t.calls.length).toBe(1)
    expect(t.calls[0][0]).toBe('https://x/api/auth/check')
    expect(t.calls[0][1].credentials).toBe('include')
    t.env.now += 6 * 3600e3 + 1
    await t.renew()
    expect(t.calls.length).toBe(2)
  })
  test('is asked from the same place the identity is read', () => {
    expect(slice('async function fetchUserInfo(', '\n}\n')).toContain('renewLogin()')
  })
})
