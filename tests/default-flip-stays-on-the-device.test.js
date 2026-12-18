import { expect, test } from 'bun:test'
import { SETTINGS, coerceSettingValue, validateSettingValue } from '../src/lib/settings-schema.js'
import { mainSource } from './main-src.js'

/**
 * A one-shot default flip (zebraOff_v1, tabCounterOff_v1, wysiwygDefaultOn_v1) forces a setting's new default on an install
 * that has not run it yet. It used to send that default to the account like a choice: an install that was already signed in
 * at its first page load put its default over what the person had set on the account, and since the website's twin of
 * each of these is bridged, over the website's too. Now the flip stays on the device: the account's own value comes down
 * with the boot seed, and only the guard that says the flip ran goes up.
 * loadAllSettings, saveUiSetting and flushUiSettings run for real.
 */
const MAIN = mainSource()
const ls = MAIN.indexOf('async function loadAllSettings() {')
const le = MAIN.indexOf('\n}\n', ls) + 3
const ss = MAIN.indexOf('function saveUiSetting(key, value) {')
const se = MAIN.indexOf('let _largeWsPatchTimer = null', ss)
if (ls < 0 || le < ls || ss < 0 || se < 0) throw new Error('carve: loadAllSettings or saveUiSetting moved')

function boot(stored) {
  const sent = []
  const written = []
  const api = new Function(
    'SETTINGS',
    'validateSettingValue',
    'coerceSettingValue',
    'sent',
    'written',
    'stored',
    `let _pendingSettings = null, _settingsSaveTimer = null, _settingsHydrated = false
     const cleanup = { setTimeout: () => 1, clearTimeout: () => {} }
     const UI_SYNC_BLOCKLIST = new Set(), OVERFLOW_MIRROR_KEYS = {}, DEVICE_LOCAL_KEYS = new Set(), _LAYOUT_MIRROR_KEYS = new Set()
     const isLargeKeySyncEligible = () => false, estimateSettingSize = () => 0, LARGE_KEY_SYNC_MAX = 32768
     const invalidateUiOverflowCache = () => {}, invalidateUiSettingsCache = () => {}
     const _mirrorLayoutToLS = () => {}, warn = () => {}, showToast = () => {}, t = (k) => k
     const browser = { storage: { local: { get: async () => ({}), set: async () => {} }, sync: { getBytesInUse: async () => 10 } } }
     const safeSendMessage = async (m) => { sent.push(m); return { ok: true } }
     const writeUiSettings = async (p) => { written.push(p); return true }
     const cachedUiSettings = async () => ({ ui_settings: stored })
     const cachedUiOverflow = async () => ({})
     const _settingsCache = {}, _bootVals = {}, _APPLIERS = {}
     const _bridgeFor = () => null, getSetting = () => undefined
     const streamerLost = () => {}, streamerApply = () => {}, streamerRetry = () => {}
     const localStorage = { getItem: () => null, removeItem: () => {} }
     ${MAIN.slice(ss, se)}let _largeWsPatchTimer = null
     ${MAIN.slice(ls, le)}
     return { loadAllSettings, flushUiSettings, saveUiSetting, cache: _settingsCache }`,
  )(SETTINGS, validateSettingValue, coerceSettingValue, sent, written, stored)
  return { api, sent, written }
}

const FLIPS = SETTINGS.filter((d) => d.migrate).map((d) => d.key)

test('the flips the registry has are the ones this test knows (a new one must be named here)', () => {
  expect(FLIPS.sort()).toEqual(['tabCounter', 'wysiwygEnabled', 'zebra'])
})

test('a fresh install forces each default on the device and sends the account only the guards', async () => {
  const { api, sent, written } = boot({})
  await api.loadAllSettings()
  api.flushUiSettings(true)
  for (const k of FLIPS) expect(api.cache[k], k).toBe(SETTINGS.find((d) => d.key === k).default)
  const stored = Object.assign({}, ...written)
  for (const d of SETTINGS.filter((d) => d.migrate)) {
    expect(stored[d.key], `${d.key} kept on the device`).toBe(d.default)
    expect(stored[d.migrate], `${d.migrate} stamped`).toBe(true)
  }
  const patch = Object.assign({}, ...sent.filter((m) => m.type === 'ws_send').map((m) => m.data.patch))
  for (const k of FLIPS) expect(k in patch, `${k} is not sent to the account`).toBe(false)
  for (const d of SETTINGS.filter((d) => d.migrate)) expect(patch[d.migrate], `${d.migrate} guard is sent`).toBe(true)
})

test('a person who changes the setting afterwards still sends it', async () => {
  const { api, sent } = boot({})
  await api.loadAllSettings()
  api.flushUiSettings(true)
  sent.length = 0
  // a real choice, made after the flip, is the person's and goes up
  api.saveUiSetting('zebra', true)
  api.flushUiSettings(true)
  expect(sent.filter((m) => m.type === 'ws_send').map((m) => m.data.patch)).toEqual([{ zebra: true }])
})
