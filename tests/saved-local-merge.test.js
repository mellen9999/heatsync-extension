// posts saved on this device while signed out move to the account at login: one POST per id (the same one a
// tap on "save" sends), taken ids leave the device, anything that is not a clean answer stops the run.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const SRC = readFileSync(new URL('../src/multichat/saved-local.js', import.meta.url), 'utf8')

function world({ token = 'tok', ids = [], answer = () => ({ ok: true }) } = {}) {
  const data = { hs_saved_posts: [...ids] }
  const calls = []
  const marked = []
  const g = {
    hsAuthToken: token,
    api: { storage: { local: { get: async (k) => ({ [k]: data[k] }), set: async (o) => Object.assign(data, o) } } },
    apiFetch: async (path, o) => {
      calls.push([path, o?.method])
      return answer(path)
    },
    feedBookmarkSet: (id, on) => marked.push([id, on]),
  }
  const m = new Function(
    ...Object.keys(g),
    `${SRC}\nreturn { savedLocalMerge, savedLocalSet, savedLocalRead, savedLocalClean }`,
  )(...Object.values(g))
  return { ...m, data, calls, marked }
}

describe('merge at login', () => {
  test('every id is saved to the account, oldest first, and leaves the device', async () => {
    const w = world({ ids: ['c', 'b', 'a'] })
    expect(await w.savedLocalMerge()).toBe(3)
    expect(w.calls).toEqual([
      ['/api/bookmarks/a', 'POST'],
      ['/api/bookmarks/b', 'POST'],
      ['/api/bookmarks/c', 'POST'],
    ])
    expect(w.data.hs_saved_posts).toEqual([])
    expect(w.marked.map((x) => x[0])).toEqual(['a', 'b', 'c'])
  })
  test('already saved (409) and gone (404) count as taken', async () => {
    const w = world({ ids: ['b', 'a'], answer: (p) => ({ ok: false, status: p.endsWith('/a') ? 409 : 404 }) })
    expect(await w.savedLocalMerge()).toBe(2)
    expect(w.data.hs_saved_posts).toEqual([])
  })
  test('a rate limit stops the run and keeps the rest for the next login', async () => {
    const w = world({
      ids: ['c', 'b', 'a'],
      answer: (p) => (p.endsWith('/b') ? { ok: false, status: 429 } : { ok: true }),
    })
    expect(await w.savedLocalMerge()).toBe(1)
    expect(w.data.hs_saved_posts).toEqual(['c', 'b'])
  })
  test('signed out: nothing is sent', async () => {
    const w = world({ token: false, ids: ['a'] })
    expect(await w.savedLocalMerge()).toBe(0)
    expect(w.calls).toEqual([])
    expect(w.data.hs_saved_posts).toEqual(['a'])
  })
})

describe('the device list', () => {
  test('junk in storage is dropped, ids are unique, newest first, capped at 200', async () => {
    const w = world()
    expect(w.savedLocalClean(['a', 'a', '', 5, null, 'bad id', 'x'.repeat(13), 'ok1'])).toEqual(['a', 'ok1'])
    expect(w.savedLocalClean(Array.from({ length: 300 }, (_, i) => `p${i}`))).toHaveLength(200)
    await w.savedLocalSet('a', true)
    await w.savedLocalSet('b', true)
    await w.savedLocalSet('a', true)
    expect(await w.savedLocalRead()).toEqual(['a', 'b'])
  })
  test('a bad id is refused, a full list refuses a new one but still lets one go', async () => {
    const ids = Array.from({ length: 200 }, (_, i) => `p${i}`)
    const w = world({ ids })
    expect(await w.savedLocalSet('../x', true)).toBe('error')
    expect(await w.savedLocalSet('new1', true)).toBe('full')
    expect(await w.savedLocalSet('p3', false)).toBe('ok')
    expect(await w.savedLocalRead()).toHaveLength(199)
  })
})
