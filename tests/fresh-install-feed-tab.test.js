/**
 * The feed tab must be on the bar for a signed-out fresh install.
 *
 * `feed` sat in DEFAULT_HIDDEN_TABS from 2026-07-27, which was correct then —
 * the feed was an empty wall for a signed-out user. The 2026-08-16 cold-start
 * fix ended that (/api/messages/hot serves 30 real rows anonymously and
 * social.js dropped its auth gate), but this list was never revisited, so a
 * brand-new install still had no feed tab until it logged in. That is why prod
 * measured ~5 live installs a day and zero requests to the feed endpoint.
 *
 * These pin the three things that keep it fixed: feed is off the fresh-install
 * list, installs already stamped with the old list get it back exactly once,
 * and a deliberate choice to hide it is never overridden.
 *
 * The functions are closure-local inside main.js's IIFE and can't be imported,
 * so their real source is evaluated against stubs — behavioral, not a grep.
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mainSource } from './main-src.js'

const MAIN_SRC = mainSource()

function sliceBetween(marker, endMarker) {
  const start = MAIN_SRC.indexOf(marker)
  if (start === -1) throw new Error(`marker not found: ${marker} — main.js drifted`)
  const end = MAIN_SRC.indexOf(endMarker, start)
  if (end === -1) throw new Error(`end marker not found: ${endMarker} — main.js drifted`)
  return MAIN_SRC.slice(start, end)
}

const REGISTRY_SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'tab-registry.js'), 'utf8')
const TABS_SRC = `${REGISTRY_SRC}\n${sliceBetween('const HIDABLE_TABS = ', '// Timestamps on messages')}`

function makeHarness({ hiddenTabs, local = {}, sync = {}, hydrated = true } = {}) {
  const settings = { hiddenTabs }
  const localStore = { ...local }
  const browser = {
    storage: {
      local: {
        get: async (k) => (k in localStore ? { [k]: localStore[k] } : {}),
        set: async (obj) => Object.assign(localStore, obj),
        remove: async (k) => {
          delete localStore[k]
          return undefined
        },
      },
      sync: { get: async (k) => ({ [k]: sync[k] }) },
    },
  }
  // storage.local.remove is called with .catch() attached in the source
  browser.storage.local.remove = (k) => {
    delete localStore[k]
    return Promise.resolve()
  }
  browser.storage.local.set = (obj) => {
    Object.assign(localStore, obj)
    return Promise.resolve()
  }
  const api = new Function(
    'browser',
    'getSetting',
    'setSetting',
    'saveUiSetting',
    '_settingsHydrated',
    `${TABS_SRC}\nreturn { STEADY_HIDDEN_TABS, mcDefaultHiddenTabs, LEGACY_FRESH_HIDDEN_TABS, revealFreshInstallTabsOnce, unhideFeedOnce, hideSecondaryTabsOnce }`,
  )(
    browser,
    (k) => settings[k],
    (k, v) => {
      settings[k] = v
    },
    (k, v) => {
      settings[k] = v
      // saveUiSetting is what writes ui_settings in storage.sync (hiddenTabsRevealPending lives there)
      sync.ui_settings = { ...(sync.ui_settings || {}), [k]: v }
    },
    hydrated,
  )
  return { ...api, settings, localStore, sync }
}

const LEGACY = ['pinned', 'feed', 'whispers', 'mentions', 'modlog']

describe('fresh-install hidden tabs', () => {
  test('feed is NOT hidden on a fresh install', () => {
    const h = makeHarness({ hiddenTabs: ['pinned', 'modlog', 'discover'] })
    expect(h.mcDefaultHiddenTabs()).not.toContain('feed')
  })

  // whispers and mentions work with no heatsync account (the browser's own twitch/kick login),
  // so a signed-out first run must not start without them
  test('whispers and mentions are NOT hidden on a fresh install', () => {
    const h = makeHarness({ hiddenTabs: ['pinned', 'modlog', 'discover'] })
    expect(h.mcDefaultHiddenTabs()).not.toContain('whispers')
    expect(h.mcDefaultHiddenTabs()).not.toContain('mentions')
    expect(h.STEADY_HIDDEN_TABS).not.toContain('whispers')
    expect(h.STEADY_HIDDEN_TABS).not.toContain('mentions')
  })

  test('pinned, mod log and discover stay off until asked', () => {
    const h = makeHarness({ hiddenTabs: ['pinned', 'modlog', 'discover'] })
    expect([...h.mcDefaultHiddenTabs()].sort()).toEqual(['discover', 'modlog', 'pinned'])
  })
})

describe('unhideFeedOnce', () => {
  test('gives feed back to an install carrying the legacy set', async () => {
    const h = makeHarness({ hiddenTabs: [...LEGACY] })
    await h.unhideFeedOnce()
    expect(h.settings.hiddenTabs).not.toContain('feed')
    // only feed comes back here; the rest of the old stamp is revealFreshInstallTabsOnce's
    expect([...h.settings.hiddenTabs].sort()).toEqual(['mentions', 'modlog', 'pinned', 'whispers'])
  })

  test('runs exactly once', async () => {
    const h = makeHarness({ hiddenTabs: [...LEGACY] })
    await h.unhideFeedOnce()
    h.settings.hiddenTabs = [...LEGACY] // user re-hides feed deliberately
    await h.unhideFeedOnce()
    expect(h.settings.hiddenTabs).toContain('feed')
  })

  // Any manual edit leaves a set that is not an exact legacy match, so a
  // deliberate choice can never be overridden.
  test('reveals an install stamped with the current set, discover included', async () => {
    const h = makeHarness({
      hiddenTabs: ['pinned', 'whispers', 'mentions', 'modlog', 'discover'],
      sync: { ui_settings: { hiddenTabsRevealPending: true } },
    })
    await h.revealFreshInstallTabsOnce()
    expect([...h.settings.hiddenTabs].sort()).toEqual(['discover', 'modlog', 'pinned'])
  })

  test('leaves a customised set alone', async () => {
    const h = makeHarness({ hiddenTabs: ['feed', 'pinned'] })
    await h.unhideFeedOnce()
    expect(h.settings.hiddenTabs).toEqual(['feed', 'pinned'])
  })

  test('does nothing for an install that never had the legacy set', async () => {
    const h = makeHarness({ hiddenTabs: ['pinned', 'modlog', 'discover'] })
    await h.unhideFeedOnce()
    expect(h.settings.hiddenTabs).toEqual(['pinned', 'modlog', 'discover'])
  })
})

describe('revealFreshInstallTabsOnce', () => {
  test('still reveals an install stamped with the legacy set', async () => {
    const h = makeHarness({
      hiddenTabs: [...LEGACY],
      sync: { ui_settings: { hiddenTabsRevealPending: true } },
    })
    await h.revealFreshInstallTabsOnce()
    expect([...h.settings.hiddenTabs].sort()).toEqual(['discover', 'modlog', 'pinned'])
  })

  test('reveals an install stamped with the the previous set (no discover)', async () => {
    const h = makeHarness({
      hiddenTabs: ['pinned', 'whispers', 'mentions', 'modlog'],
      sync: { ui_settings: { hiddenTabsRevealPending: true } },
    })
    await h.revealFreshInstallTabsOnce()
    expect([...h.settings.hiddenTabs].sort()).toEqual(['discover', 'modlog', 'pinned'])
  })

  test('leaves a customised set alone', async () => {
    const h = makeHarness({
      hiddenTabs: ['modlog'],
      sync: { ui_settings: { hiddenTabsRevealPending: true } },
    })
    await h.revealFreshInstallTabsOnce()
    expect(h.settings.hiddenTabs).toEqual(['modlog'])
  })
})

// The fifth layer. Boot wraps loadAllSettings() in Promise.race(..., 5s); a slow
// chrome.storage.sync loses that race and init continues with an EMPTY settings
// cache, so getSetting('hiddenTabs') returns the ['pinned'] registry default
// rather than whatever the install actually has. Both one-shots used to consume
// their guard BEFORE reading, so an install that hit the slow path was left
// with no feed tab and no way to ever get one — permanently stranded by the very
// migration written to rescue it. These pin the retry.
describe('one-shots vs an unhydrated settings cache', () => {
  test('unhideFeedOnce does not burn its guard when settings never loaded', async () => {
    const h = makeHarness({ hiddenTabs: ['pinned', 'modlog', 'discover'], hydrated: false })
    await h.unhideFeedOnce()
    expect(h.localStore.hs_feed_unhidden_v2).toBeUndefined()
  })

  test('the retry actually restores feed on the next boot', async () => {
    const stranded = makeHarness({ hiddenTabs: ['pinned', 'modlog', 'discover'], hydrated: false })
    await stranded.unhideFeedOnce()
    // next boot, settings hydrate and the real legacy set is visible
    const h = makeHarness({ hiddenTabs: [...LEGACY], local: stranded.localStore })
    await h.unhideFeedOnce()
    expect(h.settings.hiddenTabs).not.toContain('feed')
    expect(h.localStore.hs_feed_unhidden_v2).toBe(true)
  })

  test('revealFreshInstallTabsOnce keeps its flag when settings never loaded', async () => {
    const h = makeHarness({
      hiddenTabs: ['pinned', 'modlog', 'discover'], // what an empty cache reads as, not what the install has
      sync: { ui_settings: { hiddenTabsRevealPending: true } },
      hydrated: false,
    })
    await h.revealFreshInstallTabsOnce()
    expect(h.sync.ui_settings.hiddenTabsRevealPending).toBe(true)
  })
})

// The repair pass. 1.7.65/66 shipped the guard-before-read bug, so by the time
// the fix reaches anyone every existing install has ALREADY run it — and the
// ones it stranded carry a burned v1 flag plus an untouched legacy set. Gating
// on hydration alone would leave exactly those users, the only users there are,
// broken forever. v2 is what actually rescues them.
describe('v2 repair of installs stranded by the 1.7.66 bug', () => {
  test('rescues an install the v1 one-shot burned without fixing', async () => {
    const h = makeHarness({
      hiddenTabs: [...LEGACY],
      local: { hs_feed_unhidden: true }, // v1 flag burned, feed never restored
    })
    await h.unhideFeedOnce()
    expect(h.settings.hiddenTabs).not.toContain('feed')
    expect(h.localStore.hs_feed_unhidden_v2).toBe(true)
  })

  test('is a no-op for an install v1 migrated correctly', async () => {
    const h = makeHarness({
      hiddenTabs: ['pinned', 'whispers', 'mentions', 'modlog'],
      local: { hs_feed_unhidden: true },
    })
    await h.unhideFeedOnce()
    expect(h.settings.hiddenTabs).toEqual(['pinned', 'whispers', 'mentions', 'modlog'])
  })

  test('does not re-fire once v2 has run', async () => {
    const h = makeHarness({ hiddenTabs: [...LEGACY], local: { hs_feed_unhidden_v2: true } })
    await h.unhideFeedOnce()
    expect(h.settings.hiddenTabs).toContain('feed')
  })
})

describe('hideSecondaryTabsOnce', () => {
  test('either older default gets mod log and discover hidden, once', async () => {
    for (const old of [['pinned'], ['pinned', 'modlog']]) {
      const h = makeHarness({ hiddenTabs: old })
      await h.hideSecondaryTabsOnce()
      expect([...h.settings.hiddenTabs].sort()).toEqual(['discover', 'modlog', 'pinned'])
      h.settings.hiddenTabs = old
      await h.hideSecondaryTabsOnce()
      expect(h.settings.hiddenTabs).toEqual(old)
    }
  })

  test('a list the user edited is never touched', async () => {
    const h = makeHarness({ hiddenTabs: ['feed', 'pinned'] })
    await h.hideSecondaryTabsOnce()
    expect(h.settings.hiddenTabs).toEqual(['feed', 'pinned'])
  })

  test('does not burn its guard when settings never loaded', async () => {
    const h = makeHarness({ hiddenTabs: ['pinned'], hydrated: false })
    await h.hideSecondaryTabsOnce()
    expect(h.settings.hiddenTabs).toEqual(['pinned'])
    expect(h.localStore.hs_secondary_tabs_hidden_v2).toBeUndefined()
  })
})

// An install from 1.7.181 (2026-12-07) that never signed in to heatsync, updated to the build that stops
// hiding whispers and mentions. 1.7.181's first boot stamped hiddenTabs with the five-tab set below and
// set ui_settings.hiddenTabsRevealPending, and only a heatsync login ever spent it. This is that stored
// state, replayed through the boot sequence main.js runs, signed out the whole time.
describe('an install stamped by 1.7.181 that never signed in', () => {
  const STAMP_1_7_181 = ['discover', 'whispers', 'mentions', 'pinned', 'modlog']
  const boot = async (h) => {
    await h.unhideFeedOnce()
    await h.hideSecondaryTabsOnce()
    await h.revealFreshInstallTabsOnce()
  }

  test('boot spends the restore itself, not a heatsync login', () => {
    const init = MAIN_SRC.slice(MAIN_SRC.indexOf('await unhideFeedOnce()'), MAIN_SRC.indexOf("_initMark('settings')"))
    expect(init).toContain('await revealFreshInstallTabsOnce()')
  })

  test('gets whispers and mentions back on the next boot, no login', async () => {
    const h = makeHarness({
      hiddenTabs: [...STAMP_1_7_181],
      sync: { ui_settings: { hiddenTabs: [...STAMP_1_7_181], hiddenTabsRevealPending: true } },
    })
    await boot(h)
    expect(h.settings.hiddenTabs).not.toContain('whispers')
    expect(h.settings.hiddenTabs).not.toContain('mentions')
    expect([...h.settings.hiddenTabs].sort()).toEqual(['discover', 'modlog', 'pinned'])
    expect(h.sync.ui_settings.hiddenTabsRevealPending).toBe(false)
  })

  test('a tab they hid themselves stays hidden', async () => {
    // they also hid feed: not the stamped set any more
    const mine = ['discover', 'whispers', 'mentions', 'pinned', 'modlog', 'feed']
    const h = makeHarness({
      hiddenTabs: [...mine],
      sync: { ui_settings: { hiddenTabs: [...mine], hiddenTabsRevealPending: true } },
    })
    await boot(h)
    expect(h.settings.hiddenTabs).toEqual(mine)
  })

  test('the oldest stamp (feed hidden too) comes back whole, once', async () => {
    const h = makeHarness({
      hiddenTabs: [...LEGACY],
      sync: { ui_settings: { hiddenTabs: [...LEGACY], hiddenTabsRevealPending: true } },
    })
    await boot(h)
    expect([...h.settings.hiddenTabs].sort()).toEqual(['discover', 'modlog', 'pinned'])
    // they hide whispers again on purpose: the spent flag keeps the next boot off it
    h.settings.hiddenTabs = ['whispers', 'discover', 'pinned', 'modlog', 'mentions']
    await boot(h)
    expect(h.settings.hiddenTabs).toContain('whispers')
  })

  test('a slow storage boot does not spend the flag', async () => {
    const slow = makeHarness({
      hiddenTabs: ['pinned', 'modlog', 'discover'],
      sync: { ui_settings: { hiddenTabs: [...STAMP_1_7_181], hiddenTabsRevealPending: true } },
      hydrated: false,
    })
    await boot(slow)
    const h = makeHarness({
      hiddenTabs: [...STAMP_1_7_181],
      local: slow.localStore,
      sync: slow.sync,
    })
    await boot(h)
    expect(h.settings.hiddenTabs).not.toContain('whispers')
  })
})
