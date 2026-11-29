/**
 * "7tv personal emotes" switch (ui_settings.personalEmotes, default on; desktop's personal_emotes).
 * Off: a sender's 7tv personal set draws as plain text, is never looked up, and what is held is
 * dropped. On or off applies live, rows already on screen included (the setting re-renders chat).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as mods from '../src/lib/modifiers.js'
import { SETTINGS } from '../src/lib/settings-schema.js'
import { bgSource } from './bg-src.js'
import './emote-rungs-globals.js'

const ROOT = join(import.meta.dir, '..')
const BG = bgSource()

describe('the setting', () => {
  const d = SETTINGS.find((s) => s.key === 'personalEmotes')
  test('is a synced pill, on by default, under cosmetics, re-rendering chat', () => {
    expect(d).toBeTruthy()
    expect(d.type).toBe('bool')
    expect(d.default).toBe(true)
    expect(d.scope).toBe('sync')
    expect(d.control).toBe('pill')
    expect(d.rerender).toBe(true)
    expect(d.section).toBe('cosmetics')
  })
  test('carries desktop wording in every locale', () => {
    const en = JSON.parse(readFileSync(join(ROOT, 'src/_locales/en/messages.json'), 'utf8'))
    expect(en[d.labelKey].message).toBe('7tv personal emotes')
    expect(en[d.tipKey].message).toStartWith('draw the personal emotes 7tv subscribers picked')
    for (const l of readdirLocales()) {
      const m = JSON.parse(readFileSync(join(ROOT, 'src/_locales', l, 'messages.json'), 'utf8'))
      expect(m[d.labelKey]?.message, `${l} label`).toBeTruthy()
      expect(m[d.tipKey]?.message, `${l} tip`).toBeTruthy()
    }
  })
})

function readdirLocales() {
  return require('node:fs')
    .readdirSync(join(ROOT, 'src/_locales'), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
}

describe('background', () => {
  test('an entitlement is not captured (no 7tv set lookup) while off', () => {
    expect(BG).toContain('personal7tvOn')
    expect(BG).toMatch(/entitlement\.create'\s*&&\s*personal7tvOn/)
  })
  test('the sender resolve leaves the personal set out while off', () => {
    expect(BG).toMatch(/uid && personal7tvOn \? seventvPersonalSets\.get\(uid\)/)
  })
  test('off drops what is held and the 2-minute sender cache; the switch is read at boot and live', () => {
    expect(BG).toContain('function drop7tvPersonal()')
    const fn = BG.slice(BG.indexOf('function drop7tvPersonal()'))
    expect(fn.slice(0, 300)).toContain('seventvPersonalSets.clear()')
    expect(fn.slice(0, 300)).toContain('__senderEmoteCache')
    expect(BG).toMatch(/ui_settings\?\.personalEmotes !== false/)
    expect(BG).toMatch(/newValue\?\.personalEmotes !== false/)
  })
})

describe('the row', () => {
  let on = true
  globalThis.HS_MOD_TOKENS = mods.HS_MOD_TOKENS
  globalThis.hsModClassify = mods.hsModClassify
  globalThis.hsModBuildStyleAttr = mods.hsModBuildStyleAttr
  globalThis.hsModInjectWrapperStyle = mods.hsModInjectWrapperStyle
  globalThis.hsModComposeFilter = mods.hsModComposeFilter
  globalThis.hsModHexToHue = mods.hsModHexToHue
  globalThis.HS_MOD_C_HEX_RE = /^c!#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
  globalThis.escapeHtml = (s) => s
  globalThis.unescapeHtml = (s) => s
  globalThis.cleanup = { setIntervalIfVisible: () => {}, persistInterval: () => {} }
  globalThis.currentTab = 'chan-a'
  globalThis.getCurrentChannel = () => 'chan-a'
  globalThis.getLiveChannel = () => 'chan-a'
  globalThis.linksEnabled = false
  globalThis.getSetting = (k) => (k === 'personalEmotes' ? on : undefined)
  const set = () =>
    new Map([
      ['DonkMonk', { url: 'https://cdn.7tv.app/emote/x/1x.avif', source: '7tv', state: 'global', personal: true }],
    ])
  test('draws a personal 7tv emote when on, plain text when off, live', async () => {
    const { processEmotes } = await import('../src/multichat/emotes.js')
    on = true
    expect(processEmotes('DonkMonk', 'chan-x', null, set(), 1).includes('<img')).toBe(true)
    on = false
    const out = processEmotes('DonkMonk', 'chan-x', null, set(), 1)
    expect(out.includes('<img')).toBe(false)
    expect(out).toContain('DonkMonk')
    on = true
    expect(processEmotes('DonkMonk', 'chan-x', null, set(), 1).includes('<img')).toBe(true)
  })
  test('a heatsync emote in the same set is not touched by the switch', async () => {
    const { processEmotes } = await import('../src/multichat/emotes.js')
    on = false
    const s = new Map([['AKDJvibe', { url: 'https://cdn.heatsync.org/u/a.webp', source: 'heatsync', state: 'global' }]])
    expect(processEmotes('AKDJvibe', 'chan-x', null, s, 1).includes('<img')).toBe(true)
    on = true
  })
})
