/**
 * Favorites that never say "full": past the limit the one used longest ago quietly goes. Pure: no DOM, no
 * clock (the caller passes `now`), no storage. The site keeps the list (client/emotes/emote-favorites.js);
 * the limits are FAV_MAX, FAV_BYTES and FAV_KEEP in shared/emote-list.ts.
 *
 * A device holds the whole list, each record with `u`, the time it was added or last used. The account
 * gets `syncCopy`: its most recently used FAV_MAX that fit FAV_BYTES, in the list's own order, without
 * clocks. That is the shape the extension, the desktop app and the terminal already read, and a copy that
 * never holds more than they keep can never be cut by one of them.
 *
 * Least recently used = the smallest `u`. A record with no `u` (a list saved before this, or one an app
 * wrote) counts as the oldest, and among those the earlier place is the older: the order you pinned in.
 */
import { FAV_BYTES, FAV_KEEP, FAV_MAX } from './emote-list'

export interface Fav {
  name: string
  url: string
  /** when it was added or last used (ms); device only, never synced */
  u?: number
  [more: string]: unknown
}

const enc = new TextEncoder()
const bytesOf = (v: unknown): number => enc.encode(JSON.stringify(v)).length
/** the clock is the device's: the account's records never carry it */
export const bare = <T extends Fav>(f: T): T => {
  const { u: _u, ...rest } = f
  return rest as T
}
const clock = (f: Fav): number => (typeof f.u === 'number' && Number.isFinite(f.u) ? f.u : 0)

/** the places of a list, least recently used first; no clock is the oldest, and the earlier place the older */
export function oldestFirst(list: readonly Fav[]): number[] {
  return list.map((_, i) => i).sort((a, b) => clock(list[a]) - clock(list[b]) || a - b)
}

/**
 * The list with its least recently used dropped until at most `max` remain and, when `budget` is given,
 * the records as the account would carry them (no clock) fit in that many bytes of JSON. `spare` is a place
 * that is never dropped: what was just added or used. Order is kept; nothing else about a record changes.
 */
export function fitLru<T extends Fav>(list: readonly T[], max: number, budget: number | null = null, spare = -1): T[] {
  const size = list.map((f) => bytesOf(bare(f)))
  let count = list.length
  let sum = size.reduce((a, b) => a + b, 0)
  // [ + records + commas + ]
  const wire = () => (count ? sum + count + 1 : 2)
  const gone = new Set<number>()
  for (const i of oldestFirst(list)) {
    if (count <= max && (budget === null || wire() <= budget)) break
    if (i === spare) continue
    gone.add(i)
    count--
    sum -= size[i]
  }
  return gone.size ? list.filter((_, i) => !gone.has(i)) : list.slice()
}

/** the account's copy of a device's list: the most recently used that the account carries, in order, no clocks */
export const syncCopy = (list: readonly Fav[]): Fav[] => fitLru(list, FAV_MAX, FAV_BYTES).map(bare)

/** a new favorite goes last and counts as used now; past FAV_KEEP the least recently used leaves, never the new one */
export function addFav<T extends Fav>(list: readonly T[], rec: T, now: number): T[] {
  return fitLru([...list, { ...rec, u: now }], FAV_KEEP, null, list.length)
}

/** a favorite was used now (one place, nothing else moves). The same list back when it already says so. */
export function useFav<T extends Fav>(list: readonly T[], at: number, now: number): readonly T[] {
  if (at < 0 || at >= list.length || list[at].u === now) return list
  return list.map((f, i) => (i === at ? { ...f, u: now } : f))
}

/**
 * The device's list after the account's copy changed (another device, an app). The account's list is the
 * list, in its order, and each record keeps the clock this device had for it. What this device holds that
 * the account does not: a record the account carried when we last looked (`base`) was removed elsewhere, so
 * it goes; any other is one only this device keeps (it fell out of the copy), so it stays, after the rest.
 * A favorite this device has not met before was pinned elsewhere just now: it is used `now`, so it is never the
 * one a full device list lets go. `same` says whether two records are one favorite.
 */
export function reconcile<T extends Fav>(
  local: readonly T[],
  remote: readonly T[],
  base: readonly Fav[],
  same: (a: Fav, b: Fav) => boolean,
  now: number,
): T[] {
  const out: T[] = remote.map((r) => {
    const had = local.find((l) => same(l, r))
    // a clock is only ever this device's: one on the account's record is not read
    const rec = bare(r)
    return { ...rec, u: had && had.u !== undefined ? had.u : now }
  })
  for (const l of local) {
    if (remote.some((r) => same(l, r)) || base.some((b) => same(l, b))) continue
    out.push(l)
  }
  return fitLru(out, FAV_KEEP)
}
