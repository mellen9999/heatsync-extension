/**
 * The persisted name-colour cache (hs_user_color_cache2, multichat/input.js) is written only when what it keeps
 * changed: a start that learns only names with no colour of their own (nothing is kept for those) writes nothing.
 * input.js is a content-script global scope, not importable, so the persist function is cut out of the source and
 * run against a stub store. The two e2e specs that diff storage across a start and an export name the key as a
 * volatile cache: the key they list must be the one the extension writes.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const SRC = readFileSync(join(ROOT, 'src', 'multichat', 'input.js'), 'utf8')

function persister() {
  const a = SRC.indexOf('let _hsUserColorCacheSaveTimer = null')
  const b = SRC.indexOf('// Prefetch colors for a list of usernames')
  if (a < 0 || b < a) throw new Error('persist block not found')
  const writes = []
  const timers = []
  const cache = new Map()
  const api = { storage: { local: { set: (o) => writes.push(o) } } }
  const run = new Function(
    '_hsUserColorCache',
    'api',
    'setTimeout',
    `${SRC.slice(a, b)}\nreturn _hsPersistUserColorCache`,
  )
  const persist = run(cache, api, (fn) => timers.push(fn))
  const flush = () => {
    while (timers.length) timers.shift()()
  }
  return { cache, persist, flush, writes }
}

describe('hs_user_color_cache2 writes', () => {
  test('a new colour is written once, debounced', () => {
    const t = persister()
    t.cache.set('heller', '#B22222')
    t.persist()
    t.persist()
    t.flush()
    expect(t.writes).toEqual([{ hs_user_color_cache2: { heller: '#B22222' } }])
  })
  test('a name with no colour of its own changes nothing, so nothing is written', () => {
    const t = persister()
    t.cache.set('heller', '#B22222')
    t.persist()
    t.flush()
    t.cache.set('bazaarinfo', null)
    t.persist()
    t.flush()
    expect(t.writes.length).toBe(1)
  })
  test('a start that only meets names with no colour writes nothing at all', () => {
    const t = persister()
    t.cache.set('bazaarinfo', null)
    t.persist()
    t.flush()
    expect(t.writes.length).toBe(0)
  })
  test('a second real colour is written', () => {
    const t = persister()
    t.cache.set('heller', '#B22222')
    t.persist()
    t.flush()
    t.cache.set('nl_kripp', '#932410')
    t.persist()
    t.flush()
    expect(t.writes.length).toBe(2)
    expect(t.writes[1].hs_user_color_cache2).toEqual({ heller: '#B22222', nl_kripp: '#932410' })
  })
})

describe('the specs that diff storage list the key the extension writes', () => {
  for (const f of ['s26-upgrade.ts', 's28-settings-rest.ts']) {
    test(f, () => {
      const spec = readFileSync(join(ROOT, 'scripts', 'e2e', f), 'utf8')
      expect(spec).toContain("'local.hs_user_color_cache2'")
      expect(spec).not.toContain("'local.hs_user_color_cache'")
    })
  }
})

describe('the upgrade spec treats the dropped old key as one planned migration', () => {
  const spec = readFileSync(join(ROOT, 'scripts', 'e2e', 's26-upgrade.ts'), 'utf8')
  test('a named move, not a volatile entry: only the old key, only when it is gone', () => {
    expect(spec).toContain('function colourCacheDropped')
    expect(spec).toContain("k === 'hs_user_color_cache'")
    expect(spec).toContain('colourCacheDropped(k, a, b)')
  })
  test('the product still removes that key and nothing reads it', () => {
    expect(SRC).toContain("storage.local.remove('hs_user_color_cache')")
    expect(SRC.match(/hs_user_color_cache(?!2)/g)?.length).toBe(1)
  })
})
