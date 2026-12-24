/**
 * Erasing your chat lines, exporting your data and deleting the account are pages of the site (heatsync.org/erase,
 * heatsync.org/settings), not settings. The privacy section says where they live in one plain line each and links
 * there, the way the paint builder's row does: found by search, reachable with j/k, opened with Enter, in every
 * language. The row builder is carved out of settings-ui.js and run against stubbed globals.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const UI = read('src', 'multichat', 'settings-ui.js')
const en = JSON.parse(read('src', '_locales', 'en', 'messages.json'))

function rig(strings = {}) {
  const a = UI.indexOf('const _SITE_DOORS = [')
  const b = UI.indexOf('\n}\n', UI.indexOf('function _siteDoorRows(')) + 3
  const escapeHtml = (s) =>
    String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const scope = { t: (k) => strings[k] ?? k, escapeHtml, hsAuthToken: false }
  return new Function('scope', `with (scope) { ${UI.slice(a, b)}\nreturn { _SITE_DOORS, _siteDoorRows } }`)(scope)
}

describe('the rows', () => {
  test('plain lines (the privacy one only signed in), each a link to a fixed page of the site: new tab, no opener', () => {
    const r = rig({ mc_set_door_erase: 'erase line', mc_set_door_account: 'account line' })
    const rows = r._siteDoorRows()
    expect(rows.length).toBe(2)
    expect(rows[0].html).toContain('<a href="https://heatsync.org/erase" target="_blank" rel="noopener noreferrer">')
    expect(rows[1].html).toContain('<a href="https://heatsync.org/settings" target="_blank" rel="noopener noreferrer">')
    expect(rows[0].html).toContain('erase line')
    expect(rows[1].html).toContain('account line')
    expect(rows.map((x) => x.html.match(/<a /g)?.length)).toEqual([1, 1])
    expect(r._SITE_DOORS.map((d) => d.id)).toEqual(['door_privacy', 'door_erase', 'door_account'])
  })

  test('the urls are https, on the site, and never built from data', () => {
    for (const d of rig()._SITE_DOORS) expect(d.url).toMatch(/^https:\/\/heatsync\.org\/[a-z]+(\/[a-z]+)?$/)
  })

  test('a locale string is data: its text is escaped', () => {
    const rows = rig({ mc_set_door_erase: '<img src=x onerror=alert(1)> "q"' })._siteDoorRows()
    expect(rows[0].html).not.toContain('<img')
    expect(rows[0].html).toContain('&lt;img')
  })

  test('search finds them by what they say and by the words for the right', () => {
    const [erase, account] = rig({
      mc_set_door_erase: 'remove your chat lines from the public logs on heatsync.org · no account needed',
      mc_set_door_account: 'export your data or delete your account on heatsync.org',
    })._siteDoorRows()
    for (const w of ['erase', 'remove', 'logs', 'archive', 'privacy', 'heatsync.org']) expect(erase.hay).toContain(w)
    for (const w of ['export', 'delete', 'account', 'data', 'gdpr', 'privacy', 'heatsync.org'])
      expect(account.hay).toContain(w)
    expect(erase.hay).toBe(erase.hay.toLowerCase())
  })

  test('the lines are the shipped en strings: lowercase, one line, saying where and what', () => {
    expect(en.mc_set_door_erase.message).toBe(
      'remove your chat lines from the public logs on heatsync.org · no account needed',
    )
    expect(en.mc_set_door_account.message).toBe('export your data or delete your account on heatsync.org')
    for (const k of ['mc_set_door_erase', 'mc_set_door_account'])
      expect(en[k].message).toBe(en[k].message.toLowerCase())
  })
})

describe('wired', () => {
  test('in the privacy section of the filters pane, made if no privacy switch is in the view', () => {
    expect(UI).toMatch(/if \(cat === 'filters' && \(!only \|\| only\.indexOf\('privacy'\) !== -1\)\) \{/)
    expect(UI).toContain("priv = { title: t('lib_sec_privacy'), id: 'privacy', rows: [] }")
    expect(UI).toContain('priv.rows.push.apply(priv.rows, _siteDoorRows())')
  })

  test('the filters pane draws the privacy section at all (it was left off the pane list, so nothing in it ever showed)', () => {
    expect(UI).toMatch(/_regSections\(cat, \['content', 'messages', 'privacy'\]\)/)
  })

  test('a search for them finds them and jumps to the privacy section', () => {
    expect(UI).toMatch(
      /_rowMatches\(d\.hay, tokens\)[\s\S]{1,400}data-set-jump="filters\|' \+\s*escapeHtml\(t\('lib_sec_privacy'\)\)/,
    )
  })

  test('Enter on the focused row opens the link', () => {
    expect(UI).toContain(
      "if (_SITE_DOORS.some((d) => d.id === row.dataset.setRow)) row.querySelector('a[href]')?.click()",
    )
  })

  test('every new line is in all 34 catalogs', () => {
    const dirs = readdirSync(join(ROOT, 'src', '_locales'))
    expect(dirs.length).toBe(34)
    for (const d of dirs) {
      const cat = JSON.parse(read('src', '_locales', d, 'messages.json'))
      for (const k of ['mc_set_door_erase', 'mc_set_door_account']) expect(cat[k]?.message, `${d}.${k}`).toBeTruthy()
    }
  })
})
