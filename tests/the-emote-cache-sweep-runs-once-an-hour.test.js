// The saved-emote-list sweep opened a readwrite cursor over every saved list (a read of each one's body) in every tab every
// 5 minutes. It now runs at most once an hour across the tabs of a site (a stamp in the site's localStorage), and not from
// a hidden tab. Real code out of heatsync-button.js, stubs for the page.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'heatsync-button.js'), 'utf8')
const a = SRC.indexOf("    const PRUNE_STAMP_KEY = 'hs-emote-prune-at'")
const b = SRC.indexOf('    // Logged-in probe', a)
if (a === -1 || b === -1) throw new Error('sweep markers missing')
const BLOCK = SRC.slice(a, b)

function tab(store, { stamp = null } = {}) {
  const state = {
    opened: 0,
    deleted: [],
    intervals: [],
    rows: [
      { key: 'old', timestamp: 1 },
      { key: 'fresh', timestamp: Date.now() },
    ],
  }
  const make = new Function(
    'state',
    'localStorage',
    'cleanup',
    `const CACHE_TTL = 1800000
     const openDB = async () => ({
       transaction: () => ({
         objectStore: () => ({
           openCursor: () => {
             state.opened++
             const req = {}
             let i = -1
             const step = () => {
               i++
               const row = state.rows[i]
               req.result = row ? { value: row, delete: () => state.deleted.push(row.key), continue: () => queueMicrotask(() => { step(); req.onsuccess() }) } : null
             }
             queueMicrotask(() => { step(); req.onsuccess() })
             return req
           },
         }),
       }),
     })
     ${BLOCK}
     return { pruneExpiredCache }`,
  )
  const ls = {
    getItem: () => store.v ?? null,
    setItem: (_k, v) => {
      store.v = v
    },
  }
  if (stamp !== null) store.v = String(stamp)
  const cleanup = {
    setIntervalIfVisible: (_fn, ms) => state.intervals.push(ms),
    setInterval: () => state.intervals.push('plain'),
  }
  return { state, ...make(state, ls, cleanup) }
}
const settle = () => new Promise((r) => setTimeout(r, 5))

describe('the saved-list sweep', () => {
  test('goes hourly, from a visible tab only', () => {
    const t = tab({})
    expect(t.state.intervals).toEqual([3600000])
  })
  test('the first tab sweeps (and drops the expired list only)', async () => {
    const t = tab({})
    await t.pruneExpiredCache()
    await settle()
    expect(t.state.opened).toBe(1)
    expect(t.state.deleted).toEqual(['old'])
  })
  test('a second tab inside the hour does not open the store at all', async () => {
    const store = {}
    const first = tab(store)
    await first.pruneExpiredCache()
    const second = tab(store)
    await second.pruneExpiredCache()
    await settle()
    expect(second.state.opened).toBe(0)
  })
  test('an hour later it is due again', async () => {
    const t = tab({}, { stamp: Date.now() - 3600001 })
    await t.pruneExpiredCache()
    await settle()
    expect(t.state.opened).toBe(1)
  })
  test('a stamp from the future (clock moved back) does not hold the sweep off', async () => {
    const t = tab({}, { stamp: Date.now() + 86400000 })
    await t.pruneExpiredCache()
    await settle()
    expect(t.state.opened).toBe(1)
  })
})
