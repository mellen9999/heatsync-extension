/**
 * Tab's remote step and the picker's 7tv / bttv / ffz chips ask heatsync's catalog search first
 * (src/multichat/catalog-search.js): one request for all three providers, a page that is the whole answer, and
 * today's direct calls (paging included) when the server cannot answer. Real code: catalog-search.js and the three
 * mcSearch*Api functions of emotes.js, carved. Stubs: apiFetch (the background) and fetch (the providers).
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cwCatsOf } from '../src/lib/emote-cw.js'

const ROOT = join(import.meta.dir, '..', 'src', 'multichat')
const CATALOG = readFileSync(join(ROOT, 'catalog-search.js'), 'utf8')
const EMOTES = readFileSync(join(ROOT, 'emotes.js'), 'utf8')
const from = EMOTES.indexOf('const MC_SEVEN_TV_V4_GQL')
const to = EMOTES.indexOf('// Native HeatSync emote directory.')
if (from < 0 || to < from) throw new Error('mcSearch*Api carve markers not found')

let asks // apiFetch calls
let direct // provider urls fetched directly
let server // what apiFetch answers: a function(path) or a value
let rig

const hit = (provider, name, extra = {}) => ({
  name,
  url: `https://cdn.example/${provider}/${name}.webp`,
  provider,
  id: `${provider}-${name}`,
  animated: false,
  ...extra,
})
const okAnswer = (results) => ({ ok: true, data: { results, merged: [], partial: false } })

beforeEach(() => {
  asks = []
  direct = []
  server = okAnswer({ '7tv': [hit('7tv', 'kapA')], bttv: [hit('bttv', 'kapB')], ffz: [hit('ffz', 'kapC')] })
  const apiFetch = async (path, opts) => {
    asks.push({ path, opts })
    return typeof server === 'function' ? server(path) : server
  }
  const fetchStub = async (url) => {
    direct.push(String(url))
    const body = String(url).includes('7tv')
      ? { data: { emotes: { search: { items: [{ id: 'D7', defaultName: 'kapD', flags: {} }] } } } }
      : { emoticons: [{ id: 5, name: 'kapE', urls: { 1: 'https://cdn.frankerfacez.com/emote/5/1' } }] }
    return { ok: true, json: async () => body }
  }
  rig = new Function(
    'apiFetch',
    'fetch',
    'MC_PAGE_SIZE',
    'cwCatsOf',
    `${CATALOG}\n${EMOTES.slice(from, to)}\nreturn { catalogPage, catalogPageIsLast, mcSearch7tvApi, mcSearchFfzApi, mcSearchBttvApi, catalogAsks, catalogServed }`,
  )(apiFetch, fetchStub, { '7tv': 24, bttv: 100, ffz: 200 }, cwCatsOf)
})

describe('the catalog answers first', () => {
  test('one request serves 7tv, bttv and ffz for a query: no login, all three providers', async () => {
    const [s, b, f] = await Promise.all([
      rig.mcSearch7tvApi('kap', undefined, { page: 1, perPage: 60 }),
      rig.mcSearchBttvApi('kap', undefined, { page: 1 }),
      rig.mcSearchFfzApi('kap', undefined, { page: 1 }),
    ])
    expect(asks).toHaveLength(1)
    expect(asks[0].path).toBe('/api/emote-search?q=kap&p=7tv,bttv,ffz')
    expect(asks[0].opts).toEqual({ auth: false })
    expect(s.map((e) => e.name)).toEqual(['kapA'])
    expect(b.map((e) => e.name)).toEqual(['kapB']) // bttv hits return
    expect(f.map((e) => e.name)).toEqual(['kapC'])
    expect(b[0]).toMatchObject({ provider: 'bttv', id: 'bttv-kapB', zeroWidth: false })
    expect(direct).toEqual([])
  })

  test('the query is encoded', async () => {
    await rig.mcSearchBttvApi('a&b c', undefined, { page: 1 })
    expect(asks[0].path).toBe('/api/emote-search?q=a%26b%20c&p=7tv,bttv,ffz')
  })

  test('the server page is the whole answer: flagged exhausted, and page 2 is empty without a direct call', async () => {
    const p1 = await rig.mcSearch7tvApi('kap', undefined, { page: 1 })
    expect(p1.exhausted).toBe(true)
    expect(rig.catalogPageIsLast(p1, 24)).toBe(true)
    const p2 = await rig.mcSearch7tvApi('kap', undefined, { page: 2 })
    expect(p2).toEqual([])
    expect(rig.catalogPageIsLast(p2, 24)).toBe(true)
    expect(direct).toEqual([])
    expect(asks).toHaveLength(1)
  })

  test('a repeat of the query is the kept answer', async () => {
    await rig.mcSearchFfzApi('kap', undefined, { page: 1 })
    await rig.mcSearchFfzApi('kap', undefined, { page: 1 })
    expect(asks).toHaveLength(1)
  })

  test('hits with no name or no https url are dropped', async () => {
    server = okAnswer({
      '7tv': [hit('7tv', 'ok'), { name: 'bad', url: 'javascript:1' }, { url: 'https://x/y' }, null, hit('7tv', 'ok2')],
      bttv: [],
      ffz: [],
    })
    const r = await rig.mcSearch7tvApi('ok', undefined, { page: 1 })
    expect(r.map((e) => e.name)).toEqual(['ok', 'ok2'])
  })

  test('an aborted search throws AbortError, never answers a stale query', async () => {
    const ac = new AbortController()
    const p = rig.mcSearch7tvApi('kap', ac.signal, { page: 1 })
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe("when the server cannot answer, today's direct calls stand", () => {
  for (const [label, answer] of [
    ['a refusal', { ok: false, status: 503, error: 'down' }],
    ['no answer shape', { ok: true, data: {} }],
    ['nothing back', undefined],
  ]) {
    test(`${label}: 7tv and ffz go direct, bttv is empty and exhausted`, async () => {
      server = answer
      const s = await rig.mcSearch7tvApi('kap', undefined, { page: 1, perPage: 60 })
      const f = await rig.mcSearchFfzApi('kap', undefined, { page: 1 })
      const b = await rig.mcSearchBttvApi('kap', undefined, { page: 1 })
      expect(s.map((e) => e.name)).toEqual(['kapD'])
      expect(f.map((e) => e.name)).toEqual(['kapE'])
      expect(s.exhausted).toBeUndefined() // direct paging: only a short page ends it
      expect(b).toEqual([])
      expect(rig.catalogPageIsLast(b, 100)).toBe(true)
      expect(direct).toHaveLength(2)
    })
  }

  test('a failed answer is not kept: the next query asks the server again', async () => {
    server = { ok: false, status: 503 }
    await rig.mcSearch7tvApi('kap', undefined, { page: 1 })
    server = okAnswer({ '7tv': [hit('7tv', 'kapA')], bttv: [], ffz: [] })
    const r = await rig.mcSearch7tvApi('kap', undefined, { page: 1 })
    expect(r.exhausted).toBe(true)
    expect(asks).toHaveLength(2)
  })

  test('paging stays direct once page 1 was direct (fallback paging)', async () => {
    server = { ok: false, status: 503 }
    await rig.mcSearch7tvApi('kap', undefined, { page: 1 })
    const p2 = await rig.mcSearch7tvApi('kap', undefined, { page: 2 })
    expect(p2.map((e) => e.name)).toEqual(['kapD'])
    expect(direct).toHaveLength(2)
    expect(asks).toHaveLength(1) // page 2 never asks the server
  })

  test('a provider the server left out falls back alone', async () => {
    server = okAnswer({ '7tv': [hit('7tv', 'kapA')], bttv: [] }) // no ffz key
    const f = await rig.mcSearchFfzApi('kap', undefined, { page: 1 })
    expect(f.map((e) => e.name)).toEqual(['kapE'])
    const s = await rig.mcSearch7tvApi('kap', undefined, { page: 1 })
    expect(s.exhausted).toBe(true)
  })
})

describe('the picker', () => {
  const src = EMOTES.replace(/\r\n/g, '\n')
  test('has a bttv chip and fetcher; the exhaustion test is the shared one', () => {
    expect(src).toContain("const MC_REMOTE_SOURCES = ['7tv', 'bttv', 'ffz', 'hs']")
    expect(src).toMatch(/MC_PROVIDER_FETCHERS = \{[^}]*bttv: mcSearchBttvApi/)
    expect(src).toContain('catalogPageIsLast(items, MC_PAGE_SIZE[p])')
  })
})

// The server marks every search answer with its content warning (`cw_cats`, `nsfw`); the direct fallbacks carry what
// their provider can say (7tv's own flag; ffz none). Either way it lands as `cwCats`, the field the overlay's gate reads.
describe('a content warning rides every search answer', () => {
  test("the catalog's cw_cats and nsfw become cwCats; a clean answer carries none", async () => {
    server = okAnswer({
      '7tv': [
        hit('7tv', 'lewd', { cw_cats: ['sexual'], nsfw: true }),
        hit('7tv', 'clean', { cw_cats: [], nsfw: false }),
      ],
      bttv: [hit('bttv', 'gun', { cw_cats: ['weapons'] })],
      ffz: [hit('ffz', 'old')], // a server that predates the field: unflagged
    })
    const s = await rig.mcSearch7tvApi('x', undefined, { page: 1 })
    const b = await rig.mcSearchBttvApi('x', undefined, { page: 1 })
    const f = await rig.mcSearchFfzApi('x', undefined, { page: 1 })
    expect(s.map((e) => e.cwCats)).toEqual([['sexual'], null])
    expect(b[0].cwCats).toEqual(['weapons'])
    expect(f[0].cwCats).toBe(null)
  })

  test("7tv's direct search asks for its own flag and carries it; ffz's direct search flags nothing", async () => {
    server = { ok: false, status: 503 }
    const bodies = []
    const fetch7 = async (url, init) => {
      bodies.push(init?.body || '')
      const body = String(url).includes('7tv')
        ? {
            data: {
              emotes: {
                search: {
                  items: [
                    { id: 'N', defaultName: 'naughty', flags: { nsfw: true } },
                    { id: 'C', defaultName: 'calm', flags: { nsfw: false } },
                  ],
                },
              },
            },
          }
        : { emoticons: [{ id: 9, name: 'ffzy', urls: { 1: 'https://cdn.frankerfacez.com/emote/9/1' } }] }
      return { ok: true, json: async () => body }
    }
    const direct = new Function(
      'apiFetch',
      'fetch',
      'MC_PAGE_SIZE',
      'cwCatsOf',
      `${CATALOG}\n${EMOTES.slice(from, to)}\nreturn { mcSearch7tvApi, mcSearchFfzApi }`,
    )(async () => server, fetch7, { '7tv': 24, bttv: 100, ffz: 200 }, cwCatsOf)
    const s = await direct.mcSearch7tvApi('n', undefined, { page: 1 })
    const f = await direct.mcSearchFfzApi('n', undefined, { page: 1 })
    expect(JSON.parse(bodies[0]).query).toContain('nsfw')
    expect(s.map((e) => [e.name, e.cwCats])).toEqual([
      ['naughty', ['sexual']],
      ['calm', null],
    ])
    expect(f[0].cwCats).toBe(null)
  })
})
