import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { Window } from 'happy-dom'
import { lintSettings, MERGED_ROWS, mergedWrites, SETTINGS } from '../src/lib/settings-schema.js'
import { RETIRED_UI_KEYS, UI_SYNC_BLOCKLIST } from '../src/lib/utils.js'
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
      'src/background/03-identity-cosmetics.js',
      'src/lib/emote-cw.js',
      'src/multichat/feed-embed.js',
    ])
      expect(strings(src(p)), p).not.toMatch(/viewer_show_weapon|viewerShowWeapon|include_weapons/)
  })
  test('the settings pass leaves the stored value on the device', () => {
    expect(mainSource()).not.toContain("'viewer_show_weapon'")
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

// ── merged rows: one control over several stored keys ────────────────────────
// the stored keys stay (synced, bridged); the row writes every one of them, and nothing else draws a row for them
describe('merged rows', () => {
  const settingsUi = src('src/multichat/settings-ui.js')
  const mainSettings = src('src/multichat/main-settings.js')
  const slice = (text, from, to) => {
    const a = text.indexOf(from)
    const b = text.indexOf(to, a)
    if (a < 0 || b < 0) throw new Error(`carve markers not found: ${from} .. ${to}`)
    return text.slice(a, b)
  }
  const YT = ['ytSuperchat', 'ytSupersticker', 'ytMembership', 'ytMilestone', 'ytGiftMemberships']

  // the real renderer and the real click handler, over a fake settings store that records every write
  function rig(initial = {}) {
    const values = {}
    for (const d of SETTINGS) values[d.key] = d.default
    Object.assign(values, initial)
    const writes = []
    const doc = new Window().document
    const names = [
      'MERGED_ROWS',
      'mergedWrites',
      'SETTINGS',
      'resolveOptions',
      'document',
      'getSetting',
      'setSetting',
      't',
      'escapeHtml',
      'settingShowsOnHost',
      'warn',
    ]
    const make = new Function(
      ...names,
      `const _gatesAtBoot = null
      let currentTab = 'live'
      const _setShowAll = true
      ${slice(settingsUi, 'function _setLabel(def) {', 'function _setQueryTokens() {')}
      ${slice(mainSettings, "/** the row's current value", 'const _DEPENDS_PARENTS')}
      ${slice(mainSettings, '// A click on a merged row', '// Generic control dispatch')}
      return { _rowsForDef, _rowApplies, handleMergedControl, getMerged, setMerged, mergedIsDefault }`,
    )
    const get = (k) => values[k]
    const api = make(
      MERGED_ROWS,
      mergedWrites,
      SETTINGS,
      () => [],
      doc,
      get,
      (k, v) => {
        writes.push([k, v])
        values[k] = v
        return true
      },
      (k) => k,
      (s) => String(s),
      () => true,
      () => {},
    )
    // what the panel does for each entry: no row at all for a noRow one, else its rows
    const rows = (key) => {
      const def = SETTINGS.find((d) => d.key === key)
      return api._rowApplies(def) ? api._rowsForDef(def) : []
    }
    const draw = (key) => {
      const host = doc.createElement('div')
      host.innerHTML = rows(key)
        .map((r) => r.html)
        .join('')
      // settingsClick's own route for a merged control (checked against the source below)
      host.addEventListener('click', (e) => {
        const c = e.target.closest('[data-set-merged]')
        if (c) api.handleMergedControl(c)
      })
      return host
    }
    return { api, values, writes, rows, draw }
  }

  test('the registry says it: one carrier per row, the other keys have none, lint is clean', () => {
    expect(lintSettings(UI_SYNC_BLOCKLIST)).toEqual([])
    const flags = SETTINGS.find((d) => d.key === 'hermesEvents').options
    expect(flags.filter((o) => o.merged === 'ytPaid').map((o) => o.value)).toEqual(['ytSuperchat'])
    expect(flags.filter((o) => YT.includes(o.value) && o.noRow).map((o) => o.value)).toEqual(YT.slice(1))
    // each stored flag is still in the map and still carried to the site
    for (const f of YT) expect(flags.some((o) => o.value === f)).toBe(true)
  })

  test('the panel routes a click on a merged control to handleMergedControl, ahead of the registry controls', () => {
    const click = slice(
      settingsUi,
      'msgsEl._hsSettingsClick = function settingsClick',
      "msgsEl.addEventListener('click'",
    )
    expect(click.indexOf("closest('[data-set-merged]')")).toBeGreaterThan(0)
    expect(click.indexOf('handleMergedControl(mergedCtl)')).toBeLessThan(click.indexOf('handleRegistryControl(regCtl)'))
    expect(settingsUi).toContain('button.hs-mc-toggle-pill[data-set-merged]')
  })

  test('a row with a second carrier, or no carrier, fails lint', () => {
    const def = SETTINGS.find((d) => d.key === 'crossFollowTwitch')
    const noRow = def.noRow
    try {
      def.noRow = false
      expect(lintSettings(UI_SYNC_BLOCKLIST).join('\n')).toContain('followBoth')
    } finally {
      def.noRow = noRow
    }
  })

  describe('youtube paid events (1 row, 5 stored flags)', () => {
    test('draws ONE row where five were, and nothing for the other four flags', () => {
      const r = rig()
      const ids = r.rows('hermesEvents').map((x) => x.id)
      expect(ids).toContain('ytPaid')
      for (const f of YT) expect(ids.join(' ')).not.toContain(f)
      expect(ids.filter((id) => id.startsWith('hermesEvents:')).length).toBe(9)
      expect(r.draw('hermesEvents').querySelectorAll('[data-set-merged="ytPaid"]').length).toBe(1)
    })
    test('one click writes all five flags, and leaves the other events alone', () => {
      const r = rig()
      const before = { ...r.values.hermesEvents }
      r.draw('hermesEvents').querySelector('[data-set-merged="ytPaid"]').click()
      expect(r.writes.length).toBe(1)
      expect(r.writes[0][0]).toBe('hermesEvents')
      for (const f of YT) expect(r.writes[0][1][f], f).toBe(false)
      for (const k of Object.keys(before)) if (!YT.includes(k)) expect(r.writes[0][1][k], k).toBe(before[k])
      r.draw('hermesEvents').querySelector('[data-set-merged="ytPaid"]').click()
      for (const f of YT) expect(r.values.hermesEvents[f], f).toBe(true)
    })
    test('a map the site left mixed reads on, and one click makes all five the same', () => {
      const r = rig({ hermesEvents: { ...SETTINGS.find((d) => d.key === 'hermesEvents').default, ytSuperchat: false } })
      expect(r.api.getMerged('ytPaid')).toBe(true)
      expect(r.api.mergedIsDefault('ytPaid')).toBe(false)
      r.draw('hermesEvents').querySelector('[data-set-merged="ytPaid"]').click()
      for (const f of YT) expect(r.values.hermesEvents[f], f).toBe(false)
    })
  })

  describe('the clock (timestamps + timestampFormat)', () => {
    test('one row with off, 24h, 12h; no row for the format', () => {
      const r = rig()
      expect(r.rows('timestampFormat')).toEqual([])
      const host = r.draw('timestamps')
      expect([...host.querySelectorAll('[data-set-merged="clock"]')].map((b) => b.dataset.setValue)).toEqual([
        'off',
        '24h',
        '12h',
      ])
      expect(host.querySelector('.active').dataset.setValue).toBe('off')
    })
    test('12h writes the switch AND the format; 24h likewise; off turns the switch off and keeps the format', () => {
      const r = rig()
      const pick = (v) => r.draw('timestamps').querySelector(`[data-set-merged="clock"][data-set-value="${v}"]`).click()
      pick('12h')
      expect(r.writes).toEqual([
        ['timestamps', true],
        ['timestampFormat', '12h'],
      ])
      expect(r.api.getMerged('clock')).toBe('12h')
      pick('24h')
      expect(r.writes.slice(2)).toEqual([
        ['timestamps', true],
        ['timestampFormat', '24h'],
      ])
      pick('12h')
      pick('off')
      expect(r.writes.at(-1)).toEqual(['timestamps', false])
      expect(r.values.timestampFormat).toBe('12h')
      expect(r.api.getMerged('clock')).toBe('off')
      expect(r.api.mergedIsDefault('clock')).toBe(true)
    })
    test('the tour and the settings pick through the same rule', () => {
      expect(src('src/multichat/tour.js')).toMatch(/setMerged\(key,/)
      expect(MERGED_ROWS.clock.options.map((o) => o.value)).toEqual(['off', '24h', '12h'])
    })
  })

  describe('follow on the other platform too (crossFollowKick + crossFollowTwitch)', () => {
    test('one switch, on by default; no row for the twitch key', () => {
      const r = rig()
      expect(r.rows('crossFollowTwitch')).toEqual([])
      expect(r.draw('crossFollowKick').querySelectorAll('[data-set-merged="followBoth"]').length).toBe(1)
      expect(r.api.getMerged('followBoth')).toBe(true)
      expect(r.api.mergedIsDefault('followBoth')).toBe(true)
    })
    test('one click writes both keys, both ways', () => {
      const r = rig()
      const click = () => r.draw('crossFollowKick').querySelector('[data-set-merged="followBoth"]').click()
      click()
      expect(r.writes).toEqual([
        ['crossFollowKick', false],
        ['crossFollowTwitch', false],
      ])
      click()
      expect(r.writes.slice(2)).toEqual([
        ['crossFollowKick', true],
        ['crossFollowTwitch', true],
      ])
    })
  })
})

describe('the clock is honoured wherever a stamp is drawn', () => {
  const social = src('src/multichat/social.js')
  const fn = social.slice(
    social.indexOf('function formatTimeFromTs(ts) {'),
    social.indexOf('// Feed + thread media URLs'),
  )
  const at = (h, m, format) => {
    const d = new Date(2026, 11, 24, h, m)
    return new Function('getSetting', `${fn}\nreturn formatTimeFromTs`)((k) =>
      k === 'timestampFormat' ? format : undefined,
    )(d.getTime())
  }
  test('24h and 12h, midnight and noon included', () => {
    expect(at(0, 5, '24h')).toBe('00:05')
    expect(at(13, 7, '24h')).toBe('13:07')
    expect(at(0, 5, '12h')).toBe('12:05am')
    expect(at(12, 0, '12h')).toBe('12:00pm')
    expect(at(13, 7, '12h')).toBe('1:07pm')
    expect(at(23, 59, '12h')).toBe('11:59pm')
  })
  test('the hover card recent-logs strip follows the clock pick too', async () => {
    const { hsCardLogTime } = await import('../src/lib/card-time.js')
    const ts = new Date(2026, 11, 24, 14, 5).toISOString()
    expect(hsCardLogTime(ts, { now: new Date(2026, 11, 24, 15, 0), format: '12h' })).toContain('2:05pm')
    expect(hsCardLogTime(ts, { now: new Date(2026, 11, 24, 15, 0) })).toContain('14:05')
    expect(strings(src('src/multichat/tooltips.js'))).toContain("timeFormat: getSetting('timestampFormat') === '12h'")
  })
  test('the stream summary, search results and the profile card go through it, not their own clock', () => {
    expect(strings(src('src/multichat/stream-stats.js'))).not.toMatch(/getHours|toLocaleTimeString/)
    expect(strings(src('src/multichat/main-overlay.js'))).not.toMatch(/toLocaleTimeString/)
    expect(strings(src('src/multichat/profile-card.js'))).not.toMatch(/toLocaleTimeString/)
    expect(src('src/multichat/stream-stats.js')).toContain('formatTimeFromTs(ms)')
    expect(src('src/multichat/main-overlay.js')).toContain('formatTimeFromTs(new Date(r.created_at).getTime())')
    expect(src('src/multichat/profile-card.js')).toContain('formatTimeFromTs(')
  })
})

describe('the subsystems row (popup keeps the three site buttons)', () => {
  const def = SETTINGS.find((d) => d.key === 'subsystems')
  test('no row in the settings tab, but the key, default and the three overlay values stay', () => {
    expect(def.noRow).toBe(true)
    expect(Object.keys(def.default)).toEqual(['overlay-twitch', 'overlay-kick', 'overlay-youtube'])
    expect(src('src/multichat/settings-ui.js')).toContain("_regSections(cat, ['tabs', 'language', 'privacy'])")
    expect(src('src/multichat/settings-ui.js')).not.toContain("'subsystems'")
  })
  test('the popup still writes it and boot still reads it', () => {
    expect(src('src/content/popup.js')).toContain("type: 'site_overlay_set'")
    expect(src('src/multichat/main-settings.js')).toContain('_gatesAtBoot = userSubsystemGates(stored)')
  })
  test('its words are gone from every language', () => {
    const gone = [
      'mc_settings_subsystems',
      'mc_settings_sub_overlay_twitch',
      'mc_settings_sub_overlay_kick',
      'mc_settings_sub_overlay_youtube',
      'mc_settings_sub_overlay_desc',
    ]
    for (const code of ['en', 'de', 'ja', 'pt_BR']) {
      const loc = JSON.parse(src(`src/_locales/${code}/messages.json`))
      for (const k of gone) expect(loc[k], `${code}:${k}`).toBeUndefined()
    }
  })
})

describe('streamer sounds + the community mute count', () => {
  test('both settings are gone and their stored values stay', () => {
    expect(keys.has('hs_streamer_sounds')).toBe(false)
    expect(keys.has('hs_community_mute_threshold')).toBe(false)
    const fn = mainSource()
    expect(fn).not.toContain("'hs_streamer_sounds'")
    expect(fn).not.toContain("'hs_community_mute_threshold'")
  })
  test('streamer mode on is quiet, with no setting read for it', () => {
    const code = strings(src('src/multichat/streamer.js'))
    expect(code).not.toContain('hs_streamer_sounds')
    expect(code).toContain('return streamerOn()')
  })
  test('the crowd count is a fixed 25 in the ask, and nothing reads a count setting', () => {
    const code = strings(src('src/multichat/community-mutes.js'))
    expect(code).toContain('const CM_COUNT = 25')
    expect(code).toContain('threshold=${CM_COUNT}')
    expect(code).not.toMatch(/mute_threshold|communityMuteCount/)
  })
  test('their words are gone from every language', () => {
    for (const code of ['en', 'de', 'ja', 'pt_BR']) {
      const loc = JSON.parse(src(`src/_locales/${code}/messages.json`))
      for (const k of [
        'mc_settings_streamer_sounds',
        'mc_settings_streamer_sounds_desc',
        'mc_settings_community_mute_count',
        'mc_settings_community_mute_count_desc',
      ])
        expect(loc[k], `${code}:${k}`).toBeUndefined()
    }
  })
})

describe('the settings pass removes nothing the trim cut', () => {
  const CUT = {
    viewer_show_weapon: true,
    hs_spellcheck: true,
    hs_acct_loaded: true,
    hs_public_cross_platform: true,
    hs_hide_chatter_stats: true,
    hs_hide_chat_logs: true,
    hs_delist_channel_logs: true,
    hs_own_name_alerts: false,
    hs_streamer_sounds: true,
    hs_community_mute_threshold: 40,
  }
  test('run against a device holding every cut value, all of them survive, messageDensity too', async () => {
    const main = mainSource()
    const a = main.indexOf('async function retireSettings()')
    const fn = main.slice(a, main.indexOf('\n}\n', a) + 3)
    const local = { ...CUT }
    const ui = { messageDensity: 'cozy' }
    const sent = []
    const scope = {
      _settingsHydrated: true,
      LEGACY_LOCAL_KEYS: [],
      RETIRED_UI_KEYS,
      foldLegacyFilters: () => null,
      setSetting: () => true,
      safeSendMessage: async (m) => sent.push(m),
      invalidateUiSettingsCache: () => {},
      warn: (...w) => {
        throw new Error(w.join(' '))
      },
      browser: {
        storage: {
          sync: { get: async () => ({ ui_settings: ui }) },
          local: {
            get: async () => ({}),
            set: async (v) => Object.assign(local, v),
            remove: async (keys) => {
              for (const k of [keys].flat()) delete local[k]
            },
          },
        },
      },
    }
    await new Function('scope', `with (scope) { ${fn}\nreturn retireSettings() }`)(scope)
    expect(local).toEqual(CUT)
    expect(sent).toEqual([]) // nothing asks the worker to drop a key from the account's ui_state
  })
})
