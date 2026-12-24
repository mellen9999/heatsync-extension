/**
 * Your emotes on a device: what undo, redo, "removed" and named sets do to the list when there is no account
 * (docs/planning/device-emotes-2026-12-21.md; the account's own versions are server/routes/emotes/history.ts and
 * sets.ts, which a signed-out person cannot reach). shared/emote-history.vectors.json is the contract the
 * extension, the desktop app and the terminal client copy whole and run against their own port.
 *
 *   TRAIL    every change a person makes to the list keeps the list it came from (undo), what an undo set aside
 *            (redo) and the pictures that left it (removed, newest first)
 *   SETS     a named copy of the pictures, applied later as a union (nothing is ever replaced or lost)
 *   STORE    the whole state as one json text on the device, read back cleaned (never trusted)
 *
 * Only pictures are kept: no favorites, usage or recents (they never travel, never get a trail). A snapshot is the
 * list's own plain-text code, so one parser reads the list, a pasted code and this state. Sets stay on the device:
 * the account's set is a snapshot of its own inventory, and no route takes a set made of other pictures.
 *
 * Pure: no DOM, no clock, no network, no storage. A client keeps the text wherever it keeps things.
 */
import { decodeCode, encodeCode, entryKey, entryWord, planUnion, type ListEntry } from './emote-list'

/** undo steps kept */
export const UNDO_MAX = 20
/** removed pictures kept for restore */
export const REMOVED_MAX = 50
/** named sets kept (the account's own cap is UPLOAD_CONFIG.MAX_SAVED_SETS) */
export const SETS_MAX = 50
/** the most pictures the undo and redo snapshots hold in all: a big import must not fill the device */
export const SNAP_BUDGET = 20000
/** a set's name: the server's own bound */
export const SET_NAME_MAX = 100

export interface NamedSet { name: string; entries: ListEntry[] }
export interface History {
  /** the lists before each change, oldest first */
  undo: ListEntry[][]
  /** the lists an undo set aside, the next redo last */
  redo: ListEntry[][]
  /** pictures that left the list, newest first */
  removed: ListEntry[]
  sets: NamedSet[]
}

export const emptyHistory = (): History => ({ undo: [], redo: [], removed: [], sets: [] })

/** a set name's case-insensitive spelling: one set a name, whatever the case */
const fold = (s: string) => s.toLowerCase()

/** the same pictures under the same names, in any order */
function sameList(a: readonly ListEntry[], b: readonly ListEntry[]): boolean {
  if (a.length !== b.length) return false
  const sig = (e: ListEntry) => `${entryKey(e)}\t${e.n}\t${e.a ?? ''}\t${e.z ? 1 : 0}`
  const m = new Map(a.map((e) => [entryKey(e), sig(e)]))
  return b.every((e) => m.get(entryKey(e)) === sig(e))
}

/** `removed` after the list went `from` -> `to`: what left is first, what came back is no longer removed */
function moved(removed: readonly ListEntry[], from: readonly ListEntry[], to: readonly ListEntry[]): ListEntry[] {
  const now = new Set(to.map(entryKey))
  const left = from.filter((e) => !now.has(entryKey(e)))
  const seen = new Set<string>()
  const out: ListEntry[] = []
  for (const e of [...left, ...removed]) {
    const k = entryKey(e)
    if (now.has(k) || seen.has(k)) continue
    seen.add(k)
    out.push(e)
    if (out.length >= REMOVED_MAX) break
  }
  return out
}

/** the snapshots, trimmed: at most UNDO_MAX each, then the oldest undo first until the budget holds */
function trimmed(undo: ListEntry[][], redo: ListEntry[][]): { undo: ListEntry[][]; redo: ListEntry[][] } {
  let u = undo.slice(-UNDO_MAX)
  let r = redo.slice(-UNDO_MAX)
  const size = () => u.reduce((n, s) => n + s.length, 0) + r.reduce((n, s) => n + s.length, 0)
  while (size() > SNAP_BUDGET && u.length) u = u.slice(1)
  while (size() > SNAP_BUDGET && r.length) r = r.slice(1)
  return { undo: u, redo: r }
}

/** a change a person made: the list was `before`, now it is `after`. No change keeps the state as it was. */
export function record(h: History, before: readonly ListEntry[], after: readonly ListEntry[]): History {
  if (sameList(before, after)) return h
  const t = trimmed([...h.undo, [...before]], [])
  return { ...h, undo: t.undo, redo: t.redo, removed: moved(h.removed, before, after) }
}

export interface Step { h: History; entries: ListEntry[] }

/** put the last change back; null = nothing to undo. The list that was there is kept for redo. */
export function undo(h: History, current: readonly ListEntry[]): Step | null {
  const to = h.undo[h.undo.length - 1]
  if (!to) return null
  const t = trimmed(h.undo.slice(0, -1), [...h.redo, [...current]])
  return { h: { ...h, undo: t.undo, redo: t.redo, removed: moved(h.removed, current, to) }, entries: [...to] }
}

/** do again what an undo put back; null = nothing to redo */
export function redo(h: History, current: readonly ListEntry[]): Step | null {
  const to = h.redo[h.redo.length - 1]
  if (!to) return null
  const t = trimmed([...h.undo, [...current]], h.redo.slice(0, -1))
  return { h: { ...h, undo: t.undo, redo: t.redo, removed: moved(h.removed, current, to) }, entries: [...to] }
}

/** the trail is forgotten (undo, redo, removed); sets stay. Called when entries leave the device for the account: they are not the device's to bring back. */
export const forgetTrail = (h: History): History => ({ ...h, undo: [], redo: [], removed: [] })

export type Restored =
  | ({ ok: true; word: string; renamed: boolean } & Step)
  | { ok: false; why: 'gone' | 'have' | 'full' }

/** put a removed picture back (by its key). A word another picture holds is not taken from it: it comes back as `word2`. Undoable. */
export function restore(h: History, current: readonly ListEntry[], key: string, max?: number): Restored {
  const at = h.removed.find((e) => entryKey(e) === key)
  if (!at) return { ok: false, why: 'gone' }
  if (current.some((e) => entryKey(e) === key)) return { ok: false, why: 'have' }
  const plan = planUnion({ entries: current }, { entries: [at] }, max === undefined ? {} : { max })
  if (!plan.post.length) return { ok: false, why: 'full' }
  const got = plan.post[0]
  return { ok: true, word: entryWord(got), renamed: plan.counts.renamed > 0, h: record(h, current, plan.entries), entries: plan.entries }
}

export type SetSaved = { ok: true; h: History } | { ok: false; why: 'empty' | 'name' | 'exists' | 'full' }

/** the name as kept: one line, trimmed, at most SET_NAME_MAX; null when it is nothing */
export function setName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\x00-\x1f\x7f]+/g, ' ').trim()
  return s.length > 0 && s.length <= SET_NAME_MAX ? s : null
}

/** keep the list as a named set. The same name in any case is the same set (nothing is overwritten); an empty list is no set. */
export function saveSet(h: History, current: readonly ListEntry[], name: unknown): SetSaved {
  const n = setName(name)
  if (!n) return { ok: false, why: 'name' }
  if (!current.length) return { ok: false, why: 'empty' }
  if (h.sets.some((s) => fold(s.name) === fold(n))) return { ok: false, why: 'exists' }
  if (h.sets.length >= SETS_MAX) return { ok: false, why: 'full' }
  return { ok: true, h: { ...h, sets: [...h.sets, { name: n, entries: [...current] }] } }
}

export type Applied =
  | ({ ok: true; added: number; have: number; renamed: number; left: number } & Step)
  | { ok: false; why: 'missing' }

/** add a set's pictures to the list: a union, so nothing in the list is replaced; a held word keeps it and the newcomer takes `word2`. Undoable. */
export function applySet(h: History, current: readonly ListEntry[], name: string, max?: number): Applied {
  const set = h.sets.find((s) => fold(s.name) === fold(String(name)))
  if (!set) return { ok: false, why: 'missing' }
  const plan = planUnion({ entries: current }, { entries: set.entries }, max === undefined ? {} : { max })
  const c = plan.counts
  return { ok: true, added: c.add, have: c.have, renamed: c.renamed, left: c.left, h: record(h, current, plan.entries), entries: plan.entries }
}

/** forget a set (the pictures it named stay wherever they are) */
export function deleteSet(h: History, name: string): { ok: boolean; h: History } {
  const sets = h.sets.filter((s) => fold(s.name) !== fold(String(name)))
  return sets.length === h.sets.length ? { ok: false, h } : { ok: true, h: { ...h, sets } }
}

// ── STORE ────────────────────────────────────────────────────────────────────

/** the state as the text a device keeps: json, every list as the list's own code */
export function encodeHistory(h: History): string {
  const code = (entries: readonly ListEntry[]) => encodeCode({ entries: [...entries], favs: [] })
  return JSON.stringify({
    v: 1,
    undo: h.undo.map(code),
    redo: h.redo.map(code),
    removed: h.removed.map((e) => code([e])),
    sets: h.sets.map((s) => ({ name: s.name, code: code(s.entries) })),
  })
}

/** one stored code, cleaned: its pictures, or null when it does not read */
function entriesOf(raw: unknown): ListEntry[] | null {
  if (typeof raw !== 'string') return null
  const d = decodeCode(raw, { maxChars: Infinity })
  return d.ok ? d.list.entries : null
}

/**
 * The state from stored text. Never trusted: anything that does not read is dropped (a list that will not read is
 * no step, a set with a bad name or code is no set), caps hold, and text that is not json at all is an empty trail
 * (`bad: true`, so the caller can keep the text it could not read instead of writing over it).
 */
export function decodeHistory(text: unknown): { h: History; bad: boolean } {
  if (text === null || text === undefined || text === '') return { h: emptyHistory(), bad: false }
  let raw: any
  try { raw = JSON.parse(String(text)) } catch { return { h: emptyHistory(), bad: true } }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.v !== 1) return { h: emptyHistory(), bad: true }
  const lists = (v: unknown): ListEntry[][] => (Array.isArray(v) ? v.map(entriesOf).filter((x): x is ListEntry[] => x !== null) : [])
  const t = trimmed(lists(raw.undo), lists(raw.redo))
  const seen = new Set<string>()
  const removed: ListEntry[] = []
  for (const one of lists(raw.removed)) {
    const e = one[0]
    if (!e || seen.has(entryKey(e))) continue
    seen.add(entryKey(e))
    removed.push(e)
    if (removed.length >= REMOVED_MAX) break
  }
  const names = new Set<string>()
  const sets: NamedSet[] = []
  if (Array.isArray(raw.sets)) {
    for (const s of raw.sets) {
      const name = setName(s?.name)
      const entries = entriesOf(s?.code)
      if (!name || !entries || names.has(fold(name)) || sets.length >= SETS_MAX) continue
      names.add(fold(name))
      sets.push({ name, entries })
    }
  }
  return { h: { undo: t.undo, redo: t.redo, removed, sets }, bad: false }
}
