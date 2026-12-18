/**
 * What push may tell you about (the site's "notify me for"): four switches kept on the account, PUT
 * /api/push/preferences { mentions_enabled | dms_enabled | going_live_enabled | streamer_events_enabled }.
 * The background's real pushPrefSet / refreshGoLive run with stubbed globals; the settings rows are held to the
 * same four names.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { SETTINGS } from '../src/lib/settings-schema.js'
import { t } from './en-t.js'

const BG = readFileSync(join(import.meta.dir, '..', 'src', 'background', '08-diag-push.js'), 'utf8')
const MSG = readFileSync(join(import.meta.dir, '..', 'src', 'background', '07-handle-message.js'), 'utf8')
const SETTINGS_JS = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-settings.js'), 'utf8')
const carve = (from, to) => BG.slice(BG.indexOf(from), BG.indexOf(to, BG.indexOf(from)))
const CODE = `${carve('const PUSH_PREF_CACHE', 'async function goLiveSetMode(')}\n${carve('// Copy the account', '// what push may tell you about')}`

function load({ token = 'tok', api = async () => ({}) } = {}) {
  const calls = []
  const store = {}
  const g = {
    authToken: token,
    getAuthCookie: async () => null,
    goLiveApi: async (...a) => {
      calls.push(a.slice(1))
      return api(...a)
    },
    goLiveKeysOf: () => [],
    browser: { storage: { local: { set: async (o) => Object.assign(store, o) } } },
    log: () => {},
  }
  const fns = new Function(...Object.keys(g), `${CODE}\nreturn { pushPrefSet, refreshGoLive, PUSH_PREF_CACHE }`)(
    ...Object.values(g),
  )
  return { ...fns, calls, store }
}

describe('saving a switch', () => {
  test('the account is told, then the cache', async () => {
    const a = load()
    expect(await a.pushPrefSet('mentions_enabled', false)).toEqual({ ok: true })
    expect(a.calls).toEqual([['PUT', '/api/push/preferences', { mentions_enabled: false }]])
    expect(a.store).toEqual({ hs_push_mentions: false })
  })
  test('only the four names go up', async () => {
    const a = load()
    for (const bad of ['going_live_mode', 'is_admin', '__proto__', 'constructor', 'toString', '', null, 5])
      expect(await a.pushPrefSet(bad, true)).toEqual({ ok: false, error: 'bad_key' })
    expect(a.calls).toEqual([])
    expect(a.store).toEqual({})
  })
  test('no login: asks for one and sends nothing', async () => {
    const a = load({ token: null })
    expect(await a.pushPrefSet('dms_enabled', true)).toEqual({ ok: false, error: 'auth_required' })
    expect(a.calls).toEqual([])
  })
  test('a refusal changes nothing in the cache', async () => {
    const a = load({
      api: async () => {
        throw new Error('PUT /api/push/preferences 500')
      },
    })
    expect(await a.pushPrefSet('dms_enabled', false)).toEqual({ ok: false, error: 'save_failed' })
    expect(a.store).toEqual({})
  })
})

describe('the account is the truth', () => {
  test('a refresh copies real booleans into the cache and nothing else', async () => {
    const a = load({
      api: async (_t, _m, path) =>
        path === '/api/push/preferences'
          ? { mentions_enabled: false, dms_enabled: 'yes', going_live_enabled: true, going_live_mode: 'picked' }
          : { picks: [] },
    })
    await a.refreshGoLive('tok')
    expect(a.store).toEqual({
      hs_push_mentions: false,
      hs_push_live: true,
      hs_golive_mode: 'picked',
      hs_golive_picks: [],
    })
  })
})

describe('the settings rows', () => {
  const rows = SETTINGS.filter((d) => d.apply === 'pushPref')
  test('four rows, one per name the background takes, each caching to the key the background writes', () => {
    const map = load().PUSH_PREF_CACHE
    expect(rows.map((d) => d.pushKey).sort()).toEqual(Object.keys(map).sort())
    for (const d of rows) expect(d.key).toBe(map[d.pushKey])
  })
  test('they show only with push on, and only where there is push', () => {
    for (const d of rows) {
      expect(d.dependsOn).toEqual({ key: 'hs_push_on' })
      expect(d.chromeOnly).toBe(true)
      expect(d.scope).toBe('local')
    }
  })
  test("the defaults are the account's own (mentions, dms, going live on; your own channel off)", () => {
    expect(Object.fromEntries(rows.map((d) => [d.pushKey, d.default]))).toEqual({
      mentions_enabled: true,
      dms_enabled: true,
      going_live_enabled: true,
      streamer_events_enabled: false,
    })
  })
  test('a click is carried to the background as push_pref, which calls pushPrefSet', () => {
    expect(SETTINGS_JS).toContain("{ type: 'push_pref', key: def.pushKey, on: v === true }")
    expect(MSG).toContain("message.type === 'push_pref'")
    expect(MSG).toContain('pushPrefSet(message.key, message.on === true)')
  })
})

// the "send a test notification" button: the site's own test (POST /api/push/test), after the push switch
describe('the test button', () => {
  const UI = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'account-rows-ui.js'), 'utf8')
  const PART = UI.slice(UI.indexOf('function pushTestRow('))
  const row = SETTINGS.find((d) => d.key === 'hs_push_test')

  function rig({ token = 'tok', answer = () => ({ ok: true, data: { success: true } }) } = {}) {
    const calls = []
    const toasts = []
    const win = new Window()
    const g = {
      t,
      escapeHtml: (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
      _setLabel: (d) => t(d.labelKey),
      _setTip: (d) => t(d.tipKey),
      FR_BTN: 'x:y',
      hsAuthToken: token,
      hsNeedsAccountToast: () => toasts.push('needs account'),
      hsNeedsAccount: (r) => {
        if (r?.status !== 401) return false
        toasts.push('needs account')
        return true
      },
      apiFetch: async (path, o) => {
        calls.push([path, o?.method])
        return answer()
      },
    }
    const api = new Function(...Object.keys(g), `${PART}\nreturn { pushTestRow, pushTestClick }`)(...Object.values(g))
    const host = win.document.createElement('div')
    host.innerHTML = api.pushTestRow(row).html
    return {
      ...api,
      calls,
      toasts,
      host,
      btn: host.querySelector('[data-push-test]'),
      status: host.querySelector('[data-push-test-status]'),
    }
  }

  test('a row that only shows with push on, in chrome, and is not reset with the device', () => {
    expect(row.dependsOn).toEqual({ key: 'hs_push_on' })
    expect(row.chromeOnly).toBe(true)
    expect(row.noReset).toBe(true)
    expect(row.control).toBe('custom')
  })
  test('the row says what happens, in words, before the click', () => {
    const a = rig()
    expect(a.host.textContent).toContain(t('mc_set_push_test_tip'))
    expect(a.btn.textContent).toBe('send a test notification')
  })
  test('a click is one POST /api/push/test and says "test sent"; nothing else is asked', async () => {
    const a = rig()
    await a.pushTestClick(a.btn)
    expect(a.calls).toEqual([['/api/push/test', 'POST']])
    expect(a.status.textContent).toBe('test sent')
    expect(a.btn.disabled).toBe(false)
  })
  test('a refusal says "test failed"; a thrown read too; a 401 asks for an account', async () => {
    const a = rig({ answer: () => ({ ok: false, status: 400, error: 'push notifications not configured' }) })
    await a.pushTestClick(a.btn)
    expect(a.status.textContent).toBe('test failed')
    const b = rig({
      answer: () => {
        throw new Error('x')
      },
    })
    await b.pushTestClick(b.btn)
    expect(b.status.textContent).toBe('test failed')
    const c = rig({ answer: () => ({ ok: false, status: 401 }) })
    await c.pushTestClick(c.btn)
    expect(c.toasts).toEqual(['needs account'])
    expect(c.status.textContent).toBe('')
  })
  test('signed out: the needs-an-account line, no request', async () => {
    const a = rig({ token: false })
    await a.pushTestClick(a.btn)
    expect(a.calls).toEqual([])
    expect(a.toasts).toEqual(['needs account'])
  })
  test('wired: settings-ui draws it for its key and routes the click', () => {
    const ui = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'settings-ui.js'), 'utf8')
    expect(ui).toContain("if (def.key === 'hs_push_test') rows.push(pushTestRow(def))")
    expect(ui).toContain("e.target.closest('[data-push-test]')")
    expect(ui).toContain('pushTestClick(ptEl)')
  })
})
