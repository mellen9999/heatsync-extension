/**
 * Favorites that never say "full": past the limit the one used longest ago quietly goes (shared/emote-fav-lru.ts, the
 * site's file byte for byte, as the multichat bundle carries it: `hsFavLru`). Two halves:
 *
 *  - the rule: tests/favorites-lru.vectors.json, one file, the same cases every app runs against its own port. A kind
 *    or a field this runner does not know fails, never skips.
 *  - the glue (src/multichat/emote-favorites.js): the account's write is never over 32 records or 9000 bytes, a send
 *    counts as a use after it has left, a move is not a use, a list saved before there were times stays exactly as it
 *    was, and a store that is junk is ignored, never wiped.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const L = globalThis.hsFavLru
const file = JSON.parse(readFileSync(join(import.meta.dir, 'favorites-lru.vectors.json'), 'utf8'))
const bytes = (v) => new TextEncoder().encode(JSON.stringify(v)).length

// ── the vectors ───────────────────────────────────────────────────────────────

const KNOWN = {
  add: ['kind', 'name', 'list', 'rec', 'now', 'expect'],
  addseq: ['kind', 'name', 'count', 'now0', 'expect'],
  use: ['kind', 'name', 'list', 'at', 'now', 'expect'],
  usethenadd: ['kind', 'name', 'list', 'at', 'useNow', 'rec', 'addNow', 'expect'],
  oldest: ['kind', 'name', 'list', 'expect'],
  fit: ['kind', 'name', 'list', 'extra', 'max', 'budget', 'spare', 'expect'],
  copy: ['kind', 'name', 'list', 'expect'],
  reconcile: ['kind', 'name', 'local', 'remote', 'base', 'now', 'expect'],
}
const EXPECT = [
  'len',
  'lenMax',
  'names',
  'head',
  'with',
  'without',
  'last',
  'u',
  'unchanged',
  'noClock',
  'bytesMax',
  'fieldsKept',
]
const must = (obj, allowed, where) => {
  for (const k of Object.keys(obj))
    if (!allowed.includes(k)) throw new Error(`${where}: "${k}" is not one this runner understands`)
}

const tag = (f) => /^E\d+/.exec(f.name)[0]
function rec(i, shape = 'plain') {
  const base = { name: `E${i}`, url: `https://cdn.7tv.app/emote/ID${i}/2x.webp`, provider: '7tv', id: `ID${i}` }
  if (shape === 'plain') return base
  if (shape === 'full') {
    return {
      name: `E${i}`,
      url: 'https://cdn.heatsync.org/uploads/a.webp',
      provider: 'hs',
      hash: 'f'.repeat(64),
      zeroWidth: true,
      animated: true,
    }
  }
  if (shape === 'worst') {
    const pad = String(i).padStart(2, '0')
    return {
      name: `E${i}`.padEnd(50, 'x'),
      url: `https://cdn.heatsync.org/uploads/${pad}${'a'.repeat(62)}.webp`,
      provider: 'hs',
      hash: 'f'.repeat(64),
      zeroWidth: true,
      animated: true,
    }
  }
  if (shape === 'mix') return { ...base, name: `E${i}`.padEnd(1 + ((i * 13) % 100), 'n'), id: 'd'.repeat((i * 7) % 80) }
  throw new Error(`shape "${shape}" is not one this runner understands`)
}
const clockOf = (spec, i) => {
  if (spec === undefined || spec === null) return undefined
  if (Array.isArray(spec)) return spec[i] === null ? undefined : spec[i]
  must(spec, ['from', 'step', 'at', 'mul', 'mod'], 'u')
  if (spec.mul !== undefined) return (i * spec.mul) % spec.mod
  const at = spec.at && Object.hasOwn(spec.at, String(i)) ? spec.at[String(i)] : undefined
  return at !== undefined ? at : spec.from + i * spec.step
}
function list(spec) {
  must(spec, ['n', 'shape', 'u'], 'list')
  return Array.from({ length: spec.n }, (_, i) => {
    const u = clockOf(spec.u, i)
    return { ...rec(i, spec.shape), ...(u === undefined ? {} : { u }) }
  })
}
const one = (spec) => ({ ...rec(spec.i), ...(spec.u === undefined ? {} : { u: spec.u }) })
const same = (a, b) => a.name === b.name && a.url === b.url

function check(c, out) {
  const e = c.expect
  if (Array.isArray(e)) return expect(out).toEqual(e)
  must(e, EXPECT, `${c.name} expect`)
  const names = Array.isArray(out) ? out.map(tag) : []
  if (e.len !== undefined) expect(out).toHaveLength(e.len)
  if (e.lenMax !== undefined) expect(out.length).toBeLessThanOrEqual(e.lenMax)
  if (e.names) expect(names).toEqual(e.names)
  if (e.head) expect(names.slice(0, e.head.length)).toEqual(e.head)
  for (const n of e.with || []) expect(names).toContain(n)
  for (const n of e.without || []) expect(names).not.toContain(n)
  if (e.last) {
    expect(tag(out.at(-1))).toBe(`E${e.last.i}`)
    if (e.last.u !== undefined) expect(out.at(-1).u).toBe(e.last.u)
  }
  if (e.u) expect(out.map((f) => f.u)).toEqual(e.u)
  if (e.noClock) for (const f of out) expect('u' in f).toBe(false)
  if (e.bytesMax !== undefined) expect(bytes(out)).toBeLessThanOrEqual(e.bytesMax)
}

function run(c) {
  if (!KNOWN[c.kind]) throw new Error(`case kind "${c.kind}" is not one this runner understands`)
  must(c, KNOWN[c.kind], c.name)
  if (c.kind === 'add') return L.addFav(list(c.list), one(c.rec), c.now)
  if (c.kind === 'addseq') {
    let l = []
    for (let i = 0; i < c.count; i++) l = L.addFav(l, rec(i), c.now0 + i)
    return l
  }
  if (c.kind === 'use') {
    const l = list(c.list)
    const out = L.useFav(l, c.at, c.now)
    expect(out === l, `${c.name}: unchanged`).toBe(c.expect.unchanged)
    return out
  }
  if (c.kind === 'usethenadd') return L.addFav(L.useFav(list(c.list), c.at, c.useNow), one(c.rec), c.addNow)
  if (c.kind === 'oldest') return L.oldestFirst(list(c.list))
  if (c.kind === 'fit')
    return L.fitLru([...list(c.list), ...(c.extra ? [one(c.extra)] : [])], c.max, c.budget ?? null, c.spare ?? -1)
  if (c.kind === 'copy') {
    const l = list(c.list)
    const out = L.syncCopy(l)
    if (c.expect.fieldsKept) {
      const { u: _u, ...rest } = l[0]
      expect(out).toEqual([rest])
    }
    return out
  }
  const item = (v) => (typeof v === 'number' ? rec(v) : one(v))
  return L.reconcile(list(c.local), c.remote.map(item), c.base.map(item), same, c.now)
}

describe('the vectors', () => {
  test("the file says what the account carries and what a device keeps, and they are the site's", () => {
    const lim = readFileSync(join(import.meta.dir, '..', 'shared', 'emote-list.ts'), 'utf8')
    const num = (k) => Number(new RegExp(`export const ${k} = (\\d+)`).exec(lim)[1])
    expect(file.limits).toEqual({ max: num('FAV_MAX'), bytes: num('FAV_BYTES'), keep: num('FAV_KEEP') })
    expect(file.version).toBe(1)
    const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'emote-favorites.js'), 'utf8')
    for (const [k, v] of [
      ['HS_FAV_MAX', file.limits.max],
      ['HS_FAV_BYTES', file.limits.bytes],
      ['HS_FAV_KEEP', file.limits.keep],
    ]) {
      expect(src).toContain(`const ${k} = ${v}\n`)
    }
  })
  for (const c of file.cases) test(`${c.kind}: ${c.name}`, () => check(c, run(c)))
})

// ── the glue ──────────────────────────────────────────────────────────────────

const stv = (id) => ({ url: `https://cdn.7tv.app/emote/${id}/2x.webp`, source: '7tv', state: 'global' })
const tick = () => new Promise((r) => setTimeout(r, 5))
const TOOK = { ok: true, ts: 1 }
function world(opts = {}) {
  const rig = lawOfferRig({ usage: true, ...opts })
  rig.fetch = () => TOOK
  rig.kv.set('auth_token', 'x')
  rig.kv.set('user_info', { id: 7 })
  return rig
}
const pins = (rig, n, from = 0) => {
  for (let i = from; i < from + n; i++) expect(rig.hsToggleFavorite(`E${i}`, stv(`ID${i}`))).toBe('added')
}
const puts = (rig) => rig.calls.filter((c) => c.method === 'PUT')

describe('a pin never says full', () => {
  test('the 33rd pin is taken, the account is sent its 32 most recently used, and no toast is shown', async () => {
    const rig = world()
    pins(rig, 32)
    await tick()
    rig.calls.length = 0
    expect(rig.hsToggleFavorite('Over', stv('OVER'))).toBe('added')
    await tick()
    expect(rig.favorites()).toHaveLength(33)
    const sent = puts(rig).at(-1).body.patches.emoteFavorites
    expect(sent).toHaveLength(32)
    expect(sent.map((f) => f.name)).not.toContain('E0')
    expect(sent.at(-1).name).toBe('Over')
    for (const f of sent) expect('u' in f).toBe(false)
    expect(rig.kv.get('emote_favorites')).toEqual(sent)
    const items = rig.hsFavMenuItems({
      emoteName: 'More',
      emoteUrl: stv('MORE').url,
      source: '7tv',
      wrapper: { dataset: {} },
    })
    items[0].fn()
    expect(rig.toasts).toEqual([])
  })

  test('the device keeps up to 300 with their times, past that the one used longest ago goes', async () => {
    const rig = world()
    pins(rig, 305)
    await tick()
    expect(rig.favorites()).toHaveLength(300)
    expect(rig.favorites()[0].name).toBe('E5')
    const dev = rig.kv.get('emote_favorites_device')
    expect(dev.list).toHaveLength(300)
    expect(dev.list.every((f) => typeof f.u === 'number')).toBe(true)
    expect(dev.base).toHaveLength(32)
  })

  test('the account write is never over 32 records or 9000 bytes, whatever the records', async () => {
    const rig = world()
    for (let i = 0; i < 40; i++) {
      rig.hsToggleFavorite(`E${i}`.padEnd(100, 'x'), {
        url: `https://cdn.heatsync.org/uploads/${'a'.repeat(60)}${i}.webp`,
        source: 'heatsync',
        id: 'i'.repeat(80),
        hash: 'f'.repeat(64),
      })
      await tick()
    }
    for (const p of puts(rig)) {
      const sent = p.body.patches.emoteFavorites
      expect(sent.length).toBeLessThanOrEqual(32)
      expect(bytes(sent)).toBeLessThanOrEqual(9000)
    }
    expect(puts(rig).length).toBeGreaterThan(0)
  })
})

describe('a send is a use', () => {
  test('a favorite in a sent line is used now, after the send; the account hears nothing of a clock', async () => {
    const rig = world()
    pins(rig, 3)
    await tick()
    rig.calls.length = 0
    const before = rig.favorites().map((f) => f.u)
    rig.hsNoteFavoritesUsed([{ name: 'E0', url: stv('ID0').url }])
    expect(rig.favorites()[0].u).toBeGreaterThanOrEqual(before[0])
    await tick()
    expect(puts(rig)).toEqual([])
    expect(rig.kv.get('emote_favorites_device').list[0].u).toBe(rig.favorites()[0].u)
    // a line with no favorite in it writes nothing at all
    rig.kv.delete('emote_favorites_device')
    rig.hsNoteFavoritesUsed([{ name: 'Nope', url: stv('NOPE').url }])
    await tick()
    expect(rig.kv.has('emote_favorites_device')).toBe(false)
  })

  test('the real send path (lawNoteSent) records it, off the send: a timer, not the call', async () => {
    const rig = world({ room: {} })
    pins(rig, 2)
    await tick()
    rig.kv.delete('emote_favorites_device')
    rig.lawNoteSent([{ name: 'E1', url: stv('ID1').url }])
    expect(rig.kv.has('emote_favorites_device')).toBe(false)
    await tick()
    expect(rig.kv.get('emote_favorites_device').list.find((f) => f.name === 'E1').u).toBeGreaterThan(0)
  })

  test('a used old favorite outlives newer ones when the list is full', async () => {
    const rig = world()
    pins(rig, 300)
    await tick()
    rig.hsNoteFavoritesUsed([{ name: 'E0', url: stv('ID0').url }])
    await tick()
    rig.hsToggleFavorite('New', stv('NEW'))
    await tick()
    const names = rig.favorites().map((f) => f.name)
    expect(names).toContain('E0')
    expect(names).not.toContain('E1')
  })

  test('a move is not a use: the record keeps its time', async () => {
    const rig = world()
    pins(rig, 3)
    await tick()
    const at = rig.favorites().map((f) => f.u)
    expect(rig.hsMoveFavorite('E2', stv('ID2'), 'first')).toBe(true)
    expect(rig.favorites().map((f) => f.name)).toEqual(['E2', 'E0', 'E1'])
    expect(rig.favorites().map((f) => f.u)).toEqual([at[2], at[0], at[1]])
  })
})

describe('what is on the device is never lost on upgrade, and junk is ignored', () => {
  const recs = (n) =>
    Array.from({ length: n }, (_, i) => ({ name: `E${i}`, url: stv(`ID${i}`).url, provider: '7tv', id: `ID${i}` }))

  test('a list of 32 or fewer from before stays exactly as it was, and the account copy equals it', async () => {
    for (const n of [1, 5, 32]) {
      const rig = world()
      rig.kv.set('emote_favorites', recs(n))
      rig.kv.set('emote_favorites_owner', '7')
      rig.fetch = () => ({ ok: true, ts: 1, data: { settings: { emoteFavorites: recs(n) } } })
      await rig.hsLoadFavorites()
      expect(rig.favorites()).toEqual(recs(n))
      expect(rig.kv.get('emote_favorites')).toEqual(recs(n))
      // the first pin after the upgrade keeps every old one (no clock = oldest, nothing past the limit goes yet)
      rig.hsToggleFavorite('New', stv('NEW'))
      expect(rig.favorites().slice(0, n)).toEqual(recs(n))
    }
  })

  test('a store that is not a list is ignored, not wiped: the account copy shows and the junk stays until a write', async () => {
    for (const junk of ['junk', 5, null, { list: 'x', base: [] }, { list: [], base: 'x' }, []]) {
      const rig = world()
      rig.kv.set('emote_favorites', recs(3))
      rig.kv.set('emote_favorites_owner', '7')
      rig.kv.set('emote_favorites_device', junk)
      rig.fetch = () => ({ ok: true, ts: 1, data: { settings: { emoteFavorites: recs(3) } } })
      await rig.hsLoadFavorites()
      expect(rig.favorites()).toEqual(recs(3))
      expect(rig.kv.get('emote_favorites_device')).toEqual(junk)
      expect(rig.kv.get('emote_favorites')).toEqual(recs(3))
    }
  })

  test('a record with a junk clock is kept as one without; the record itself stays', () => {
    const rig = world()
    const dev = rig.hsFavDevice({
      list: [
        { ...recs(1)[0], u: 'soon' },
        { ...recs(2)[1], u: -4 },
        { ...recs(3)[2], u: 7 },
      ],
      base: [],
    })
    expect(dev.list.map((f) => f.u)).toEqual([undefined, undefined, 7])
    expect(dev.list.map((f) => f.name)).toEqual(['E0', 'E1', 'E2'])
  })

  test("a load keeps this device's longer list and takes the account's change: removed there goes, new there is used now", async () => {
    const rig = world()
    const own = recs(40).map((f, i) => ({ ...f, u: 100 + i }))
    rig.kv.set('emote_favorites_owner', '7')
    rig.kv.set('emote_favorites_device', { list: own, base: recs(40).slice(8) })
    rig.kv.set('emote_favorites', recs(40).slice(8))
    // the account lost E10 and gained Far
    const remote = [
      ...recs(40)
        .slice(8)
        .filter((f) => f.name !== 'E10'),
      { name: 'Far', url: stv('FAR').url, provider: '7tv', id: 'FAR' },
    ]
    rig.fetch = () => ({ ok: true, ts: 1, data: { settings: { emoteFavorites: remote } } })
    await rig.hsLoadFavorites()
    const names = rig.favorites().map((f) => f.name)
    expect(names).not.toContain('E10')
    expect(names.slice(0, 3)).toEqual(['E8', 'E9', 'E11'])
    expect(names).toContain('Far')
    // device-only: it fell out of the copy and stays, after the rest
    expect(names.slice(-8)).toEqual(['E0', 'E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7'])
    expect(rig.favorites().find((f) => f.name === 'E9').u).toBe(109)
    expect(rig.favorites().find((f) => f.name === 'Far').u).toBeGreaterThan(1_700_000_000_000)
  })

  test('signing in merges the device list into the account: all kept, the account sent the 32 newest', async () => {
    const rig = world()
    rig.sign(false)
    rig.kv.delete('auth_token')
    pins(rig, 50)
    await tick()
    expect(rig.kv.get('emote_favorites')).toHaveLength(32)
    expect(rig.kv.get('emote_favorites_device').list).toHaveLength(50)
    rig.kv.set('auth_token', 'x')
    rig.sign(true, '7')
    const theirs = [{ name: 'Acct', url: stv('ACCT').url, provider: '7tv', id: 'ACCT' }]
    rig.fetch = (_path, o) =>
      o?.method === 'PUT' ? TOOK : { ok: true, ts: 1, data: { settings: { emoteFavorites: theirs } } }
    rig.calls.length = 0
    await rig.hsLoadFavorites()
    expect(rig.favorites()).toHaveLength(51)
    expect(rig.favorites()[0].name).toBe('Acct')
    const sent = puts(rig).at(-1).body.patches.emoteFavorites
    expect(sent).toHaveLength(32)
    expect(bytes(sent)).toBeLessThanOrEqual(9000)
  })

  test('a list code carries only what the account carries', async () => {
    const rig = world()
    pins(rig, 40)
    expect(rig.hsFavKeys()).toHaveLength(40)
    expect(rig.hsFavKeys({ account: true })).toHaveLength(32)
  })

  test("another tab's store replaces this one's, and a sign-out empties it", () => {
    const rig = world()
    const list = recs(3).map((f, i) => ({ ...f, u: i + 1 }))
    rig.hsFavStorageChanged(
      { emote_favorites_device: { newValue: { list, base: recs(3) } }, emote_favorites: { newValue: recs(3) } },
      'local',
    )
    expect(rig.favorites()).toEqual(list)
    expect(rig.dirty).toBe(1)
    // a store written as junk by something else is no answer
    rig.hsFavStorageChanged({ emote_favorites_device: { newValue: 'junk' } }, 'local')
    expect(rig.favorites()).toEqual(list)
    rig.hsFavStorageChanged({ emote_favorites_device: { oldValue: {} }, emote_favorites: { oldValue: [] } }, 'local')
    expect(rig.favorites()).toEqual([])
  })

  test('the worker writing the account copy while no tab was looking is news from elsewhere', () => {
    const rig = world()
    const list = recs(3).map((f, i) => ({ ...f, u: i + 1 }))
    rig.hsFavStorageChanged({ emote_favorites_device: { newValue: { list, base: recs(3) } } }, 'local')
    rig.hsFavStorageChanged(
      { emote_favorites: { newValue: [recs(3)[0], { name: 'Far', url: stv('FAR').url, provider: '7tv', id: 'FAR' }] } },
      'local',
    )
    expect(rig.favorites().map((f) => f.name)).toEqual(['E0', 'Far'])
  })
})
