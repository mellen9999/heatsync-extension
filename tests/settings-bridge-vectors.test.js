import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { SETTINGS, validateSettingValue } from '../src/lib/settings-schema.js'
import {
  DEVICE_LOCAL_KEYS,
  estimateSettingSize,
  isLargeKeySyncEligible,
  LARGE_KEY_SYNC_MAX,
  OVERFLOW_MIRROR_KEYS,
  UI_SYNC_BLOCKLIST,
} from '../src/lib/ui-sync.js'
import { bgSource } from './bg-src.js'
import { mainSource } from './main-src.js'

/**
 * The settings the site's server carries between this extension and heatsync.org, run from the one file both
 * repos hold (shared/settings-sync.vectors.json, `bridged`). For every key and every value the wire carries:
 *   - receive: the real background code that takes a server-fanned ui-state frame stores that value under this
 *     key, and the registry accepts it (the page would otherwise fall back to the default);
 *   - send: the real saveUiSetting/flushUiSettings put exactly that value, under this key, on the ui-state:sync
 *     patch. The site's tests/unit/settings-sync-vectors.test.ts hands the same rows to the server's bridge, so a
 *     renamed key, a "1" for true, a new enum spelling or a unit change goes red in whichever repo did not move.
 */
const vectors = JSON.parse(readFileSync(resolve(import.meta.dir, '..', 'shared', 'settings-sync.vectors.json'), 'utf8'))
const def = (k) => SETTINGS.find((d) => d.key === k)

// the background's own receive path, carved out of the service worker source
const BG = bgSource()
const UI_SYNC_LIB = readFileSync(join(import.meta.dir, '..', 'src', 'lib', 'ui-sync.js'), 'utf8').replace(
  /^export \{[^}]*\}/m,
  '',
)
const rs = BG.indexOf('function splitIncomingUiState(')
const re = BG.indexOf('// The per-site overlay switches')
if (rs < 0 || re < 0) throw new Error('carve: the ui-state receive helpers moved in src/background/01-core.js')
const { splitIncomingUiState } = new Function(`${UI_SYNC_LIB}\n${BG.slice(rs, re)}\nreturn { splitIncomingUiState }`)()

// the page's own send path (the same carve tests/settings-flush-on-leave.test.js runs)
const MAIN = mainSource()
const ss = MAIN.indexOf('function saveUiSetting(key, value) {')
const se = MAIN.indexOf('let _largeWsPatchTimer = null', ss)
if (ss < 0 || se < 0) throw new Error('carve: saveUiSetting moved')
const SEND = `${MAIN.slice(ss, se)}let _largeWsPatchTimer = null`

function sendPatch(key, value) {
  const sent = []
  const api = new Function(
    'cleanup',
    'browser',
    'safeSendMessage',
    'writeUiSettings',
    'env',
    `let _pendingSettings = null, _settingsSaveTimer = null
     const { UI_SYNC_BLOCKLIST, OVERFLOW_MIRROR_KEYS, DEVICE_LOCAL_KEYS, isLargeKeySyncEligible, estimateSettingSize, LARGE_KEY_SYNC_MAX } = env
     const _LAYOUT_MIRROR_KEYS = new Set()
     const invalidateUiOverflowCache = () => {}, invalidateUiSettingsCache = () => {}
     const _mirrorLayoutToLS = () => {}, warn = () => {}, showToast = () => {}, t = (k) => k
     ${SEND}
     return { saveUiSetting, flushUiSettings }`,
  )(
    { setTimeout: () => 1, clearTimeout: () => {} },
    { storage: { local: { set: () => Promise.resolve() }, sync: { getBytesInUse: () => Promise.resolve(10) } } },
    (m) => {
      sent.push(m)
      return Promise.resolve({ ok: true })
    },
    () => Promise.resolve(true),
    {
      UI_SYNC_BLOCKLIST,
      OVERFLOW_MIRROR_KEYS,
      DEVICE_LOCAL_KEYS,
      isLargeKeySyncEligible,
      estimateSettingSize,
      LARGE_KEY_SYNC_MAX,
    },
  )
  api.saveUiSetting(key, value)
  api.flushUiSettings(true)
  return sent.filter((m) => m.type === 'ws_send').map((m) => m.data)
}

describe('the bridged settings, the same rows the site holds its server to', () => {
  test('every bridged key is a synced key of this registry, never a retired, device or local one', () => {
    for (const b of vectors.bridged) {
      expect(vectors.synced[b.ext], `${b.ext} synced`).toBeTruthy()
      expect(def(b.ext)?.scope, b.ext).not.toBe('local')
      expect(vectors.retired, b.ext).not.toContain(b.ext)
      expect(vectors.deviceLocal, b.ext).not.toContain(b.ext)
      expect(b.samples.length, b.ext).toBeGreaterThan(0)
    }
  })

  test('a value the site sends is stored under this key and read back as the same value', () => {
    for (const b of vectors.bridged) {
      for (const v of b.samples) {
        const { sync, overflow } = splitIncomingUiState({ [b.ext]: v })
        const where = vectors.largeKeys.includes(b.ext) ? overflow[OVERFLOW_MIRROR_KEYS[b.ext]] : sync[b.ext]
        expect(where, `${b.ext}=${JSON.stringify(v)} stored`).toEqual(v)
        expect(validateSettingValue(def(b.ext), v), `${b.ext}=${JSON.stringify(v)} accepted by the registry`).toBe(true)
      }
    }
  })

  test('a value this extension sends is the value, under this key, on the account patch', () => {
    for (const b of vectors.bridged) {
      for (const v of b.samples) {
        expect(sendPatch(b.ext, v), `${b.ext}=${JSON.stringify(v)}`).toEqual([
          { type: 'ui-state:sync', patch: { [b.ext]: v } },
        ])
      }
    }
  })

  test('a key on one side only is listed with a reason, and the lists add up', () => {
    const bridged = new Set([...vectors.bridged.map((b) => b.ext), ...vectors.bridgedMaps.map((m) => m.ext)])
    const listed = Object.values(vectors.extOnly).flat()
    expect(listed.sort()).toEqual(
      Object.keys(vectors.synced)
        .filter((k) => !bridged.has(k))
        .sort(),
    )
    for (const reason of [...Object.keys(vectors.extOnly), ...Object.keys(vectors.siteOnly)]) {
      expect(reason.length, 'a reason').toBeGreaterThan(20)
    }
    // a key listed as site-only must not also be a bridged site key
    const sites = new Set([
      ...vectors.bridged.map((b) => b.site),
      ...vectors.bridgedMaps.flatMap((m) => Object.values(m.flags)),
    ])
    for (const k of Object.values(vectors.siteOnly).flat()) expect(sites.has(k), k).toBe(false)
  })

  test("a switch map: every switch named is one this map has, the map is synced and kept whole by this side's receive and send", () => {
    for (const m of vectors.bridgedMaps) {
      const d = def(m.ext)
      expect(d?.type, m.ext).toBe('boolmap')
      expect(d?.scope, m.ext).toBe('sync')
      const names = Object.keys(m.flags)
      expect(names.length, m.ext).toBeGreaterThan(0)
      for (const f of names) expect(vectors.synced[m.ext].options, `${m.ext}.${f}`).toContain(f)
      // the whole map the server hands over (the switches the site changed laid over the stored ones) is stored as it is
      const map = Object.fromEntries(vectors.synced[m.ext].options.map((f, i) => [f, i % 2 === 0]))
      expect(validateSettingValue(d, map), m.ext).toBe(true)
      expect(splitIncomingUiState({ [m.ext]: map }).sync[m.ext], m.ext).toEqual(map)
      // a switch flipped here goes up as the map, whole
      expect(sendPatch(m.ext, map), m.ext).toEqual([{ type: 'ui-state:sync', patch: { [m.ext]: map } }])
    }
  })
})
