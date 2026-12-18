// The panel keeps copies of the account's values (privacy switches, push kinds, the "loaded" note). They went on
// outliving a sign-out, so the next account saw the last one's as its own until its own answer landed (or for good
// when that answer failed). The real cookie listener runs here against a stub browser; the key list is read from the
// real tables, so a new switch is forgotten by nobody.
import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const SRC = bgSource()
const a = SRC.indexOf('browser.cookies.onChanged.addListener(')
const b = SRC.indexOf('\nconst API_URL', a)
const LISTENER = SRC.slice(a, b)
const tables = (() => {
  const from = SRC.indexOf('const PUSH_PREF_CACHE')
  const to = SRC.indexOf('async function pushPrefSet')
  const from2 = SRC.indexOf('const ACCOUNT_PREF_CACHE')
  const to2 = SRC.indexOf('async function accountPrefSet')
  return `${SRC.slice(from, to)}\n${SRC.slice(from2, to2)}`
})()

function run(change) {
  const events = []
  let listener
  const browser = {
    cookies: {
      onChanged: {
        addListener: (f) => {
          listener = f
        },
      },
    },
    storage: {
      local: {
        remove: async (k) => {
          events.push(['remove', k])
        },
        set: async (o) => {
          events.push(['set', o])
        },
      },
      session: { remove: () => {} },
    },
  }
  const noop = () => Promise.resolve()
  new Function(
    'browser',
    'events',
    'noop',
    `let authToken = 'tok', emoteInventory = [], blockedEmotes = new Set(), followedUsers = [], authFailedBlock = false, cwAccount = null
     let viewerShowSexual, viewerShowGore, viewerShowWeapon, viewerShowDrug, viewerShowHate
     const log = () => {}, noteSignedOut = () => {}, pushSignedOut = noop, pingIgnoresSignedOut = () => {}
     const broadcastToTabs = () => {}, storeToken = noop, fetchEmoteInventory = noop, fetchBlockedEmotes = noop
     const fetchFollowedUsers = noop, fetchUserInfo = noop, fetchViewerSettings = noop, connectWebSocket = noop
     const confirmPushIfOn = noop, refreshGoLive = noop
     const accountPrefsRefresh = async () => { events.push(['refresh']) }
     ${tables}
     ${LISTENER}`,
  )(browser, events, noop)
  listener(change)
  return new Promise((r) => setTimeout(() => r(events), 10))
}

describe("an account's cached values", () => {
  test('a sign-out removes the loaded note, the five privacy caches and the four push kinds', async () => {
    const events = await run({
      removed: true,
      cause: 'explicit',
      cookie: { name: 'auth', domain: 'heatsync.org', value: '' },
    })
    const removed = events.find((e) => e[0] === 'remove')[1]
    for (const k of [
      'hs_acct_loaded',
      'hs_public_cross_platform',
      'hs_hide_chatter_stats',
      'hs_hide_chat_logs',
      'hs_delist_channel_logs',
      'hs_own_name_alerts',
      'hs_push_mentions',
      'hs_push_dms',
      'hs_push_live',
      'hs_push_streamer',
    ])
      expect(removed).toContain(k)
    expect(removed).toContain('user_info') // what it always removed
    expect(removed).not.toContain('hs_push_on') // a lapse keeps the push switch (pushSignedOut decides)
  })
  test('a sign-in says "not loaded" before it asks for the account, never after', async () => {
    const events = await run({ removed: false, cookie: { name: 'auth', domain: 'heatsync.org', value: 'new' } })
    const flag = events.findIndex((e) => e[0] === 'set' && e[1].hs_acct_loaded === false)
    const refresh = events.findIndex((e) => e[0] === 'refresh')
    expect(flag).toBeGreaterThanOrEqual(0)
    expect(refresh).toBeGreaterThan(flag)
  })
})
