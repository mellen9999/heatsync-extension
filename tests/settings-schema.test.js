import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { coerceSettingValue, lintSettings, SETTINGS, validateSettingValue } from '../src/lib/settings-schema.js'
import { UI_SYNC_BLOCKLIST } from '../src/lib/utils.js'

// ── registry lint (same check the build runs) ────────────────────────────────

test('lintSettings: registry is clean', () => {
  expect(lintSettings(UI_SYNC_BLOCKLIST)).toEqual([])
})

test('every default validates and coerces to itself (round-trip)', () => {
  for (const def of SETTINGS) {
    expect(validateSettingValue(def, def.default)).toBe(true)
    expect(coerceSettingValue(def, def.default)).toEqual(def.default)
  }
})

test('storage keys are verbatim legacy keys (no renames)', () => {
  // spot-check the load-bearing ones — renaming any of these would orphan
  // existing users' synced settings
  const keys = new Set(SETTINGS.map((d) => d.key))
  for (const k of [
    'wysiwygEnabled',
    'linksEnabled',
    'linkPreviewsEnabled',
    'viMode',
    'zebra',
    'autoHideEmpty',
    'timestamps',
    'avatars',
    'showPlatformBadges',
    'firstChatterGlow',
    'chatFilterRules',
    'hiddenTabs',
    'fontFamily',
    'fontSize',
    'customFontName',
    'mentionTitleFlash',
    'mentionSoundVolume',
    'crossFollowKick',
    'hs_emote_size',
    'hs_emoji_size',
    'hs_auto_claim_points',
    'hs_dim_timeouts',
    'hs_readable_names',
    'hs_notifications',
  ]) {
    expect(keys.has(k)).toBe(true)
  }
})

// ── validateSettingValue ──────────────────────────────────────────────────────

const boolDef = SETTINGS.find((d) => d.key === 'zebra')
const enumDef = SETTINGS.find((d) => d.key === 'hs_emote_size')
const rangeDef = SETTINGS.find((d) => d.key === 'mentionSoundVolume')
const textDef = SETTINGS.find((d) => d.key === 'customFontName')
const multiDef = SETTINGS.find((d) => d.key === 'hiddenTabs')

test('validate: bool rejects non-booleans', () => {
  expect(validateSettingValue(boolDef, true)).toBe(true)
  expect(validateSettingValue(boolDef, 'true')).toBe(false)
  expect(validateSettingValue(boolDef, 1)).toBe(false)
})

test('validate: enum rejects values outside options', () => {
  expect(validateSettingValue(enumDef, 2)).toBe(true)
  expect(validateSettingValue(enumDef, 3)).toBe(false)
  expect(validateSettingValue(enumDef, '2')).toBe(false)
})

test('validate: range enforces bounds and finiteness', () => {
  expect(validateSettingValue(rangeDef, 0)).toBe(true)
  expect(validateSettingValue(rangeDef, 1)).toBe(true)
  expect(validateSettingValue(rangeDef, 1.5)).toBe(false)
  expect(validateSettingValue(rangeDef, -0.1)).toBe(false)
  expect(validateSettingValue(rangeDef, NaN)).toBe(false)
  expect(validateSettingValue(rangeDef, '0.5')).toBe(false)
})

test('validate: text enforces maxLen', () => {
  expect(validateSettingValue(textDef, 'Iosevka')).toBe(true)
  expect(validateSettingValue(textDef, 'x'.repeat(65))).toBe(false)
  expect(validateSettingValue(textDef, 42)).toBe(false)
})

test('validate: multiselect rejects unknown members', () => {
  expect(validateSettingValue(multiDef, ['pinned', 'feed'])).toBe(true)
  expect(validateSettingValue(multiDef, ['bogus'])).toBe(false)
  expect(validateSettingValue(multiDef, 'pinned')).toBe(false)
})

// ── coerceSettingValue ────────────────────────────────────────────────────────

test('coerce: bool truthy/falsy normalization', () => {
  expect(coerceSettingValue(boolDef, 1)).toBe(true)
  expect(coerceSettingValue(boolDef, 0)).toBe(false)
  expect(coerceSettingValue(boolDef, null)).toBe(undefined)
})

test('coerce: enum tolerates string/number mismatch from DOM datasets', () => {
  expect(coerceSettingValue(enumDef, '2')).toBe(2)
  expect(coerceSettingValue(enumDef, 4)).toBe(4)
  expect(coerceSettingValue(enumDef, '3')).toBe(undefined)
})

test('coerce: range clamps and parses', () => {
  expect(coerceSettingValue(rangeDef, 2)).toBe(1)
  expect(coerceSettingValue(rangeDef, -1)).toBe(0)
  expect(coerceSettingValue(rangeDef, '0.5')).toBe(0.5)
  expect(coerceSettingValue(rangeDef, 'abc')).toBe(undefined)
})

test('coerce: text truncates to maxLen', () => {
  expect(coerceSettingValue(textDef, 'x'.repeat(100))).toBe('x'.repeat(64))
})

test('coerce: multiselect drops unknown members', () => {
  expect(coerceSettingValue(multiDef, ['pinned', 'bogus'])).toEqual(['pinned'])
  expect(coerceSettingValue(multiDef, 'pinned')).toBe(undefined)
})

test('coerce: rejects unknown def and nullish values', () => {
  expect(coerceSettingValue(null, true)).toBe(undefined)
  expect(coerceSettingValue(boolDef, undefined)).toBe(undefined)
})

// ── boolmap (inlineNotifs / hermesEvents nested savers) ──────────────────────

const mapDef = SETTINGS.find((d) => d.key === 'inlineNotifs')

test('validate: boolmap accepts partial maps of known subkeys', () => {
  expect(validateSettingValue(mapDef, { op: false })).toBe(true)
  expect(validateSettingValue(mapDef, { op: true, moment: false })).toBe(true)
  expect(validateSettingValue(mapDef, { bogus: true })).toBe(false)
  expect(validateSettingValue(mapDef, { op: 'yes' })).toBe(false)
  expect(validateSettingValue(mapDef, [])).toBe(false)
})

test('coerce: boolmap merges partial stored map over full defaults', () => {
  // the old dm switch in a stored map is dropped: a whisper or dm is always a row, never a setting
  expect(coerceSettingValue(mapDef, { dm: false, op: false })).toEqual({ op: false, mop: true, re: true, moment: true })
  expect(SETTINGS.some((d) => d.key === 'whisperToast')).toBe(false)
  expect(coerceSettingValue(mapDef, { bogus: true })).toEqual(mapDef.default)
  expect(coerceSettingValue(mapDef, 'nope')).toBe(undefined)
})

test('cw entries carry complete server-patch sub-shapes', () => {
  const cw = SETTINGS.filter((d) => d.cw)
  expect(cw.length).toBe(5)
  for (const def of cw) {
    expect(def.scope).toBe('local')
    expect(def.key.startsWith('viewer_show_')).toBe(true)
    expect(def.cw.serverBody.startsWith('show_')).toBe(true)
  }
})

test('no tweaks tab: the twitch ui hide toggles are gone', () => {
  expect(SETTINGS.some((d) => d.tweak || d.category === 'tweaks')).toBe(false)
})

// ── lint catches real mistakes ───────────────────────────────────────────────

test('lint: flags a duplicate key', () => {
  const dup = [...SETTINGS, SETTINGS[0]]
  const orig = SETTINGS.splice(0, SETTINGS.length, ...dup)
  try {
    expect(lintSettings(UI_SYNC_BLOCKLIST).some((p) => p.startsWith('duplicate key'))).toBe(true)
  } finally {
    SETTINGS.splice(0, SETTINGS.length, ...orig)
  }
})

test('lint: flags a sync key on the blocklist', () => {
  const bad = new Set([...UI_SYNC_BLOCKLIST, 'zebra'])
  expect(lintSettings(bad).some((p) => p.includes('UI_SYNC_BLOCKLIST'))).toBe(true)
})

// ── basic view ───────────────────────────────────────────────────────────────
// The settings pane opens on `basic: true` rows only (settings-ui.js
// _regSections). These invariants are what keep that view usable: enough rows
// to be worth opening, few enough to not be the wall it replaced, spread
// across the tabs so no tab opens empty, and never a row that's hidden behind
// a parent toggle the basic view doesn't show.
// basic = any on/off or pick-one that changes what you see, hear, or who sees
// you. Numbers, lists, regex, per-provider tuning, debug and saved state stay
// in "all". It was 16 of 85 and hid things people look for first.
test('basic view: every everyday toggle, none of the tuning', () => {
  const basic = SETTINGS.filter((d) => d.basic)
  expect(basic.length).toBeGreaterThanOrEqual(35)
  expect(basic.length).toBeLessThanOrEqual(60)
  expect(new Set(basic.map((d) => d.category)).size).toBeGreaterThanOrEqual(5)
  const keys = new Set(basic.map((d) => d.key))
  for (const k of [
    'timestamps',
    'zebra',
    'anonChat',
    'hermesEvents',
    'viewer_show_sexual',
    'tabPosition',
  ]) {
    expect(keys.has(k), `${k} is an everyday setting`).toBe(true)
  }
  for (const k of ['debugLogging', 'crashTelemetry', 'subsystems', 'chatFilterRules', 'activeTab']) {
    expect(keys.has(k), `${k} is tuning/internal`).toBe(false)
  }
})

test('basic rows are renderable and never gated behind another setting', () => {
  for (const def of SETTINGS.filter((d) => d.basic)) {
    expect(def.control).toBeTruthy()
    // a gated row is fine when its parent is on the basic page too
    if (def.dependsOn) expect(SETTINGS.find((p) => p.key === def.dependsOn.key)?.basic).toBe(true)
    expect(def.labelKey || def.label).toBeTruthy()
  }
})

// chat reads like twitch / 7tv / ffz out of the box: no stripe until someone turns it on. every install
// holds a seeded true nobody typed, so the flip runs once for everyone (the guard is stamped after)
test('zebra: off by default, flipped once for installs that carry the seeded true', () => {
  expect(boolDef.default).toBe(false)
  expect(boolDef.migrate).toBe('zebraOff_v1')
})

// the mention sound is silent until someone turns it up, like twitch / 7tv / ffz. ui_settings holds only what
// a person set (the defaults are never written back), so a stored volume is a choice: no one-shot clear
test('mentionSoundVolume: silent by default, no default-flip migration (nothing seeded to clear)', () => {
  expect(rangeDef.default).toBe(0)
  expect(rangeDef.migrate).toBeUndefined()
})

// the server never flags weapons, so the pill did nothing while reading as a filter: no row, key and stored value stay
test('weapons setting has no settings row but keeps its key and default', () => {
  const def = SETTINGS.find((d) => d.key === 'viewer_show_weapon')
  expect(def.noRow).toBe(true)
  expect(def.default).toBe(false)
  expect(SETTINGS.filter((d) => d.noRow).map((d) => d.key)).toEqual([
    'pickerRoomOnly',
    'hs_acct_loaded',
    'viewer_show_weapon',
  ])
})

test('the settings page skips a noRow setting', async () => {
  const src = await Bun.file(new URL('../src/multichat/settings-ui.js', import.meta.url)).text()
  expect(src).toMatch(/function _rowApplies\(def\) \{\s*return \(\s*!def\.noRow &&/)
})

// ── stream-event rows: what ships on (mellen, 12-20) ─────────────────────────

test('hype train and channel point redeem rows ship on, each with its own switch and a plain label', () => {
  const def = SETTINGS.find((d) => d.key === 'hermesEvents')
  const en = JSON.parse(readFileSync(new URL('../src/_locales/en/messages.json', import.meta.url), 'utf8'))
  for (const [sub, label] of [
    ['hype', 'hype trains'],
    ['redeem', 'channel point redeems'],
  ]) {
    const opt = def.options.find((o) => o.value === sub)
    expect(opt, `${sub} has its own switch`).toBeTruthy()
    expect(def.default[sub], `${sub} map default`).toBe(true)
    expect(opt.default, `${sub} switch default`).toBe(true)
    expect(en[opt.labelKey].message, `${sub} label`).toBe(label)
    expect(en[opt.tipKey]?.message, `${sub} tip`).toBeTruthy()
  }
  // a stored map that never named them reads them on
  expect(coerceSettingValue(def, { online: false }).hype).toBe(true)
  expect(coerceSettingValue(def, { online: false }).redeem).toBe(true)
  // and one that turned them off keeps it off
  expect(coerceSettingValue(def, { hype: false, redeem: false })).toMatchObject({ hype: false, redeem: false })
})
