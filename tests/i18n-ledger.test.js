// the translation ledger (tests/i18n-ledger.tsv): an english edit that no translation followed
// fails here until the key is re-translated in every language, or named as "same meaning".
// 12-16: 16 lines said the opposite of the english in 33 languages and nothing went red.
// When this fails, the message names the command to run.
import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  behindMessage,
  check,
  classify,
  fnv1a,
  hashAll,
  parse,
  refresh,
  render,
  staleMessage,
} from '../scripts/lib/i18n-ledger.mjs'

const ROOT = join(import.meta.dir, '..', 'src', '_locales')
const LEDGER = join(import.meta.dir, 'i18n-ledger.tsv')

test('the ledger matches the locale files', () => {
  expect(check(ROOT, LEDGER).lines).toEqual([])
})

test('fnv-1a 32 reads the known vectors, over utf-8 bytes', () => {
  expect(fnv1a(Buffer.from(''))).toBe('811c9dc5')
  expect(fnv1a(Buffer.from('a'))).toBe('e40c292c')
  expect(fnv1a(Buffer.from('foobar'))).toBe('bf9cf968')
  expect(fnv1a(Buffer.from('é', 'utf8'))).toBe(fnv1a(Buffer.from([0xc3, 0xa9])))
})

const loc = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { message: v }]))
const base = () => ({
  en: loc({ a: 'one', b: 'two' }),
  de: loc({ a: 'eins', b: 'zwei' }),
  fr: loc({ a: 'un', b: 'deux' }),
})
const rows = (l) => hashAll(l)

test('the hash reads every locale in code order, and a missing line as empty', () => {
  const l = base()
  const flipped = { en: l.en, fr: l.fr, de: l.de }
  expect(rows(flipped).get('a')).toEqual(rows(l).get('a'))
  const missing = { ...l, fr: loc({ b: 'deux' }) }
  expect(rows(missing).get('a').tr).not.toBe(rows(l).get('a').tr)
  expect(rows(missing).get('b')).toEqual(rows(l).get('b'))
  // the code is part of the hash: the same words under another code are another translation
  expect(rows({ en: l.en, de: l.de, es: l.fr }).get('a').tr).not.toBe(rows(l).get('a').tr)
})

test('classify: nothing changed is in sync', () => {
  const r = classify(rows(base()), rows(base()))
  expect(Object.values(r).flat()).toEqual([])
})

test('classify: english changed, no translation did = stale', () => {
  const l = base()
  const edited = { ...l, en: loc({ a: 'ONE', b: 'two' }) }
  const r = classify(rows(l), rows(edited))
  expect(r.stale).toEqual(['a'])
  expect(Object.values({ ...r, stale: [] }).flat()).toEqual([])
  expect(staleMessage(r)).toContain('the english of a changed and no translation did')
  expect(staleMessage(r)).toContain('--same a')
})

test('classify: english and a translation both changed = the ledger is behind, not stale', () => {
  const l = base()
  const edited = { en: loc({ a: 'ONE', b: 'two' }), de: loc({ a: 'EINS', b: 'zwei' }), fr: l.fr }
  const r = classify(rows(l), rows(edited))
  expect(r.both).toEqual(['a'])
  expect(r.stale).toEqual([])
  expect(behindMessage(r)).toContain('run `bun scripts/i18n-ledger.mjs`')
})

test('classify: a translation alone changed', () => {
  const l = base()
  const r = classify(rows(l), rows({ ...l, fr: loc({ a: 'uno', b: 'deux' }) }))
  expect(r.translation).toEqual(['a'])
  expect(r.stale).toEqual([])
})

test('classify: a new key and a removed key', () => {
  const l = base()
  const grown = { en: loc({ a: 'one', b: 'two', c: 'three' }), de: l.de, fr: l.fr }
  expect(classify(rows(l), rows(grown)).added).toEqual(['c'])
  expect(classify(rows(grown), rows(l)).removed).toEqual(['c'])
  const r = classify(rows(l), rows(grown))
  expect(r.stale).toEqual([])
})

test('classify: a stale key named as the same meaning is not stale', () => {
  const l = base()
  const edited = { ...l, en: loc({ a: 'One', b: 'two' }) }
  const r = classify(rows(l), rows(edited), ['a'])
  expect(r.stale).toEqual([])
  expect(r.sameMeaning).toEqual(['a'])
  expect(staleMessage(r)).toBe('')
  expect(behindMessage(r)).toContain('same meaning: a')
})

test('a message lists ten keys and counts the rest', () => {
  const keys = Array.from({ length: 13 }, (_, i) => `k${String(i).padStart(2, '0')}`)
  const en = loc(Object.fromEntries(keys.map((k) => [k, 'x'])))
  const de = loc(Object.fromEntries(keys.map((k) => [k, 'y'])))
  const edited = loc(Object.fromEntries(keys.map((k) => [k, 'z'])))
  const msg = staleMessage(classify(rows({ en, de }), rows({ en: edited, de })))
  expect(msg).toContain('k09 +3 more')
  expect(msg).not.toContain('k10')
})

test('the file round-trips, sorted by key, with a header that names the command', () => {
  const text = render(rows({ en: loc({ b: '1', a: '2', B: '3' }), de: loc({}) }))
  expect(text.startsWith('#')).toBe(true)
  expect(text).toContain('bun scripts/i18n-ledger.mjs')
  expect(parse(text).size).toBe(3)
  expect(
    text
      .split('\n')
      .filter((x) => x && !x.startsWith('#'))
      .map((x) => x.split('\t')[0]),
  ).toEqual(['B', 'a', 'b'])
  expect(text.endsWith('\n')).toBe(true)
  expect(() => parse('a\tzz\tzz\n')).toThrow()
  expect(() => parse('a\t00000000\t00000000\na\t00000000\t00000000\n')).toThrow()
})

test('the refresh refuses a stale key, takes it once named, and leaves the file alone when it refuses', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-ledger-'))
  try {
    const write = (l) => {
      for (const [code, msgs] of Object.entries(l)) {
        mkdirSync(join(dir, code), { recursive: true })
        writeFileSync(join(dir, code, 'messages.json'), JSON.stringify(msgs))
      }
    }
    const file = join(dir, 'ledger.tsv')
    const l = base()
    write(l)
    expect(refresh(dir, file)).toBe(2)
    expect(check(dir, file).lines).toEqual([])
    write({ ...l, en: loc({ a: 'ONE', b: 'two' }) })
    expect(check(dir, file).lines[0]).toContain('the english of a changed and no translation did')
    const before = readFileSync(file, 'utf8')
    expect(() => refresh(dir, file)).toThrow(/no translation did/)
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(() => refresh(dir, file, ['b'])).toThrow(/no translation did/)
    write({ ...l, en: loc({ a: 'ONE', b: 'two' }), de: loc({ a: 'EINS', b: 'zwei' }) })
    expect(check(dir, file).lines[0]).toContain('the ledger is behind')
    expect(refresh(dir, file)).toBe(2)
    expect(check(dir, file).lines).toEqual([])
    write({ ...l, en: loc({ a: 'One', b: 'two' }), de: loc({ a: 'EINS', b: 'zwei' }) })
    expect(() => refresh(dir, file, ['a', 'b'])).toThrow(/b not stale/)
    expect(() => refresh(dir, file)).toThrow()
    expect(refresh(dir, file, ['a'])).toBe(2)
    expect(check(dir, file).lines).toEqual([])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
