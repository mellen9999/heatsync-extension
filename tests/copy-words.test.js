import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ALLOW, scan, words } from '../scripts/check-copy-words.ts'

// the gate (scripts/check-copy-words.ts) reads a fixed list of copy paths. these tests run it on
// the real tree, and on a made-up tree to show it catches each retired word, in english and in a
// locale's own word, and lets the short allowlist through.
const root = join(import.meta.dir, '..')

function tree(files) {
  const dir = mkdtempSync(join(tmpdir(), 'copywords-'))
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true })
    writeFileSync(join(dir, p), typeof body === 'string' ? body : JSON.stringify(body))
  }
  return dir
}
const msgs = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { message: v }]))
const hits = (files) => {
  const dir = tree({ 'src/_locales/en/messages.json': msgs({}), ...files })
  try {
    return scan(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('the real tree has no retired word in any copy path', () => {
  expect(scan(root)).toEqual([])
})

describe('the gate catches each retired word', () => {
  test('inventory, slots, 5,000 and "bring your emotes" in a locale message', () => {
    const h = hits({
      'src/_locales/en/messages.json': msgs({
        a: 'add to inventory',
        b: 'move to slot',
        c: 'a free 5,000-slot list',
        d: 'bring your emotes',
        e: 'the 5000 cap',
        f: 'fine: saved on your device',
      }),
    })
    expect(h.map((x) => x.at).sort()).toEqual(['a', 'b', 'c', 'c', 'd', 'e'])
  })

  test('the number in every way a locale writes it', () => {
    for (const n of ['5,000', '5.000', '5000', '5 000', '5 000', '5 000']) {
      const h = hits({ 'README.md': `up to ${n} emotes` })
      expect(h.length, n).toBe(1)
    }
    expect(hits({ 'README.md': 'a 15,000 viewer channel and 25000 followers' })).toEqual([])
  })

  test("a locale's own word for inventory", () => {
    const cases = {
      de: 'dein Inventar',
      ru: 'твой инвентарь',
      ja: 'インベントリ',
      fr: 'ton inventaire',
      pt_BR: 'no inventário',
      ar: 'مخزون مجاني',
      he: 'מלאי חינמי',
    }
    for (const [loc, m] of Object.entries(cases)) {
      const h = hits({ [`src/_locales/${loc}/messages.json`]: msgs({ k: m }) })
      expect(h.length, loc).toBe(1)
    }
    // a word that only looks close: hebrew "filled" is not "inventory"
    expect(hits({ 'src/_locales/he/messages.json': msgs({ k: 'מתמלאים' }) })).toEqual([])
  })

  test('the readme, the store text, the translated descriptions, the pages and the package description', () => {
    const h = hits({
      'README.md': 'your inventory',
      'docs/STORE-LISTING.md': 'a 5,000-slot list',
      'docs/store-listing-kit/long.txt': 'move to slot',
      'docs/store-description/de.txt': 'ein Inventar',
      'chrome/popup.html': '<p>inventory</p>',
      'package.json': { description: 'free 5,000 slots' },
      'src/_locales/de/messages.json': msgs({}),
      'tools/patches/de.json': { x: 'dein Inventar' },
    })
    expect(new Set(h.map((x) => x.file))).toEqual(
      new Set([
        'README.md',
        'docs/STORE-LISTING.md',
        'docs/store-listing-kit/long.txt',
        'docs/store-description/de.txt',
        'chrome/popup.html',
        'package.json',
        'tools/patches/de.json',
      ]),
    )
  })

  test('code, changelog and the internal maps are not copy', () => {
    expect(
      hits({
        'CHANGELOG.md': 'the 5,000 slot inventory',
        'docs/emote-law-map.md': 'inventory',
        'src/lib/x.js': "const inventory = 'slot'",
      }),
    ).toEqual([])
  })
})

describe('the allowlist stays short and true', () => {
  const locales = readdirSync(join(root, 'src/_locales'))
  const entries = ALLOW.flatMap((a) =>
    locales
      .filter((l) => (a.file.endsWith('*') ? true : a.file.includes(`/${l}/`)))
      .map((l) => ({
        a,
        l,
        m: JSON.parse(readFileSync(join(root, `src/_locales/${l}/messages.json`), 'utf8'))[a.key],
      })),
  )

  test('every entry says why', () => {
    expect(ALLOW.length).toBeLessThanOrEqual(5)
    for (const a of ALLOW) expect(a.why.length, a.key ?? a.file).toBeGreaterThan(20)
  })

  test('every entry still hides something: its key exists and says a retired word', () => {
    for (const a of ALLOW) {
      const says = entries.filter((e) => e.a === a && e.m && words(e.m.message, e.l === 'en' ? null : e.l).length)
      expect(says.length, a.key ?? a.file).toBeGreaterThan(0)
    }
  })
})

test('the cycle tooltip names the list "yours", not an inventory', () => {
  const s = readFileSync(join(root, 'src/content/autocomplete-hook.js'), 'utf8')
  expect(s).not.toMatch(/'your inventory'/)
  expect(s).toMatch(/tier === 1 \? 'yours'/)
})

test('no line says an account is needed to save or use your emotes', () => {
  const en = JSON.parse(readFileSync(join(root, 'src/_locales/en/messages.json'), 'utf8'))
  for (const k of ['btn_login_save_emotes', 'cs_login_manage']) {
    expect(en[k].message, k).toBe('sign in to keep your emotes everywhere')
  }
  // the three lines that said "log in to use / add / work for everyone" are gone, not reworded
  for (const k of ['btn_auth_login', 'btn_auth_save_emotes', 'mc_pa_emote_login']) expect(en[k], k).toBeUndefined()
  // and every language says what english says
  for (const loc of readdirSync(join(root, 'src/_locales'))) {
    const m = JSON.parse(readFileSync(join(root, `src/_locales/${loc}/messages.json`), 'utf8'))
    for (const k of ['btn_login_save_emotes']) expect(m[k].message, `${loc} ${k}`).toBe(m.cs_login_manage.message)
  }
})
