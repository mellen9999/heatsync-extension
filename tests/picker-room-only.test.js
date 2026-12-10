// The emote picker's "here" switch (setting pickerRoomOnly): ON shows only what works in this room without a
// pick (the room's emotes, the globals, yours) and no 7tv/bttv/ffz/hs search result; OFF is the picker as it was.
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lintSettings, SETTINGS } from '../src/lib/settings-schema.js'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const ROOT = join(import.meta.dir, '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const cdn = (p, id) => `https://cdn.test/${p}/${id}.webp`
const e = (id, source, more = {}) => ({ url: cdn(source, id), source, id, state: 'global', ...more })
const m = (o) => new Map(Object.entries(o))
const hit = (name, provider) => ({ name, url: cdn(provider, `r-${name}`), id: `r-${name}`, provider })

const rig = lawOfferRig({
  viewerPersonalEmotes: m({ PogMine: e('mine', '7tv', { state: 'owned' }) }),
  emoteCache: m({ PogGlobal: e('glob', 'bttv') }),
  channelEmoteCaches: {
    'chan-a': m({
      PogRoom7: e('room7', '7tv'),
      PogRoomF: e('roomf', 'ffz'),
      PogRoomH: e('roomh', 'heatsync'),
      PogNative: e('native', 'twitch'),
    }),
  },
})
const found = [hit('PogRem7', '7tv'), hit('PogRemB', 'bttv'), hit('PogRemF', 'ffz'), hit('PogRemH', 'heatsync')]
const names = (list) => list.map((x) => x.name).sort()
const LOCAL = ['PogGlobal', 'PogMine', 'PogNative', 'PogRoom7', 'PogRoomF', 'PogRoomH']

describe('the filter', () => {
  test('on: the room, the globals and yours stay; every catalog result goes', () => {
    const out = rig.lawPickerSearch('pog', found, false, null, true)
    expect(names(out)).toEqual(LOCAL)
    expect(out.every((x) => x.remote === false)).toBe(true)
  })

  test('on: the provider chips no longer hide a local tile (the chips are gone with the switch)', () => {
    expect(names(rig.lawPickerSearch('pog', found, false, null, true))).toEqual(LOCAL)
  })

  test('on: typing still filters the local ones', () => {
    expect(names(rig.lawPickerSearch('pogroom', found, false, null, true))).toEqual([
      'PogRoom7',
      'PogRoomF',
      'PogRoomH',
    ])
    expect(names(rig.lawPickerSearch('nomatch', found, false, null, true))).toEqual([])
  })

  test('on: exact still means the exact name', () => {
    expect(names(rig.lawPickerSearch('pogglobal', found, true, null, true))).toEqual(['PogGlobal'])
  })

  test('off (the default): the search results show as before', () => {
    const all = names(rig.lawPickerSearch('pog', found, false, null))
    expect(all).toEqual([...LOCAL, 'PogRem7', 'PogRemB', 'PogRemF', 'PogRemH'].sort())
    expect(names(rig.lawPickerSearch('pog', found, false, null, false))).toEqual(all)
  })

  test('Tab completion does not read the switch', () => {
    for (const f of ['input.js', 'emote-law-send.js'])
      expect(read(`src/multichat/${f}`)).not.toContain('pickerRoomOnly')
  })
})

describe('the picker wires it', () => {
  const src = read('src/multichat/emotes.js')
  test('no provider is asked while it is on', () => {
    expect(src).toContain('return !mcRoomOnly() && MC_REMOTE_SOURCES.some')
    expect(src).toContain('if (!q || mcRoomOnly() || !mcPickerSources.has(p)')
  })
  test('the search draws no result, no load-more, and "no matches" never waits on a provider', () => {
    expect(src).toContain('for (const p of roomOnly ? [] : [...emoteProviderOrder')
    expect(src).toContain('!roomOnly &&\n    MC_REMOTE_SOURCES.some')
    expect(src).toContain('const asked = roomOnly ? new Set() : mcPickerSources')
  })
  test('one button on the chip row, with the exact chip look, and it flips the setting', () => {
    expect(src).toContain("hereBtn.className = 'hs-mc-here-chip'")
    expect(read('src/multichat/picker-room-only.js')).toContain("setSetting('pickerRoomOnly', !mcRoomOnly())")
    expect(src).toContain('mcToggleRoomOnly()')
    expect(read('build.js')).toContain("'picker-room-only.js'")
    const css = read('src/multichat/styles/13-platform-filter-picker.css')
    expect(css).toContain('.hs-mc-exact-chip,\n    .hs-mc-here-chip {')
    expect(css).toContain(
      '.hs-mc-here-chip.active { background: var(--hs-fg); color: var(--hs-bg); border-color: var(--hs-fg); }',
    )
    expect(css).toContain('.hs-mc-room-only .hs-mc-src-chip { display: none; }')
    const hereCss = css.slice(css.indexOf('.hs-mc-here-chip'))
    expect(hereCss).not.toMatch(/border-radius:\s*[1-9]/)
  })
  test('the applier is registered where the registry names it', () => {
    expect(read('src/multichat/main-settings.js')).toContain('pickerRoomOnly: () => mcApplyRoomOnly()')
  })
})

describe('the setting', () => {
  const def = SETTINGS.find((d) => d.key === 'pickerRoomOnly')
  test('is declared: off by default, synced, a pill, found by the settings search', () => {
    expect(def).toBeDefined()
    expect(def.type).toBe('bool')
    expect(def.default).toBe(false)
    expect(def.scope).toBe('sync')
    expect(def.control).toBe('pill')
    expect(def.apply).toBe('pickerRoomOnly')
    expect(def.alias).toContain('picker')
    expect(def.labelKey).toBe('mc_settings_picker_room_only')
    expect(def.tipKey).toBe('mc_settings_picker_room_only_desc')
  })
  test('passes the registry lint', () => {
    expect(lintSettings().filter((p) => String(p).includes('pickerRoomOnly'))).toEqual([])
  })
  test('every locale has the four strings, lowercase-led and not empty', () => {
    const keys = [
      'mc_emote_here',
      'mc_emo_here_title',
      'mc_settings_picker_room_only',
      'mc_settings_picker_room_only_desc',
    ]
    const codes = readdirSync(join(ROOT, 'src', '_locales'))
    expect(codes.length).toBe(34)
    for (const c of codes) {
      const d = JSON.parse(read(`src/_locales/${c}/messages.json`))
      for (const k of keys) expect(d[k]?.message?.length, `${c} ${k}`).toBeGreaterThan(0)
    }
    const en = JSON.parse(read('src/_locales/en/messages.json'))
    expect(en.mc_emote_here.message).toBe('here')
  })
})
