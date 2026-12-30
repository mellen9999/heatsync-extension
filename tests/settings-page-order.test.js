// The settings page shows its rows in the desktop app's order, under the same section names, and the rows carry the
// same words as the desktop and terminal apps (the site's canon, one list). The order is the page's only: no stored key,
// default or sync rule reads it, so the shared catalog (shared/settings-sync.vectors.json) does not move with it.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SETTINGS, SETTINGS_ORDER, SETTINGS_SHOWN } from '../src/lib/settings-schema.js'

const en = JSON.parse(readFileSync(join(import.meta.dir, '..', 'src', '_locales', 'en', 'messages.json'), 'utf8'))
const word = (k) => en[k]?.message

describe('the page order is one list over the whole registry', () => {
  test('no key twice, and every key in it is a setting', () => {
    expect(new Set(SETTINGS_ORDER).size).toBe(SETTINGS_ORDER.length)
    const keys = new Set(SETTINGS.map((d) => d.key))
    expect(SETTINGS_ORDER.filter((k) => !keys.has(k))).toEqual([])
  })
  test('every setting that has a row is in it (a new row has to be given its place)', () => {
    const missing = SETTINGS.filter((d) =>
      !d.noRow && d.category !== 'system' ? !SETTINGS_ORDER.includes(d.key) : false,
    )
    expect(missing.map((d) => d.key)).toEqual([])
    const sys = SETTINGS.filter(
      (d) => d.category === 'system' && !d.noRow && d.section !== 'state' && !SETTINGS_ORDER.includes(d.key),
    )
    expect(sys.map((d) => d.key)).toEqual([])
  })
  test('the shown list holds the same settings, none lost', () => {
    expect(SETTINGS_SHOWN.length).toBe(SETTINGS.length)
    expect(new Set(SETTINGS_SHOWN)).toEqual(new Set(SETTINGS))
  })
})

describe('sections run in the desktop order inside each page', () => {
  const sectionsOf = (cat) => {
    const out = []
    for (const d of SETTINGS_SHOWN) {
      if (d.category !== cat || d.noRow || !d.sectionKey) continue
      const t = word(d.sectionKey)
      if (!out.includes(t)) out.push(t)
    }
    return out
  }
  test('display', () => {
    expect(sectionsOf('display')).toEqual([
      'font',
      'theme',
      'chat messages',
      'cosmetics',
      'layout',
      'accessibility',
      'player',
    ])
  })
  test('chat', () => {
    expect(sectionsOf('chat')).toEqual(['input', 'messages'])
  })
  test('notifications', () => {
    expect(sectionsOf('notifs')).toEqual([
      'when you get @mentioned',
      'when the window is away',
      'streamer mode',
      'stream events',
      'inline notifications',
      'alerts',
      'cross-platform follow',
    ])
  })
  test('filters', () => {
    expect(sectionsOf('filters')).toEqual(['messages', 'rules', 'people', 'content'])
  })
  test('system', () => {
    expect(sectionsOf('system')).toEqual(['privacy', 'tabs', 'language'])
  })
})

describe('rows say the canon words', () => {
  const label = (key) => word(SETTINGS.find((d) => d.key === key).labelKey)
  const CANON = {
    hs_read_line: 'last-read line',
    showPlatformBadges: 'platform tags',
    renderInventoryEmotes: 'show heatsync emotes',
    thirdPartyBadges: 'third-party badges',
    tabPosition: 'tab position',
    tabCounter: 'tab counter',
    suggestInventoryEmotes: 'suggest your heatsync emotes',
    caseInsensitiveEmotes: 'case-insensitive emotes',
    hs_notifications: 'desktop notifications',
    mentionTitleFlash: 'flash when away',
    viewer_show_sexual: 'show nsfw',
    viewer_show_gore: 'show violence',
    viewer_show_drug: 'show drugs',
    viewer_show_hate: 'show hate speech',
    hs_ui_locale: 'language',
  }
  for (const [key, words] of Object.entries(CANON)) test(`${key}: ${words}`, () => expect(label(key)).toBe(words))
  test('a switch map or list says its options in the canon words, in the page order', () => {
    const opt = (key, v) => word(SETTINGS.find((d) => d.key === key).options.find((o) => o.value === v).labelKey)
    expect(opt('inlineNotifs', 'op')).toBe('posts')
    expect(opt('inlineNotifs', 'mop')).toBe('thread starter replies')
    expect(opt('inlineNotifs', 're')).toBe('replies')
    expect(opt('hermesEvents', 'pred')).toBe('prediction banner')
    expect(['feed', 'whispers', 'mentions', 'pinned', 'modlog', 'discover'].map((v) => opt('hiddenTabs', v))).toEqual([
      'feed tab',
      'whispers tab',
      'mentions tab',
      'pinned tab',
      'mod log tab',
      'discover tab',
    ])
  })
  test('the tab bar says pinned where the row says pinned tab', () => {
    expect(word('mc_tab_pinned')).toBe('pinned')
  })
  test('the page order of the maps keeps every option, once', () => {
    for (const key of ['inlineNotifs', 'hermesEvents', 'hiddenTabs']) {
      const d = SETTINGS.find((x) => x.key === key)
      for (const v of d.rowOrder) expect(d.options.some((o) => o.value === v)).toBe(true)
    }
  })
})
