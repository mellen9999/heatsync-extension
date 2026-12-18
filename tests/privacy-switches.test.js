/**
 * The account's four privacy switches (the site's settings › safety › privacy): public cross-platform id, hide
 * chat-wrapped stats, hide lines from public logs, delist channel logs. Kept on the account by
 * PUT /api/settings { patches } (PATCH /api/user/settings drops them). (five with the said-your-name switch, ownNameAlerts, in the same PUT). The background's real accountPrefSet /
 * accountPrefsRefresh run with stubbed globals; the rows are held to the same four names.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SETTINGS } from '../src/lib/settings-schema.js'
import { t } from './en-t.js'

const SRC = join(import.meta.dir, '..', 'src')
const BG = readFileSync(join(SRC, 'background', '08-diag-push.js'), 'utf8')
const MSG = readFileSync(join(SRC, 'background', '07-handle-message.js'), 'utf8')
const AUTH = readFileSync(join(SRC, 'background', '02-auth-live.js'), 'utf8')
const ROWS_UI = readFileSync(join(SRC, 'multichat', 'account-rows-ui.js'), 'utf8')
const SETTINGS_UI = readFileSync(join(SRC, 'multichat', 'settings-ui.js'), 'utf8')
const SETTINGS_JS = readFileSync(join(SRC, 'multichat', 'main-settings.js'), 'utf8')
const CODE = BG.slice(BG.indexOf('const ACCOUNT_PREF_CACHE'), BG.indexOf('async function goLiveSetMode('))

function load({ token = 'tok', api = async () => ({ ok: true, ts: 1 }), session = {}, local = {} } = {}) {
  const calls = []
  const store = { ...local }
  const g = {
    authToken: token,
    getAuthCookie: async () => null,
    goLiveApi: async (...a) => {
      calls.push(a.slice(1))
      return api(...a)
    },
    browser: {
      storage: {
        local: { set: async (o) => Object.assign(store, o), get: async (k) => ({ [k]: store[k] }) },
        session: { set: async (o) => Object.assign(session, o), get: async (k) => ({ [k]: session[k] }) },
      },
    },
    log: () => {},
  }
  const fns = new Function(
    ...Object.keys(g),
    `${CODE}\nreturn { accountPrefSet, accountPrefsRefresh, accountPrefsRefreshIfStale, ACCOUNT_PREF_CACHE }`,
  )(...Object.values(g))
  return { ...fns, calls, store, session }
}

describe('saving a switch', () => {
  test('the account is told through PUT /api/settings, then the cache', async () => {
    const a = load()
    expect(await a.accountPrefSet('hide_chat_logs', true)).toEqual({ ok: true })
    expect(a.calls).toEqual([['PUT', '/api/settings', { patches: { hide_chat_logs: true } }]])
    expect(a.store).toEqual({ hs_hide_chat_logs: true })
  })
  test('only the four names go up', async () => {
    const a = load()
    for (const bad of ['is_admin', 'show_heat', '__proto__', 'constructor', 'toString', '', null, 5])
      expect(await a.accountPrefSet(bad, true)).toEqual({ ok: false, error: 'bad_key' })
    expect(a.calls).toEqual([])
  })
  test('no login: asks for one and sends nothing', async () => {
    const a = load({ token: null })
    expect(await a.accountPrefSet('delist_channel_logs', true)).toEqual({ ok: false, error: 'auth_required' })
    expect(a.calls).toEqual([])
  })
  test('an answer with no time stamp was not stored: the cache stays', async () => {
    const a = load({ api: async () => ({ ok: true }) })
    expect(await a.accountPrefSet('hide_chatter_stats', true)).toEqual({ ok: false, error: 'save_failed' })
    expect(a.store).toEqual({})
  })
  test('a refusal changes nothing in the cache', async () => {
    const a = load({
      api: async () => {
        throw new Error('PUT /api/settings 500')
      },
    })
    expect(await a.accountPrefSet('public_cross_platform', true)).toEqual({ ok: false, error: 'save_failed' })
    expect(a.store).toEqual({})
  })
})

describe('the account is the truth', () => {
  test('an answer with no settings is not "loaded": the rows keep saying so', async () => {
    const a = load({ api: async () => ({}) })
    await expect(a.accountPrefsRefresh('tok')).rejects.toThrow()
    expect(a.store).toEqual({})
  })
  test('a refresh copies true as true and anything else as off', async () => {
    const a = load({
      api: async () => ({ settings: { hide_chat_logs: true, hide_chatter_stats: 'yes', show_heat: true } }),
    })
    await a.accountPrefsRefresh('tok')
    expect(a.store).toEqual({
      hs_public_cross_platform: false,
      hs_hide_chatter_stats: false,
      hs_hide_chat_logs: true,
      hs_delist_channel_logs: false,
      hs_own_name_alerts: true,
      hs_acct_loaded: true,
    })
    expect(a.calls).toEqual([['GET', '/api/settings']])
  })
  test('the one default-on switch stays on unless the account says off', async () => {
    const on = load({ api: async () => ({ settings: {} }) })
    await on.accountPrefsRefresh('tok')
    expect(on.store.hs_own_name_alerts).toBe(true)
    const off = load({ api: async () => ({ settings: { ownNameAlerts: false } }) })
    await off.accountPrefsRefresh('tok')
    expect(off.store.hs_own_name_alerts).toBe(false)
  })
  test('no token: nothing is asked', async () => {
    const a = load()
    await a.accountPrefsRefresh(null)
    expect(a.calls).toEqual([])
  })
  test('a worker start reads the settings once, then not again for an hour; a sign-in always reads', async () => {
    const answer = async () => ({ settings: { hide_chat_logs: true } })
    const a = load({ api: answer })
    const realNow = Date.now
    try {
      Date.now = () => 10_000_000
      await a.accountPrefsRefreshIfStale('tok') // never read: read
      expect(a.calls.length).toBe(1)
      Date.now = () => 10_000_000 + 59 * 60_000
      await a.accountPrefsRefreshIfStale('tok') // the worker woke again: nothing asked
      await a.accountPrefsRefreshIfStale('tok')
      expect(a.calls.length).toBe(1)
      await a.accountPrefsRefresh('tok') // a sign-in is not this path: it reads
      expect(a.calls.length).toBe(2)
      Date.now = () => 10_000_000 + 59 * 60_000 + 61 * 60_000
      await a.accountPrefsRefreshIfStale('tok') // an hour on
      expect(a.calls.length).toBe(3)
    } finally {
      Date.now = realNow
    }
  })
  test('a stamp with the values not loaded, or no stamp (a new browser session, a sign-out), reads', async () => {
    const stamp = { hs_acct_read_at: Date.now() }
    const unloaded = load({
      api: async () => ({ settings: {} }),
      session: { ...stamp },
      local: { hs_acct_loaded: false },
    })
    await unloaded.accountPrefsRefreshIfStale('tok')
    expect(unloaded.calls.length).toBe(1)
    const fresh = load({ api: async () => ({ settings: {} }), session: { ...stamp }, local: { hs_acct_loaded: true } })
    await fresh.accountPrefsRefreshIfStale('tok')
    expect(fresh.calls.length).toBe(0)
    const gone = load({ api: async () => ({ settings: {} }), local: { hs_acct_loaded: true } })
    await gone.accountPrefsRefreshIfStale('tok')
    expect(gone.calls.length).toBe(1)
    await gone.accountPrefsRefreshIfStale(null)
    expect(gone.calls.length).toBe(1)
  })
  test('it runs at sign-in (always), at start (when stale), and a sign-out takes the stamp', () => {
    expect(AUTH).toContain('accountPrefsRefresh(c.value)')
    expect(BG).toContain('accountPrefsRefreshIfStale(authToken)')
    expect(AUTH).toContain("storage.session?.remove?.('hs_acct_read_at')")
  })
})

describe('what the panel says when the account is not there (the site shows one line, not rows)', () => {
  const note = (token, loaded) =>
    new Function('t', 'escapeHtml', 'hsAuthToken', 'getSetting', `${ROWS_UI}\nreturn acctNoteRows`)(
      t,
      (x) => String(x),
      token,
      (k) => (k === 'hs_acct_loaded' ? loaded : undefined),
    )
  const first = SETTINGS.find((d) => d.accountFirst)
  const other = SETTINGS.find((d) => d.account && !d.accountFirst)
  const plain = SETTINGS.find((d) => !d.account)
  test('signed out: the first row is the one line "needs a heatsync account", the others draw nothing', () => {
    const f = note(false, true)
    const out = f(first)
    expect(out.length).toBe(1)
    expect(out[0].html).toContain(t('mc_set_priv_login'))
    expect(out[0].html).toContain('log in at heatsync.org')
    expect(f(other)).toEqual([])
  })
  test('signed in but the account was not read: "couldn\'t load", never rows that show defaults as the account\'s', () => {
    const f = note('tok', false)
    expect(f(first)[0].html).toContain(t('mc_set_priv_unloaded'))
    expect(f(other)).toEqual([])
  })
  test('signed in and read: the rows draw as they are', () => {
    const f = note('tok', true)
    expect(f(first)).toBeNull()
    expect(f(other)).toBeNull()
  })
  test("a row that is not the account's is never touched", () => {
    expect(note(false, false)(plain)).toBeNull()
  })
  test('settings-ui asks first for every row, and the module is in the bundle before it', () => {
    expect(SETTINGS_UI).toMatch(
      /function _rowsForDef\(def\) \{\n {2}var rows = \[\]\n {2}var note = acctNoteRows\(def\)/,
    )
    const build = readFileSync(join(import.meta.dir, '..', 'build.js'), 'utf8')
    expect(build.indexOf("'account-rows-ui.js'")).toBeGreaterThan(0)
    expect(build.indexOf("'account-rows-ui.js'")).toBeLessThan(build.indexOf("'settings-ui.js'"))
  })
})

describe('the settings rows', () => {
  const rows = SETTINGS.filter((d) => d.apply === 'accountPref')
  test('five rows, one per name the background takes, each caching to the key the background writes', () => {
    const map = load().ACCOUNT_PREF_CACHE
    expect(rows.map((d) => d.accountKey).sort()).toEqual(Object.keys(map).sort())
    for (const d of rows) expect(d.key).toBe(map[d.accountKey])
  })
  test('four are off by default; the said-your-name switch is on, as the site has it', () => {
    for (const d of rows) {
      expect(d.default).toBe(d.accountKey === 'ownNameAlerts')
      expect(d.account).toBe(true)
      expect(d.scope).toBe('local')
      expect(d.control).toBe('pill')
    }
  })
  test('the first row carries the line, and the account rows are not reset with the device', () => {
    expect(rows.filter((d) => d.accountFirst).map((d) => d.key)).toEqual(['hs_public_cross_platform'])
    for (const d of rows) expect(d.noReset).toBe(true)
  })
  test('a click is carried to the background as acct_pref, which calls accountPrefSet', () => {
    expect(SETTINGS_JS).toContain("{ type: 'acct_pref', key: def.accountKey, on: v === true }")
    expect(MSG).toContain("message.type === 'acct_pref'")
    expect(MSG).toContain('accountPrefSet(message.key, message.on === true)')
  })
})
