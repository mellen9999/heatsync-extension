// Undo, redo, removed pictures and named sets on the device list (src/lib/emote-list-store.js, shared/emote-history.ts):
// the real worker source over a fake storage. Signed out it never asks a network; the list and its trail are one write.
import { beforeEach, describe, expect, test } from 'bun:test'
import { bgLibSource } from './bg-src.js'

const SRC = bgLibSource()
const A = 'a'.repeat(24)
const B = 'b'.repeat(24)
const C = 'c'.repeat(24)
const url = (id) => `https://cdn.7tv.app/emote/${id}/2x.webp`
const em = (name, id, more = {}) => ({ name, url: url(id), ...more })

function rig({ token = null, account = [] } = {}) {
  const data = {}
  const sent = []
  const calls = []
  const world = {
    data,
    sent,
    calls,
    account,
    token,
    emoteInventory: [],
    failImport: false,
    failWrites: false,
  }
  const env = {
    browser: {
      storage: {
        local: {
          get: async (keys) => {
            const ks = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys)
            return Object.fromEntries(ks.filter((k) => k in data).map((k) => [k, structuredClone(data[k])]))
          },
          set: async (o) => {
            if (world.failWrites) throw new Error('quota')
            return Object.assign(data, structuredClone(o))
          },
        },
      },
    },
    log() {},
    broadcastToTabs: (m) => sent.push(m),
    sanitizeEmoteList: (l) => l,
    getAuthCookie: async () => world.token,
    API_URL: 'https://api.test',
    fetchWithTimeout: async (u, init) => {
      const path = u.replace('https://api.test', '')
      const body = init.body ? JSON.parse(init.body) : null
      calls.push({ method: init.method, path, body })
      const ok = (d) => ({ ok: true, status: 200, json: async () => d })
      if (init.method === 'GET') return ok({ emotes: world.account })
      if (path === '/api/user/emotes/import') {
        if (world.failImport) return { ok: false, status: 500, json: async () => ({}) }
        for (const e of body.emotes)
          world.account.push({ custom_name: e.name, url: e.url, source: e.provider, source_id: e.id, slot: 1 })
        return ok({ imported: body.emotes.length })
      }
      if (path === '/api/user/emotes' && init.method === 'POST') {
        world.account.push({
          custom_name: body.emoteName,
          url: body.emoteUrl,
          source: body.source,
          source_id: body.sourceId,
          slot: 7,
        })
        return ok({ slot: 7 })
      }
      if (init.method === 'PUT') {
        const row = world.account.find((r) => r.slot === 7)
        if (row) row.custom_name = body.newName
        return ok({})
      }
      return { ok: false, status: 404, json: async () => ({}) }
    },
  }
  const names = Object.keys(env)
  const api = new Function(
    ...names,
    `let emoteInventory = []
let lastBroadcastWasEmpty = false
${SRC}
return {
  elSave, elSaveMany, elRemove, elRename, elRebuild, elItems, elHandle, elBring, elAddAnswer, elAccountEntries,
  elSplitPost, elRead, elReadUrls, elFindItem, elRemoveAnswer,
  elTrailState, elStep, elRestore, elSetSave, elSetApply, elSetDelete,
  get inv() { return emoteInventory }, set inv(v) { emoteInventory = v },
}`,
  )(...names.map((k) => env[k]))
  world.api = api
  return world
}


const seen = async (rg) => void (await rg.api.elRebuild([]))

let w
beforeEach(() => {
  w = rig()
})
// the stored list is the code's own text, which sorts entries by picture: compare as a set of words
const words = async () => (await w.api.elRead()).map((e) => e.a ?? e.n).sort()

describe('undo and redo', () => {
  test('nothing to undo says so; an undo puts the list back and a redo does it again', async () => {
    expect(await w.api.elHandle({ op: 'undo' })).toMatchObject({ ok: false, result: 'nothing' })
    await w.api.elSave(em('Kappa', A))
    await w.api.elSave(em('Pog', B))
    expect(await w.api.elHandle({ op: 'undo' })).toMatchObject({ ok: true, result: 'undone' })
    expect(await words()).toEqual(['Kappa'])
    expect((await w.api.elItems([])).map((e) => e.name)).toEqual(['Kappa'])
    expect(await w.api.elHandle({ op: 'redo' })).toMatchObject({ ok: true, result: 'redone' })
    expect(await words()).toEqual(['Kappa', 'Pog'])
    expect(await w.api.elHandle({ op: 'redo' })).toMatchObject({ ok: false, result: 'nothing' })
  })

  test('a rename, a remove and a pasted code are changes too', async () => {
    await w.api.elSave(em('Kappa', A))
    await seen(w)
    await w.api.elHandle({ op: 'rename', oldName: 'Kappa', word: 'kap' })
    expect(await words()).toEqual(['kap'])
    await w.api.elHandle({ op: 'undo' })
    expect(await words()).toEqual(['Kappa'])
    await w.api.elRemove(`7tv:${A}`)
    expect(await words()).toEqual([])
    await w.api.elHandle({ op: 'undo' })
    expect(await words()).toEqual(['Kappa'])
  })

  test('the list and its trail are one write: a refused write changes neither', async () => {
    await w.api.elSave(em('Kappa', A))
    const keep = JSON.stringify(w.data)
    w.failWrites = true
    expect((await w.api.elSave(em('Pog', B))).result).toBe('failed')
    expect(JSON.stringify(w.data)).toBe(keep)
  })

  test('the trail is kept on the device and read back by a new worker', async () => {
    await w.api.elSave(em('Kappa', A))
    await w.api.elSave(em('Pog', B))
    expect(w.data.emote_history).toContain('"v":1')
    const again = rig()
    Object.assign(again.data, structuredClone(w.data))
    expect(await again.api.elHandle({ op: 'undo' })).toMatchObject({ ok: true })
    expect((await again.api.elRead()).length).toBe(1)
  })
})

describe('removed pictures', () => {
  test('a removed picture is listed newest first and comes back by its key, undoable', async () => {
    await w.api.elSave(em('Kappa', A))
    await w.api.elSave(em('Pog', B))
    await w.api.elRemove(`7tv:${A}`)
    const st = await w.api.elHandle({ op: 'trail_state' })
    expect(st.removed.map((r) => [r.key, r.word])).toEqual([[`7tv:${A}`, 'Kappa']])
    expect(st.removed[0].item.url).toBe(url(A))
    expect(await w.api.elHandle({ op: 'restore', key: `7tv:${A}` })).toMatchObject({ ok: true, word: 'Kappa', renamed: false })
    expect(await words()).toEqual(['Kappa', 'Pog'])
    expect((await w.api.elHandle({ op: 'trail_state' })).removed).toEqual([])
    expect(await w.api.elHandle({ op: 'restore', key: `7tv:${A}` })).toMatchObject({ ok: false, result: 'gone' })
  })

  test('a word another picture holds is not taken: the restored picture comes back as word2', async () => {
    await w.api.elSave(em('Kappa', A))
    await w.api.elRemove(`7tv:${A}`)
    await w.api.elSave(em('Kappa', B))
    expect(await w.api.elHandle({ op: 'restore', key: `7tv:${A}` })).toMatchObject({ ok: true, word: 'Kappa2', renamed: true })
    expect(await words()).toEqual(['Kappa', 'Kappa2'])
  })
})

describe('named sets', () => {
  test('a set keeps the list; an empty list or a bad or repeated name is no set', async () => {
    expect(await w.api.elHandle({ op: 'set_save', name: 'mix' })).toMatchObject({ ok: false, result: 'empty' })
    await w.api.elSave(em('Kappa', A))
    expect(await w.api.elHandle({ op: 'set_save', name: '   ' })).toMatchObject({ ok: false, result: 'name' })
    expect(await w.api.elHandle({ op: 'set_save', name: 'mix' })).toMatchObject({ ok: true, name: 'mix', count: 1 })
    expect(await w.api.elHandle({ op: 'set_save', name: 'MIX' })).toMatchObject({ ok: false, result: 'exists' })
    expect((await w.api.elHandle({ op: 'trail_state' })).sets).toEqual([{ name: 'mix', count: 1 }])
  })

  test('applying a set is a union and one undo; deleting it keeps its pictures', async () => {
    await w.api.elSave(em('Kappa', A))
    await w.api.elHandle({ op: 'set_save', name: 'mix' })
    await w.api.elRemove(`7tv:${A}`)
    await w.api.elSave(em('Pog', B))
    expect(await w.api.elHandle({ op: 'set_apply', name: 'mix' })).toMatchObject({ ok: true, added: 1, have: 0 })
    expect(await words()).toEqual(['Kappa', 'Pog'])
    expect(await w.api.elHandle({ op: 'set_apply', name: 'mix' })).toMatchObject({ ok: true, added: 0, have: 1 })
    await w.api.elHandle({ op: 'undo' })
    await w.api.elHandle({ op: 'undo' })
    expect(await words()).toEqual(['Pog'])
    expect(await w.api.elHandle({ op: 'set_apply', name: 'gone' })).toMatchObject({ ok: false, result: 'missing' })
    expect(await w.api.elHandle({ op: 'set_delete', name: 'mix' })).toMatchObject({ ok: true })
    expect(await w.api.elHandle({ op: 'set_delete', name: 'mix' })).toMatchObject({ ok: false })
    expect((await w.api.elHandle({ op: 'trail_state' })).sets).toEqual([])
    expect(await words()).toEqual(['Pog'])
  })
})

describe('sign-in', () => {
  test('what leaves for the account takes its trail with it, the sets stay', async () => {
    const rg = rig({ token: 'tok' })
    await rg.api.elSave(em('Kappa', A))
    await rg.api.elSave(em('Pog', B))
    await rg.api.elHandle({ op: 'set_save', name: 'mix' })
    const r = await rg.api.elBring()
    expect(r.brought).toBe(2)
    const st = await rg.api.elHandle({ op: 'trail_state' })
    expect(st).toMatchObject({ canUndo: false, canRedo: false, removed: [], sets: [{ name: 'mix', count: 2 }] })
  })
})

describe('a trail that will not read', () => {
  test('is kept whole under another key and reads as empty; the list is untouched', async () => {
    w.data.emote_history = 'not json'
    await w.api.elSave(em('Kappa', A))
    expect(w.data.emote_history_bad).toBe('not json')
    expect((await w.api.elHandle({ op: 'trail_state' })).canUndo).toBe(true)
    expect(await words()).toEqual(['Kappa'])
  })
})
