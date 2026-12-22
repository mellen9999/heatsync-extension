/**
 * Runs shared/emote-list.vectors.json against shared/emote-list.ts, and holds the promises the list makes on
 * random lists (a union never loses a picture and answers the same twice; a code reads back as it was made and
 * a mangled paste never reads at all).
 *
 * The same file is copied whole into the extension, the desktop app and the terminal client when each adopts
 * the list, and each runs it against its own port. A kind or a field this runner does not know is a failure,
 * never a skip: a client that silently ignored a new rule would pass while breaking it.
 */
import { describe, it, expect } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  CODE_MAX, CODE_MESSAGES, FAV_MAX, LIST_MAX, NAME_MAX, CODE_PREFIX,
  cleanList, cleanEntry, crc32, decodeCode, encodeCode, entryKey, freeWord, isWord, lawEntry, planUnion,
  type ListEntry,
} from '../shared/emote-list'
import { rng } from './helpers/emote-world'
import { createHash } from 'node:crypto'

// read as data, never imported: a name may be `__proto__`
const raw = readFileSync(resolve(process.cwd(), 'shared/emote-list.vectors.json'))
const file = JSON.parse(raw.toString('utf8')) as { version: number; limits: Record<string, unknown>; cases: Case[] }
type Case = Record<string, any>

const KNOWN: Record<string, readonly string[]> = {
  clean: ['kind', 'name', 'in', 'opts', 'expect'],
  union: ['kind', 'name', 'held', 'other', 'opts', 'idempotent', 'expect'],
  crc: ['kind', 'name', 'text', 'expect'],
  encode: ['kind', 'name', 'list', 'expect'],
  decode: ['kind', 'name', 'text', 'opts', 'expect'],
}
const OPTS: Record<string, readonly string[]> = {
  clean: ['max'],
  union: ['max', 'maxFavs', 'maxBytes', 'sizes'],
  decode: ['maxChars', 'maxEntries', 'maxFavs'],
}

function known(obj: object, allowed: readonly string[], where: string) {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) throw new Error(`${where}: field "${k}" is not one this runner understands`)
}

function unionOpts(c: Case) {
  const o = c.opts || {}
  const sizes: Record<string, number> | undefined = o.sizes
  return { max: o.max, maxFavs: o.maxFavs, maxBytes: o.maxBytes, size: sizes ? (k: string) => (Object.prototype.hasOwnProperty.call(sizes, k) ? sizes[k] : 0) : undefined }
}

function run(c: Case): unknown {
  if (!KNOWN[c.kind]) throw new Error(`case kind "${c.kind}" is not one this runner understands`)
  known(c, KNOWN[c.kind], c.name)
  if (c.opts) known(c.opts, OPTS[c.kind] || [], `${c.name} opts`)
  if (c.kind === 'clean') return cleanList(c.in, c.opts?.max)
  if (c.kind === 'crc') return crc32(c.text)
  if (c.kind === 'encode') return encodeCode(c.list)
  if (c.kind === 'decode') {
    const d = decodeCode(c.text, c.opts)
    if (!d.ok) expect(d.message, `${c.name}: the message is the kind's sentence`).toBe(CODE_MESSAGES[d.kind])
    return d.ok ? d : { ok: false, kind: d.kind }
  }
  const plan = planUnion(c.held, c.other, unionOpts(c))
  if (c.idempotent) {
    // the same picture lists again after a dropped connection: the retry answers the same list and posts nothing
    const again = planUnion({ entries: plan.entries, favs: plan.favs }, c.other, unionOpts(c))
    expect(again.entries, `${c.name}: a retry changes the list`).toEqual(plan.entries)
    expect(again.post, `${c.name}: a retry posts again`).toEqual([])
    expect(again.favs).toEqual(plan.favs)
  }
  return plan
}

describe('emote list — the vector file', () => {
  it('holds the limits this code implements', () => {
    expect(file.limits).toEqual({ list: LIST_MAX, favs: FAV_MAX, name: NAME_MAX, code: CODE_MAX, prefix: CODE_PREFIX })
  })

  it('names every case once', () => {
    const names = file.cases.map(c => c.name)
    expect(new Set(names).size).toBe(names.length)
  })

  it('covers every job, with the cases the design lists', () => {
    const count = (kind: string) => file.cases.filter(c => c.kind === kind).length
    expect([...new Set(file.cases.map(c => c.kind))].sort()).toEqual(['clean', 'crc', 'decode', 'encode', 'union'])
    expect(count('clean')).toBeGreaterThanOrEqual(8)
    expect(count('union')).toBeGreaterThanOrEqual(15)
    expect(count('decode') + count('encode')).toBeGreaterThanOrEqual(30)
  })

  for (const c of file.cases) {
    it(`${c.kind}: ${c.name}`, () => {
      expect(run(c)).toEqual(c.expect)
    })
  }

  it('refuses a case it does not understand instead of skipping it', () => {
    expect(() => run({ kind: 'rank', name: 'x' })).toThrow(/not one this runner understands/)
    expect(() => run({ kind: 'clean', name: 'x', in: [], mx: 1, expect: {} })).toThrow(/field "mx"/)
    expect(() => run({ kind: 'union', name: 'x', held: {}, other: {}, opts: { maxx: 1 }, expect: {} })).toThrow(/field "maxx"/)
  })

  it('is in the ledger as its last line, so the audit can tell a client that has not ported it from one edited by hand', () => {
    const lines = readFileSync('shared/emote-list.vectors.history', 'utf8').split('\n').filter(l => l.trim() && !l.startsWith('#'))
    expect(lines.every(l => /^[0-9a-f]{64}\s+\d{4}-\d{2}-\d{2}\s+\S/.test(l))).toBe(true)
    expect(lines.at(-1)?.slice(0, 64), 'the vector file is not the last version the ledger lists: sync it from the site, never edit it').toBe(createHash('sha256').update(raw).digest('hex'))
  })
})

// ── promises, on random lists ────────────────────────────────────────────────

const HEX = '0123456789abcdef'
const NAMES = ['KEKW', 'kekw', 'Pog', 'pog', 'pog2', 'cat', 'Cat', 'x', 'é😀', 'a:b;c|d%e=', '__proto__', 'Éa', 'éa']

function randomEntry(rand: () => number, pool = 14): ListEntry {
  const i = Math.floor(rand() * pool)
  const p = (['7tv', 'bttv', 'ffz', 'hs'] as const)[i % 4]
  const id = p === 'ffz' ? String(100 + i) : p === 'hs' ? `ab12cd${HEX[i % 16]}${HEX[(i >> 2) % 16]}` : `60a1b2c3d4e5f60718293a${HEX[i % 16]}${HEX[(i >> 1) % 16]}`
  const e: ListEntry = { p, id, n: NAMES[Math.floor(rand() * NAMES.length)] }
  if (rand() < 0.4) e.a = NAMES[Math.floor(rand() * NAMES.length)]
  if (rand() < 0.2) e.z = true
  return cleanEntry(e)!.entry
}
const randomList = (rand: () => number, max = 10): ListEntry[] => cleanList(Array.from({ length: Math.floor(rand() * (max + 1)) }, () => randomEntry(rand)), 5000).entries
const word = (e: ListEntry) => (e.a ?? e.n).toLowerCase()

describe('emote list — promises', () => {
  const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1)

  it('a union keeps every picture of both sides, the held list as it was, and gives no two new entries one word', () => {
    for (const seed of SEEDS) {
      const rand = rng(seed)
      // a held list is a real list: its words are its own (the server holds that), so build one that has no clash
      const held = planUnion({ entries: [] }, { entries: randomList(rand) }).entries
      const other = randomList(rand)
      const plan = planUnion({ entries: held }, { entries: other })
      expect(plan.entries.slice(0, held.length), `seed ${seed}`).toEqual(held)
      const have = new Set([...plan.entries, ...plan.left].map(entryKey))
      for (const e of [...held, ...other]) expect(have.has(entryKey(e)), `seed ${seed}: ${entryKey(e)} lost`).toBe(true)
      const words = plan.entries.map(word)
      expect(new Set(words).size, `seed ${seed}: one word, two pictures`).toBe(words.length)
      // retrying posts nothing and changes nothing
      const again = planUnion({ entries: plan.entries }, { entries: other })
      expect(again.entries, `seed ${seed}`).toEqual(plan.entries)
      expect(again.post).toEqual([])
      // a name never changes: only an alias is ever given
      for (const e of plan.post) expect(other.find(o => entryKey(o) === entryKey(e))?.n).toBe(e.n)
    }
  })

  it('a code reads back as the list it was made from, in the one order, and never carries a url or an id of a person', () => {
    for (const seed of SEEDS) {
      const rand = rng(seed * 31)
      const entries = randomList(rand, 40)
      const favs = entries.filter(() => rand() < 0.3).map(entryKey)
      const code = encodeCode({ entries, favs })
      const back = decodeCode(code)
      expect(back.ok, `seed ${seed}`).toBe(true)
      if (!back.ok) continue
      expect(new Set(back.list.entries.map(entryKey))).toEqual(new Set(entries.map(entryKey)))
      expect(back.list.favs).toEqual(favs)
      for (const e of entries) expect(back.list.entries.find(o => entryKey(o) === entryKey(e))).toEqual(e)
      // one list is one code, whatever order it was held in
      expect(encodeCode({ entries: [...entries].reverse(), favs })).toBe(code)
      expect(code).not.toMatch(/https?:|\s/)
      expect(code.length).toBeLessThan(CODE_MAX)
    }
  })

  it('a mangled paste never reads: every cut and every changed character is caught', () => {
    for (const seed of SEEDS.slice(0, 40)) {
      const rand = rng(seed * 17)
      const code = encodeCode({ entries: randomList(rand, 6), favs: [] })
      for (let n = 0; n < code.length; n++) expect(decodeCode(code.slice(0, n)).ok, `seed ${seed} cut at ${n}`).toBe(false)
      for (let at = 0; at < code.length; at++) {
        const ch = code[at] === 'a' ? 'b' : 'a'
        expect(decodeCode(code.slice(0, at) + ch + code.slice(at + 1)).ok, `seed ${seed} changed at ${at}`).toBe(false)
      }
    }
  })

  it('crc32 is the zlib one', () => {
    expect(crc32('123456789')).toBe('cbf43926')
    expect(crc32('')).toBe('00000000')
  })

  it('a free word fits its suffix and is never taken', () => {
    const taken = new Set(['a', 'a2', 'a3'])
    expect(freeWord(taken, 'a')).toBe('a4')
    expect(freeWord(new Set(['x'.repeat(49) + '2']), 'x'.repeat(50))).toBe('x'.repeat(49) + '3')
    expect(freeWord(new Set(), 'é😀'.repeat(24)).length).toBeLessThanOrEqual(NAME_MAX)
  })

  it('a word is one token of valid text', () => {
    for (const bad of ['', ' ', 'a b', 'a\tb', 'a\nb', 'x'.repeat(51), '\ud800', 'a\udc00', '\x00', '\x7f', 5, null, undefined]) expect(isWord(bad), String(bad)).toBe(false)
    for (const ok of ['x', 'x'.repeat(50), '__proto__', 'é😀', '%:;|=']) expect(isWord(ok), ok).toBe(true)
  })

  it('an entry becomes the law\'s emote: the alias is the word you type, the picture\'s name is `real`', () => {
    expect(lawEntry({ p: '7tv', id: 'a'.repeat(24), n: 'KEKW', a: 'kek', z: true })).toEqual({ key: `7tv:${'a'.repeat(24)}`, name: 'kek', provider: '7tv', id: 'a'.repeat(24), real: 'KEKW', zeroWidth: true })
    expect(lawEntry({ p: 'hs', id: 'ab12cd34', n: 'mine' })).toEqual({ key: 'hs:ab12cd34', name: 'mine', provider: 'hs', id: 'ab12cd34' })
  })
})
