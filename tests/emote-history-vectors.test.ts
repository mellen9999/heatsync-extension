/**
 * Runs shared/emote-history.vectors.json against shared/emote-history.ts, and holds the promises the trail makes on
 * random changes (undo then redo is the same list; no picture is ever lost between the list, the trail's snapshots and
 * removed; a stored state reads back as it was).
 *
 * The same file is copied whole into the extension, the desktop app and the terminal client when each adopts it,
 * and each runs it against its own port. A kind, an op or a field this runner does not know is a failure, never a
 * skip: a client that silently ignored a new rule would pass while breaking it.
 */
import { describe, it, expect } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { entryKey, type ListEntry } from '../shared/emote-list'
import {
  REMOVED_MAX, SETS_MAX, SET_NAME_MAX, SNAP_BUDGET, UNDO_MAX,
  applySet, decodeHistory, deleteSet, emptyHistory, encodeHistory, forgetTrail, record, redo, restore, saveSet, undo,
  type History,
} from '../shared/emote-history'
import { rng } from './helpers/emote-world'
import { createHash } from 'node:crypto'

const raw = readFileSync(resolve(process.cwd(), 'shared/emote-history.vectors.json'))
const file = JSON.parse(raw.toString('utf8')) as { version: number; limits: Record<string, unknown>; cases: Case[] }
type Case = Record<string, any>

const KNOWN: Record<string, readonly string[]> = {
  session: ['kind', 'name', 'start', 'steps'],
  store: ['kind', 'name', 'text', 'in', 'expect'],
  roundtrip: ['kind', 'name', 'state'],
}
const STEP: Record<string, readonly string[]> = {
  change: ['do', 'to', 'expect'],
  undo: ['do', 'expect'],
  redo: ['do', 'expect'],
  restore: ['do', 'key', 'max', 'expect'],
  saveset: ['do', 'name', 'expect'],
  applyset: ['do', 'name', 'max', 'expect'],
  deleteset: ['do', 'name', 'expect'],
  forget: ['do', 'expect'],
  churn: ['do', 'n', 'expect'],
  fill: ['do', 'n', 'expect'],
  droplast: ['do', 'times', 'expect'],
}
const EXPECT = ['ok', 'why', 'entries', 'undo', 'redo', 'removed', 'sets', 'word', 'wordRenamed', 'added', 'have', 'renamedN', 'left', 'removedCount', 'removedFirst']
const STORE_EXPECT = ['bad', 'undo', 'redo', 'removed', 'sets', 'lastUndo']

function known(obj: object, allowed: readonly string[], where: string) {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) throw new Error(`${where}: field "${k}" is not one this runner understands`)
}

const byKey = (list: ListEntry[]) => [...list].sort((a, b) => (entryKey(a) < entryKey(b) ? -1 : entryKey(a) > entryKey(b) ? 1 : 0))
const keys = (list: ListEntry[]) => list.map(entryKey)

/** one session: a list and a trail, and the steps a person takes */
function session(c: Case) {
  known(c, KNOWN.session, c.name)
  let entries: ListEntry[] = c.start
  let h: History = emptyHistory()
  const check = (i: number, step: Case, got: Record<string, unknown>) => {
    const where = `${c.name} / step ${i} (${step.do})`
    known(step.expect ?? {}, EXPECT, where)
    for (const [k, want] of Object.entries(step.expect ?? {})) {
      if (k === 'entries') {
        if (typeof want === 'number') expect(entries.length, where).toBe(want)
        else expect(byKey(entries), where).toEqual(byKey(want as ListEntry[]))
      } else if (k === 'undo') expect(h.undo.length, where).toBe(want)
      else if (k === 'redo') expect(h.redo.length, where).toBe(want)
      else if (k === 'removed') expect(keys(h.removed), where).toEqual(want)
      else if (k === 'removedCount') expect(h.removed.length, where).toBe(want)
      else if (k === 'removedFirst') expect(entryKey(h.removed[0]), where).toBe(want)
      else if (k === 'sets') expect(h.sets.map((s) => s.name), where).toEqual(want)
      else expect(got[k], `${where}: ${k}`).toEqual(want)
    }
  }
  c.steps.forEach((step: Case, i: number) => {
    if (!STEP[step.do]) throw new Error(`${c.name}: step "${step.do}" is not one this runner understands`)
    known(step, STEP[step.do], `${c.name} / step ${i}`)
    let got: Record<string, unknown> = {}
    switch (step.do) {
      case 'change': h = record(h, entries, step.to); entries = step.to; break
      case 'undo': case 'redo': {
        const r = (step.do === 'undo' ? undo : redo)(h, entries)
        got = { ok: r !== null }
        if (r) { h = r.h; entries = r.entries }
        break
      }
      case 'restore': {
        const r = restore(h, entries, step.key, step.max)
        got = r.ok ? { ok: true, word: r.word, wordRenamed: r.renamed } : { ok: false, why: r.why }
        if (r.ok) { h = r.h; entries = r.entries }
        break
      }
      case 'saveset': {
        const r = saveSet(h, entries, step.name)
        got = r.ok ? { ok: true } : { ok: false, why: r.why }
        if (r.ok) h = r.h
        break
      }
      case 'applyset': {
        const r = applySet(h, entries, step.name, step.max)
        got = r.ok ? { ok: true, added: r.added, have: r.have, renamedN: r.renamed, left: r.left } : { ok: false, why: r.why }
        if (r.ok) { h = r.h; entries = r.entries }
        break
      }
      case 'deleteset': { const r = deleteSet(h, step.name); got = { ok: r.ok }; h = r.h; break }
      case 'forget': h = forgetTrail(h); break
      case 'churn':
        for (let n = 0; n < step.n; n++) {
          const to = [...entries, { p: 'ffz', id: String(1000 + n), n: `c${n}` } as ListEntry]
          h = record(h, entries, to)
          entries = to
        }
        break
      case 'fill': entries = Array.from({ length: step.n }, (_, n) => ({ p: 'ffz', id: String(1000 + n), n: `b${n}` }) as ListEntry); break
      case 'droplast':
        for (let n = 0; n < step.times; n++) {
          const to = entries.slice(0, -1)
          h = record(h, entries, to)
          entries = to
        }
        break
    }
    check(i, step, got)
  })
}

const norm = (h: History) => ({
  undo: h.undo.map(byKey),
  redo: h.redo.map(byKey),
  removed: h.removed,
  sets: h.sets.map((s) => ({ name: s.name, entries: byKey(s.entries) })),
})

function store(c: Case) {
  known(c, KNOWN.store, c.name)
  known(c.expect, STORE_EXPECT, c.name)
  const text = c.in !== undefined ? JSON.stringify(c.in) : c.text
  const { h, bad } = decodeHistory(text)
  const e = c.expect
  expect(bad, c.name).toBe(e.bad)
  expect(h.undo.length, c.name).toBe(e.undo)
  expect(h.redo.length, c.name).toBe(e.redo)
  expect(keys(h.removed), c.name).toEqual(e.removed)
  expect(h.sets.map((s) => s.name), c.name).toEqual(e.sets)
  if (e.lastUndo) expect(keys(h.undo[h.undo.length - 1]), c.name).toEqual(e.lastUndo)
  // whatever was read is written back as the same state
  expect(norm(decodeHistory(encodeHistory(h)).h), `${c.name}: reads back as it was`).toEqual(norm(h))
}

function roundtrip(c: Case) {
  known(c, KNOWN.roundtrip, c.name)
  const h: History = { undo: c.state.undo, redo: c.state.redo, removed: c.state.removed, sets: c.state.sets }
  const back = decodeHistory(encodeHistory(h))
  expect(back.bad, c.name).toBe(false)
  expect(norm(back.h), c.name).toEqual(norm(h))
}

function run(c: Case) {
  if (!KNOWN[c.kind]) throw new Error(`case kind "${c.kind}" is not one this runner understands`)
  if (c.kind === 'session') return session(c)
  if (c.kind === 'store') return store(c)
  return roundtrip(c)
}

describe('emote history — the vector file', () => {
  it('holds the limits this code implements', () => {
    expect(file.limits).toEqual({ undo: UNDO_MAX, removed: REMOVED_MAX, sets: SETS_MAX, budget: SNAP_BUDGET, setName: SET_NAME_MAX })
  })

  for (const c of file.cases) it(`${c.kind}: ${c.name}`, () => { run(c) })

  it('refuses a case, a step or a field it does not understand instead of skipping it', () => {
    expect(() => run({ kind: 'rank', name: 'x' })).toThrow(/not one this runner understands/)
    expect(() => run({ kind: 'session', name: 'x', start: [], steps: [{ do: 'wipe' }] })).toThrow(/step "wipe"/)
    expect(() => run({ kind: 'session', name: 'x', start: [], steps: [{ do: 'undo', speed: 1 }] })).toThrow(/field "speed"/)
    expect(() => run({ kind: 'session', name: 'x', start: [], steps: [{ do: 'undo', expect: { mood: 1 } }] })).toThrow(/field "mood"/)
    expect(() => run({ kind: 'store', name: 'x', text: null, expect: { mood: 1 } })).toThrow(/field "mood"/)
  })

  it('is in the ledger as its last line, so the audit can tell a client that has not ported it from one edited by hand', () => {
    const lines = readFileSync('shared/emote-history.vectors.history', 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#'))
    expect(lines.at(-1)?.slice(0, 64), 'the vector file is not the last version the ledger lists: sync it from the site, never edit it').toBe(createHash('sha256').update(raw).digest('hex'))
  })
})

// ── promises, on random changes ──────────────────────────────────────────────

const POOL: ListEntry[] = Array.from({ length: 12 }, (_, i) => ({ p: 'ffz', id: String(200 + i), n: `w${i % 7}` }) as ListEntry)

describe('emote history — promises on random sessions', () => {
  it('undo then redo is the same list, and a trail of changes walks back to where it started', () => {
    const rand = rng(1223)
    for (let round = 0; round < 60; round++) {
      let entries: ListEntry[] = []
      let h = emptyHistory()
      const trail: ListEntry[][] = [entries]
      const n = 1 + Math.floor(rand() * 15)
      for (let i = 0; i < n; i++) {
        const to = POOL.filter(() => rand() < 0.5)
        if (byKey(to).map(entryKey).join() === byKey(entries).map(entryKey).join()) continue
        h = record(h, entries, to)
        entries = to
        trail.push(to)
      }
      const end = entries
      const steps = Math.min(h.undo.length, UNDO_MAX)
      for (let i = 0; i < steps; i++) {
        const r = undo(h, entries)!
        const back = redo(r.h, r.entries)!
        expect(byKey(back.entries)).toEqual(byKey(entries))
        h = r.h
        entries = r.entries
        expect(byKey(entries)).toEqual(byKey(trail[trail.length - 2 - i]))
      }
      for (let i = 0; i < steps; i++) { const r = redo(h, entries)!; h = r.h; entries = r.entries }
      expect(byKey(entries)).toEqual(byKey(end))
    }
  })

  it('a picture is never lost: the list and removed together hold every picture the trail ever saw (up to the caps)', () => {
    const rand = rng(77)
    for (let round = 0; round < 40; round++) {
      let entries: ListEntry[] = []
      let h = emptyHistory()
      const seen = new Set<string>()
      for (let i = 0; i < 8; i++) {
        const to = POOL.filter(() => rand() < 0.4)
        h = record(h, entries, to)
        entries = to
        to.forEach((e) => seen.add(entryKey(e)))
      }
      const held = new Set([...keys(entries), ...keys(h.removed)])
      for (const k of seen) expect(held.has(k), k).toBe(true)
      // and never in both
      for (const k of keys(h.removed)) expect(keys(entries)).not.toContain(k)
    }
  })

  it('a stored state reads back as it was, and the encoder never writes what the reader would refuse', () => {
    const rand = rng(5)
    for (let round = 0; round < 40; round++) {
      let entries: ListEntry[] = []
      let h = emptyHistory()
      for (let i = 0; i < 6; i++) { const to = POOL.filter(() => rand() < 0.5); h = record(h, entries, to); entries = to }
      const named = saveSet(h, entries, `set${round}`)
      if (named.ok) h = named.h
      const back = decodeHistory(encodeHistory(h))
      expect(back.bad).toBe(false)
      expect(norm(back.h)).toEqual(norm(h))
    }
  })

  it('applying a set twice answers the same list (a union is idempotent)', () => {
    const rand = rng(9)
    for (let round = 0; round < 40; round++) {
      const entries = POOL.filter(() => rand() < 0.5)
      const saved = saveSet(emptyHistory(), POOL.filter(() => rand() < 0.5).length ? POOL.slice(0, 5) : POOL, 'a')
      if (!saved.ok) continue
      const once = applySet(saved.h, entries, 'a')
      if (!once.ok) continue
      const twice = applySet(once.h, once.entries, 'a')
      expect(twice.ok && twice.added).toBe(0)
      expect(twice.ok && byKey(twice.entries)).toEqual(byKey(once.entries))
    }
  })
})
