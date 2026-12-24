import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { SETTINGS } from '../src/lib/settings-schema.js'
import { mainSource } from './main-src.js'

// the 12-24 settings audit: what was cut or merged, and that nothing still reads or writes what is gone.
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const keys = new Set(SETTINGS.map((d) => d.key))
const strings = (code) => code.replace(/\/\/.*$/gm, '')

describe('weapons switch (viewer_show_weapon)', () => {
  test('is gone from the registry, the worker, the cw tables and the embed gate', () => {
    expect(keys.has('viewer_show_weapon')).toBe(false)
    for (const p of [
      'src/background/01-core.js',
      'src/background/02-auth-live.js',
      'src/background/03-identity-cosmetics.js',
      'src/lib/emote-cw.js',
      'src/multichat/feed-embed.js',
    ])
      expect(strings(src(p)), p).not.toMatch(/viewer_show_weapon|viewerShowWeapon|include_weapons/)
  })
  test('an old device lets go of the stored value', () => {
    const fn = mainSource()
    expect(fn).toMatch(/ORPHAN_LOCAL_KEYS = \[[^\]]*'viewer_show_weapon'/)
    expect(fn).toContain('browser.storage.local.remove(ORPHAN_LOCAL_KEYS)')
  })
})

describe('native twitch page flags content.js used to read', () => {
  const content = strings(src('src/content/content.js'))
  test('the four flags no screen could set are plain code now', () => {
    expect(content).not.toMatch(/_uiPrefs\.(emoteModifiers|userColors|showClearedMessages|showPredictionsChip)/)
    expect(content).not.toMatch(/hs-show-cleared/)
    const prefs = content.slice(content.indexOf('const _uiPrefs = {'), content.indexOf('const CHAT_COLUMN'))
    expect(prefs).not.toMatch(/emoteModifiers|userColors|showClearedMessages|showPredictionsChip/)
  })
  test('the thirteen forced hide* flags are gone, their rules are written out unconditionally', () => {
    expect(content).not.toMatch(
      /\bhide(ChannelPoints|HypeTrain|HypeChat|PinnedHypeChats|Charity|Drops|Polls|Predictions|GiftBanner|CommunityHighlights|SharedChatBanner|Combos|BitsBtns)\b/,
    )
    expect(content).not.toMatch(/nativeHideRules\(settings\)|settings\.hide/)
    const from = content.indexOf("  const CHAT_COLUMN = '")
    const to = content.indexOf('  function applyUiSettings(settings) {')
    const { rules } = new Function(`${content.slice(from, to)}\nreturn { rules: nativeHideRules() }`)()
    const css = rules.join('\n')
    for (const sel of [
      'community-points-summary',
      'hype-train-banner',
      'hype-chat-button',
      'pinned-paid-chat',
      'charity',
      'drops',
      'poll-banner',
      'prediction-banner',
      'gift-sub-banner',
      'community-highlight',
      'shared-chat-banner',
      'combo-button',
      'bits-button',
    ])
      expect(css, sel).toContain(sel)
  })
})
