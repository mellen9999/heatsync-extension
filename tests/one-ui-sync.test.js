/** the settings sync key lists and sanitiser are written once; pages and the worker both take that file */
import { expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'
import { buildList, definedIn } from './helpers/one-copy.js'

test('one copy of the sync rules, in every bundle', () => {
  const names = [
    'UI_SYNC_BLOCKLIST',
    'DEVICE_LOCAL_KEYS',
    'RETIRED_UI_KEYS',
    'OVERFLOW_MIRROR_KEYS',
    'LARGE_KEY_SYNC_MAX',
    'estimateSettingSize',
    'sanitizeUiSettings',
  ]
  for (const name of names) {
    expect(definedIn(name)).toEqual(['src/lib/ui-sync.js'])
    expect(bgSource()).toMatch(new RegExp(`^(const|function) ${name}\\b`, 'm'))
  }
  for (const list of ['LIB_ORDER', 'LIB_CORE', 'BG_LIB']) expect(buildList(list)).toContain("'ui-sync.js'")
})
