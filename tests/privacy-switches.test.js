/**
 * The account's four privacy switches (the site's settings › safety › privacy): public cross-platform id, hide
 * chat-wrapped stats, hide lines from public logs, delist channel logs. Kept on the account by
 * PUT /api/settings { patches } (PATCH /api/user/settings drops them). (five with the said-your-name switch, ownNameAlerts, in the same PUT). The background's real accountPrefSet /
 * accountPrefsRefresh run with stubbed globals; the rows are held to the same four names.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SETTINGS, settingShowsOnHost } from '../src/lib/settings-schema.js'

const SRC = join(import.meta.dir, '..', 'src')
const BG = readFileSync(join(SRC, 'background', '08-diag-push.js'), 'utf8')
const MSG = readFileSync(join(SRC, 'background', '07-handle-message.js'), 'utf8')
const AUTH = readFileSync(join(SRC, 'background', '02-auth-live.js'), 'utf8')
const SETTINGS_JS = readFileSync(join(SRC, 'multichat', 'main-settings.js'), 'utf8')
const CODE = BG.slice(BG.indexOf('const ACCOUNT_PREF_CACHE'), BG.indexOf('async function goLiveSetMode('))

function load({ token = 'tok', api = async () => ({ ok: true, ts: 1 }) } = {}) {
  const calls = []
  const store = {}
  const g = {
    authToken: token,
    getAuthCookie: async () => null,
    goLiveApi: async (...a) => {
      calls.push(a.slice(1))
      return api(...a)
    },
    browser: { storage: { local: { set: async (o) => Object.assign(store, o) } } },
    log: () => {},
  }
  const fns = new Function(
    ...Object.keys(g),
    `${CODE}\nreturn { accountPrefSet, accountPrefsRefresh, ACCOUNT_PREF_CACHE }`,
  )(...Object.values(g))
  return { ...fns, calls, store }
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
  test('it runs at sign-in and at start', () => {
    expect(AUTH).toContain('accountPrefsRefresh(c.value)')
    expect(BG).toContain('accountPrefsRefresh(authToken)')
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
  test('signed out they are not drawn; signed in, or when unknown, they are', () => {
    for (const d of rows) {
      expect(settingShowsOnHost(d, undefined, true)).toBe(false)
      expect(settingShowsOnHost(d, undefined, false)).toBe(true)
      expect(settingShowsOnHost(d)).toBe(true)
    }
  })
  test('a click is carried to the background as acct_pref, which calls accountPrefSet', () => {
    expect(SETTINGS_JS).toContain("{ type: 'acct_pref', key: def.accountKey, on: v === true }")
    expect(MSG).toContain("message.type === 'acct_pref'")
    expect(MSG).toContain('accountPrefSet(message.key, message.on === true)')
  })
})
