// The list kept on this device (src/lib/emote-list-store.js), run as the service worker carries it: the real lib source
// over a fake storage and a fake account. Signed out it never asks a network; signed in nothing is posted until the one
// question was answered yes, and an alias reaches the account as an add under the picture's own name, then the rename.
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
  }
  const env = {
    browser: {
      storage: {
        local: {
          get: async (keys) => {
            const ks = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys)
            return Object.fromEntries(ks.filter((k) => k in data).map((k) => [k, structuredClone(data[k])]))
          },
          set: async (o) => Object.assign(data, structuredClone(o)),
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
  get inv() { return emoteInventory }, set inv(v) { emoteInventory = v },
}`,
  )(...names.map((k) => env[k]))
  world.api = api
  return world
}

// the pages' view of the list: rename and remove find an item in the inventory the worker broadcast
const seen = async (rg) => void (await rg.api.elRebuild([]))

let w
beforeEach(() => {
  w = rig()
})

describe('saving, renaming, removing on the device', () => {
  test('a saved picture is a word you can type, kept as the list text', async () => {
    expect((await w.api.elSave(em('Kappa', A))).result).toBe('saved')
    expect(w.data.emote_list).toMatch(/^hsl1\./)
    expect((await w.api.elItems([])).map((e) => [e.name, e.device.p])).toEqual([['Kappa', '7tv']])
  })

  test('the same picture twice is have, not a second row', async () => {
    await w.api.elSave(em('Kappa', A))
    expect((await w.api.elSave(em('Kappa', A))).result).toBe('have')
    expect(await w.api.elRead()).toHaveLength(1)
  })

  test('a word another saved picture holds comes in as name2, never a loss', async () => {
    await w.api.elSave(em('Kappa', A))
    const r = await w.api.elSave(em('Kappa', B))
    expect(r).toMatchObject({ result: 'saved', word: 'Kappa2' })
    expect((await w.api.elItems([])).map((e) => e.name)).toEqual(['Kappa', 'Kappa2'])
  })

  test('a sent pick takes the word and the holder keeps its place under name2', async () => {
    await w.api.elSave(em('Kappa', A))
    const r = await w.api.elAddAnswer({ emoteName: 'Kappa', emoteUrl: url(B), replace: true })
    expect(r).toMatchObject({ success: true, status: 200, device: true, word: 'Kappa' })
    const items = await w.api.elItems([])
    expect(items.find((e) => e.name === 'Kappa').device.id).toBe(B)
    expect(items.find((e) => e.name === 'Kappa2').device.id).toBe(A)
  })

  test('a platform emote is not saved (400, reason platform)', async () => {
    const r = await w.api.elAddAnswer({
      emoteName: 'LUL',
      emoteUrl: 'https://static-cdn.jtvnw.net/emoticons/v2/425618/default/dark/2.0',
    })
    expect(r).toMatchObject({ success: false, status: 400, reason: 'platform' })
  })

  test('a rename is a private alias: the item carries real, the word is the alias', async () => {
    await w.api.elSave(em('Kappa', A))
    await seen(w)
    expect(await w.api.elHandle({ op: 'rename', oldName: 'Kappa', word: 'kap' })).toMatchObject({ ok: true })
    const [item] = await w.api.elItems([])
    expect(item).toMatchObject({ name: 'kap', real: 'Kappa', device: { n: 'Kappa' } })
  })

  test('a rename onto a word you hold is taken, a space is bad, naming it back clears the alias', async () => {
    await w.api.elSave(em('Kappa', A))
    await w.api.elSave(em('Pog', B))
    await seen(w)
    expect((await w.api.elHandle({ op: 'rename', oldName: 'Pog', word: 'kappa' })).result).toBe('taken')
    expect((await w.api.elHandle({ op: 'rename', oldName: 'Pog', word: 'a b' })).result).toBe('bad')
    await w.api.elHandle({ op: 'rename', oldName: 'Pog', word: 'pp' })
    await seen(w)
    await w.api.elHandle({ op: 'rename', oldName: 'pp', word: 'Pog' })
    expect((await w.api.elItems([])).find((e) => e.device.id === B)).not.toHaveProperty('real')
  })

  test('remove takes it off and nothing else', async () => {
    await w.api.elSave(em('Kappa', A))
    await w.api.elSave(em('Pog', B))
    await seen(w)
    expect(await w.api.elRemoveAnswer('Kappa')).toMatchObject({ success: true })
    expect((await w.api.elItems([])).map((e) => e.name)).toEqual(['Pog'])
  })

  test('a full list refuses with 403 and keeps everything', async () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({
      p: '7tv',
      id: i.toString(16).padStart(24, '0'),
      n: `e${i}`,
    }))
    w.data.emote_list = (await import('../shared/emote-list.ts')).encodeCode({ entries: many, favs: [] })
    const r = await w.api.elAddAnswer({ emoteName: 'late', emoteUrl: url(C) })
    expect(r).toMatchObject({ success: false, status: 403 })
    expect(await w.api.elRead()).toHaveLength(5000)
  })

  test('a list that will not read is kept whole before anything overwrites it, and reads as empty', async () => {
    w.data.emote_list = 'hsl1.00000000.garbage'
    expect(await w.api.elRead()).toEqual([])
    expect(w.data.emote_list_bad).toBe('hsl1.00000000.garbage')
  })

  test('two saves at once lose neither', async () => {
    await Promise.all([w.api.elSave(em('One', A)), w.api.elSave(em('Two', B)), w.api.elSave(em('Three', C))])
    expect(await w.api.elRead()).toHaveLength(3)
  })
})

describe('the inventory the pages hear', () => {
  test('signed out, the device list is the inventory; a rebuild that changes nothing tells nobody', async () => {
    await w.api.elSave(em('Kappa', A))
    await w.api.elRebuild()
    expect(w.sent.at(-1)).toMatchObject({ type: 'inventory_update' })
    expect(w.sent.at(-1).emotes.map((e) => e.name)).toEqual(['Kappa'])
    const n = w.sent.length
    await w.api.elRebuild()
    expect(w.sent.length).toBe(n)
  })

  test('device items carry no hash for a third-party picture (a made-up one would be vouched as heatsync)', async () => {
    await w.api.elSave(em('Kappa', A))
    const [item] = await w.api.elItems([])
    expect(item).not.toHaveProperty('hash')
    expect(item.addedAt).toBe(0)
  })

  test('the account holding a word wins it: the device row of that word is not drawn', async () => {
    await w.api.elSave(em('Kappa', A))
    expect(await w.api.elItems(['Kappa'])).toEqual([])
  })

  test('signing out (empty account part) leaves no device row hidden or the account row behind', async () => {
    await w.api.elSave(em('Kappa', A))
    w.api.inv = [{ name: 'AccountOnly', hash: 'f'.repeat(64), url: 'https://heatsync.org/x', slot: 1 }]
    await w.api.elRebuild([])
    expect(w.api.inv.map((e) => e.name)).toEqual(['Kappa'])
  })
})

describe('signing in with a list on the device', () => {
  const saved = async (rg) => {
    await rg.api.elSave(em('Kappa', A))
    await rg.api.elSave(em('Pog', B))
    await seen(rg)
    await rg.api.elHandle({ op: 'rename', oldName: 'Pog', word: 'pp' })
  }

  test('signed out nothing is ever posted', async () => {
    await saved(w)
    await w.api.elHandle({ op: 'state' })
    await w.api.elRebuild()
    expect(w.calls).toEqual([])
  })

  test('the state read alone posts nothing (the question comes first)', async () => {
    const s = rig({ token: 'tok' })
    await saved(s)
    const st = await s.api.elHandle({ op: 'state' })
    expect(st.rows).toHaveLength(2)
    expect(s.calls.filter((c) => c.method !== 'GET')).toEqual([])
  })

  test('yes: the plain one goes in a batch, the aliased one is an add under its REAL name, then the rename', async () => {
    const s = rig({ token: 'tok' })
    await saved(s)
    const r = await s.api.elBring()
    expect(r).toMatchObject({ brought: 2, left: 0, failed: false })
    const posts = s.calls.filter((c) => c.method !== 'GET')
    const imp = posts.find((c) => c.path === '/api/user/emotes/import')
    expect(imp.body.emotes.map((e) => e.name)).toEqual(['Kappa'])
    expect(imp.body.source).toBe('device')
    const add = posts.find((c) => c.path === '/api/user/emotes')
    expect(add.body).toMatchObject({ emoteName: 'Pog', customName: 'Pog', source: '7tv', sourceId: B })
    expect(posts.find((c) => c.method === 'PUT')).toMatchObject({
      path: '/api/user/emotes/7/rename',
      body: { newName: 'pp' },
    })
    expect(await s.api.elRead()).toEqual([])
  })

  test('an alias is never sent as emoteName or customName on an add', async () => {
    const s = rig({ token: 'tok' })
    await saved(s)
    await s.api.elBring()
    for (const c of s.calls) {
      expect(c.body?.emoteName).not.toBe('pp')
      expect(c.body?.customName).not.toBe('pp')
    }
  })

  test('a refused batch keeps its entries on the device, and a retry changes nothing twice', async () => {
    const s = rig({ token: 'tok' })
    s.failImport = true
    await s.api.elSave(em('Kappa', A))
    const r = await s.api.elBring()
    expect(r).toMatchObject({ brought: 0, left: 1, failed: true })
    s.failImport = false
    expect(await s.api.elBring()).toMatchObject({ brought: 1, left: 0, failed: false })
    expect(s.account).toHaveLength(1)
    expect(await s.api.elBring()).toMatchObject({ brought: 0, left: 0 })
  })

  test('an aliased entry whose real name the account already holds stays on the device', async () => {
    const s = rig({
      token: 'tok',
      account: [{ custom_name: 'Pog', url: url(C), source: '7tv', source_id: C, slot: 3 }],
    })
    await s.api.elSave(em('Pog', B))
    await seen(s)
    await s.api.elHandle({ op: 'rename', oldName: 'Pog', word: 'pp' })
    const r = await s.api.elBring()
    expect(r).toMatchObject({ brought: 0, left: 1 })
    expect(s.calls.filter((c) => c.method !== 'GET')).toEqual([])
  })

  test('an account that cannot be read posts nothing and loses nothing', async () => {
    const s = rig({ token: null })
    await s.api.elSave(em('Kappa', A))
    expect(await s.api.elBring()).toMatchObject({ failed: true, left: 1 })
    expect(await s.api.elRead()).toHaveLength(1)
  })
})
