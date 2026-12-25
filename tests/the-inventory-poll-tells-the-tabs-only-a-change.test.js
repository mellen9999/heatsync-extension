// The 60s inventory poll refetched the whole list and told every tab (rebuild, picker, storage write, cache write) even
// when nothing had changed. Now an unchanged list says nothing; a changed one, a held list that moved on its own, and the
// first fetch after the worker starts still tell the pages at once. The real poll runs here against stubs.
import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const SRC = bgSource()
const a = SRC.indexOf('function sameEmoteList(')
const b = SRC.indexOf('// Fetch blocked emotes', a)
if (a === -1 || b === -1) throw new Error('poll markers missing')
const POLL = SRC.slice(a, b)

const row = (name, extra = {}) => ({
  custom_name: name,
  url: `/e/${name}.webp`,
  hash: `h-${name}`,
  slot_number: 1,
  ...extra,
})

function rig(initial = []) {
  const state = { told: [], fetches: 0, body: { emotes: [row('KEKW'), row('POG', { slot_number: 2 })] } }
  const make = new Function(
    'state',
    'initial',
    `let lastInventoryFetch = 0, inventoryTold = null, inventoryFetchPromise = null, authConsecutiveFails = 0, inventoryFetchOK = true
     let emoteInventory = initial, lastBroadcastWasEmpty = false
     const log = () => {}, API_URL = 'https://x', withNsfwParam = (u) => u, absUrl = (u) => u, emoteAddedAtMs = () => 0
     const sanitizeEmoteList = (l) => l, elItems = async () => [], elRebuild = async () => {}
     const getAuthCookie = async () => 'tok'
     const fetchWithTimeout = async () => { state.fetches++; return { ok: true, json: async () => JSON.parse(JSON.stringify(state.body)) } }
     const broadcastToTabs = (m) => state.told.push(m)
     ${POLL}
     return {
       poll: async () => { lastInventoryFetch = 0; await fetchEmoteInventory() },
       held: () => emoteInventory,
       setHeld: (l) => { emoteInventory = l },
     }`,
  )
  return { state, ...make(state, initial) }
}

describe('the inventory poll', () => {
  test('the first fetch after the worker starts tells the tabs', async () => {
    const r = rig()
    await r.poll()
    expect(r.state.told.map((m) => m.type)).toEqual(['inventory_update'])
    expect(r.state.told[0].emotes.map((e) => e.name)).toEqual(['KEKW', 'POG'])
  })
  test('a first fetch tells even when the warm cache already holds the same list', async () => {
    const warm = [
      { name: 'KEKW', url: '/e/KEKW.webp', hash: 'h-KEKW', slot: 1 },
      { name: 'POG', url: '/e/POG.webp', hash: 'h-POG', slot: 2 },
    ]
    const r = rig(warm)
    await r.poll()
    expect(r.state.told.length).toBe(1)
  })
  test('an unchanged list afterwards tells nobody (one request, no broadcast, no storage write)', async () => {
    const r = rig()
    await r.poll()
    const told = r.held()
    for (let i = 0; i < 5; i++) await r.poll()
    expect(r.state.fetches).toBe(6)
    expect(r.state.told.length).toBe(1)
    expect(r.held()).toBe(told) // the held array is left as it was
  })
  test.each([
    ['a new emote', (b) => b.emotes.push(row('LUL', { slot_number: 3 }))],
    ['a removed emote', (b) => b.emotes.pop()],
    ['a moved slot', (b) => (b.emotes[0].slot_number = 9)],
    ['a changed use count', (b) => (b.emotes[0].usage_count = 4)],
    ['a flag', (b) => (b.emotes[1].zero_width = true)],
    ['a new flag list', (b) => (b.emotes[1].cw_cats = ['gore'])],
    ['a new emote picture', (b) => (b.emotes[0].hash = 'other')],
  ])('%s tells the tabs at once', async (_n, change) => {
    const r = rig()
    await r.poll()
    change(r.state.body)
    await r.poll()
    expect(r.state.told.length).toBe(2)
    await r.poll()
    expect(r.state.told.length).toBe(2) // and goes quiet again
  })
  test('a held list that moved on its own (an add or a remove that did not reach the server) is told the truth', async () => {
    const r = rig()
    await r.poll()
    r.setHeld([...r.held(), { name: 'GHOST', hash: 'h-g', url: '/g' }]) // the worker's optimistic add
    await r.poll()
    expect(r.state.told.length).toBe(2)
    expect(r.state.told[1].emotes.map((e) => e.name)).toEqual(['KEKW', 'POG'])
  })
  test('a sign-out that cleared the held list is followed by a tell', async () => {
    const r = rig()
    await r.poll()
    r.setHeld([])
    await r.poll()
    expect(r.state.told.length).toBe(2)
  })
})
