/**
 * The account's privacy switches (public cross-platform id, hide chat-wrapped stats, hide lines from public logs,
 * delist channel logs, keep lines that say my name) live on the site (settings › safety › privacy). The panel no
 * longer mirrors them: no rows, no cache, no background save, no sign-in read. ONE line in the privacy section opens
 * the site's page, and only for someone signed in.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SETTINGS } from '../src/lib/settings-schema.js'
import { bgSource } from './bg-src.js'

const ROOT = join(import.meta.dir, '..')
const SRC = join(ROOT, 'src')
const UI = readFileSync(join(SRC, 'multichat', 'settings-ui.js'), 'utf8')
const SETTINGS_JS = readFileSync(join(SRC, 'multichat', 'main-settings.js'), 'utf8')
const BG = bgSource()
const GONE = [
  'hs_public_cross_platform',
  'hs_hide_chatter_stats',
  'hs_hide_chat_logs',
  'hs_delist_channel_logs',
  'hs_own_name_alerts',
  'hs_acct_loaded',
]

describe('the mirror is gone', () => {
  test('none of the six keys is a setting, and no account-only flag is left on any entry', () => {
    const keys = new Set(SETTINGS.map((d) => d.key))
    for (const k of GONE) expect(keys.has(k)).toBe(false)
    expect(SETTINGS.filter((d) => d.account || d.accountFirst || d.accountKey || d.apply === 'accountPref')).toEqual([])
  })
  test('the account-rows module, its applier, its message and its background cache are gone', () => {
    expect(existsSync(join(SRC, 'multichat', 'account-rows-ui.js'))).toBe(false)
    expect(readFileSync(join(ROOT, 'build.js'), 'utf8')).not.toContain('account-rows-ui.js')
    expect(UI).not.toContain('acctNoteRows')
    expect(SETTINGS_JS).not.toContain('accountPref')
    for (const w of ['acct_pref', 'accountPrefSet', 'accountPrefsRefresh', 'ACCOUNT_PREF_CACHE', 'hs_acct_read_at'])
      expect(BG).not.toContain(w)
  })
  test("an old build's copies are swept off the device", () => {
    const list = SETTINGS_JS.slice(
      SETTINGS_JS.indexOf('const ORPHAN_LOCAL_KEYS'),
      SETTINGS_JS.indexOf(']\n', SETTINGS_JS.indexOf('const ORPHAN_LOCAL_KEYS')),
    )
    for (const k of GONE) expect(list).toContain(`'${k}'`)
  })
})

describe('the one line', () => {
  function rows(signedIn) {
    const a = UI.indexOf('const _SITE_DOORS = [')
    const b = UI.indexOf('\n}\n', UI.indexOf('function _siteDoorRows(')) + 3
    const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
    const scope = { t: (k) => k, escapeHtml, hsAuthToken: signedIn ? 'tok' : false }
    return new Function('scope', `with (scope) { ${UI.slice(a, b)}\nreturn _siteDoorRows() }`)(scope)
  }
  test('signed in: a link to the site safety page, new tab, no opener, found by the old switch names', () => {
    const r = rows(true).find((x) => x.id === 'door_privacy')
    expect(r.html).toContain(
      '<a href="https://heatsync.org/settings/safety" target="_blank" rel="noopener noreferrer">',
    )
    for (const w of ['privacy', 'chatter stats', 'delist', 'own name', 'heatsync.org']) expect(r.hay).toContain(w)
  })
  test('signed out: nothing, as the switches showed nothing but a note before; the other two doors stay', () => {
    expect(rows(false).map((x) => x.id)).toEqual(['door_erase', 'door_account'])
    expect(rows(true).map((x) => x.id)).toEqual(['door_privacy', 'door_erase', 'door_account'])
  })
})
