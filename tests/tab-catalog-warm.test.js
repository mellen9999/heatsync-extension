/**
 * Tab's catalog answer is asked for while the word is typed, not when Tab lands: after a pause (never per key),
 * one request per word, a longer word cut from a shorter word's WHOLE answer instead of asked again, and the
 * next few pictures loading before the press that draws them. Real code: catalog-search.js and the three
 * mcSearch*Api functions of emotes.js, carved. Stubs: apiFetch (the background), a manual clock, Image.
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cwCatsOf } from '../src/lib/emote-cw.js'

const ROOT = join(import.meta.dir, '..', 'src', 'multichat')
const CATALOG = readFileSync(join(ROOT, 'catalog-search.js'), 'utf8')
const EMOTES = readFileSync(join(ROOT, 'emotes.js'), 'utf8')
const RUNGS = readFileSync(join(ROOT, 'emote-rungs.js'), 'utf8')
const from = EMOTES.indexOf('async function mcSearch7tvApi')
const to = EMOTES.indexOf('// Native HeatSync emote directory.')

let asks
let images
let server
let timers
let now
let rig
/** the room's emotes as the law offers them for a word, and the frame the local warm waits for */
let room
let frames

const hit = (provider, name, extra = {}) => ({
  name,
  url: `https://cdn.example/${provider}/${name}.webp`,
  provider,
  id: `${provider}-${name}`,
  animated: false,
  ...extra,
})
const answer = (names, extra = {}) => {
  const rows = names.map((n, i) => hit(['7tv', 'bttv', 'ffz'][i % 3], n, extra))
  const results = { '7tv': [], bttv: [], ffz: [] }
  for (const r of rows) results[r.provider].push(r)
  return { ok: true, data: { results, merged: rows, partial: false } }
}
const tick = (ms) => {
  now += ms
  for (const t of [...timers]) {
    if (t.at <= now) {
      timers.splice(timers.indexOf(t), 1)
      t.fn()
    }
  }
}
const settle = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  asks = []
  images = []
  timers = []
  now = 0
  server = () => answer(['bbqSauce', 'bbqPls', 'xbbq', 'bbqGuy', 'bbqA', 'bbqB', 'bbqC'])
  const apiFetch = async (path) => {
    asks.push(path)
    return typeof server === 'function' ? server(path) : server
  }
  class FakeImage {
    set src(v) {
      images.push(v)
    }
    decode() {
      return Promise.resolve()
    }
  }
  const fakeSetTimeout = (fn, ms) => {
    const t = { fn, at: now + ms }
    timers.push(t)
    return t
  }
  const fakeClear = (t) => {
    const i = timers.indexOf(t)
    if (i >= 0) timers.splice(i, 1)
  }
  room = { matches: () => [], emotes: {}, hidden: new Set() }
  frames = []
  rig = new Function(
    'findEmoteMatches',
    'lookupEmoteWithOverlay',
    'hsEmoteHiddenForViewer',
    'requestAnimationFrame',
    'apiFetch',
    'MC_PAGE_SIZE',
    'cwCatsOf',
    'Image',
    'setTimeout',
    'clearTimeout',
    // the chip's file at the 1x rung: emotes.js getChatResUrl over the real ladders
    `${RUNGS}\nconst getChatResUrl = (u, v) => hsEmoteFileUrl(u, 1, v)\n${CATALOG}\n${EMOTES.slice(from, to)}\nreturn { catalogAsk, catalogWarm, catalogPreload, tabWarmLocal, mcSearch7tvApi, mcSearchBttvApi, mcSearchFfzApi }`,
  )(
    (w) => room.matches(w),
    (n) => (room.emotes[n] ? { emote: room.emotes[n] } : null),
    (e) => room.hidden.has(e),
    (fn) => frames.push(fn),
    apiFetch,
    { '7tv': 24, bttv: 100, ffz: 200 },
    cwCatsOf,
    FakeImage,
    fakeSetTimeout,
    fakeClear,
  )
})

describe('the request starts before Tab', () => {
  test('typing "bbq" and pausing asks the catalog once; Tab then finds it in hand with no new request', async () => {
    rig.catalogWarm(() => 'bbq')
    expect(asks).toHaveLength(0) // not on the key itself
    tick(249)
    expect(asks).toHaveLength(0)
    tick(1)
    expect(asks).toEqual(['/api/emote-search?q=bbq&p=7tv,bttv,ffz'])
    await settle()
    // Tab: the three provider reads of the cycle answer from the held ask
    const [s, b, f] = await Promise.all([
      rig.mcSearch7tvApi('bbq', undefined, { page: 1, perPage: 60 }),
      rig.mcSearchBttvApi('bbq', undefined, { page: 1 }),
      rig.mcSearchFfzApi('bbq', undefined, { page: 1 }),
    ])
    expect(asks).toHaveLength(1)
    expect(s.length + b.length + f.length).toBe(7)
  })

  test('a burst of keys sends nothing until it stops, and asks for the word as it is THEN', async () => {
    let word = 'bb'
    rig.catalogWarm(() => word)
    tick(150)
    word = 'bbq'
    rig.catalogWarm(() => word) // the next key restarts the wait
    tick(150)
    expect(asks).toHaveLength(0)
    tick(100)
    expect(asks).toEqual(['/api/emote-search?q=bbq&p=7tv,bttv,ffz'])
  })

  test('typing that went on while the answer came: its rows that hold the word as it is now load first', async () => {
    let word = 'bb'
    server = () => ({
      ...answer(['bbqA', 'bbqSauce', 'bbqSauce2', 'bbPls']),
      data: { ...answer(['bbqA', 'bbqSauce', 'bbqSauce2', 'bbPls']).data, partial: true },
    })
    rig.catalogWarm(() => word)
    tick(250)
    word = 'bbqs' // a key after the pause, before the answer
    await settle()
    expect(images).toEqual(['https://cdn.example/bttv/bbqSauce.webp', 'https://cdn.example/ffz/bbqSauce2.webp'])
  })

  test('nothing to ask (the word is not searchable, or gone) sends nothing', () => {
    rig.catalogWarm(() => '')
    tick(500)
    expect(asks).toHaveLength(0)
  })
})

describe('a longer word is cut from a shorter whole answer', () => {
  test('"bbq" after a whole "bb" answer is filtered locally: no request', async () => {
    server = () => answer(['bbqSauce', 'bbPls', 'bbqGuy'])
    await rig.catalogAsk('bb')
    expect(asks).toHaveLength(1)
    const r = await rig.catalogAsk('bbq')
    expect(asks).toHaveLength(1)
    expect(
      Object.values(r)
        .flat()
        .map((e) => e.name)
        .sort(),
    ).toEqual(['bbqGuy', 'bbqSauce'])
  })

  test('a tag hit in the shorter answer (a name without the word) means the longer word is asked', async () => {
    server = () => answer(['bbqSauce', 'ComfyBedge'])
    await rig.catalogAsk('bb')
    await rig.catalogAsk('bbq')
    expect(asks).toHaveLength(2)
  })

  test('a partial answer, or one at the server cap, is not the whole answer: the longer word is asked', async () => {
    server = () => ({ ...answer(['bbqSauce']), data: { ...answer(['bbqSauce']).data, partial: true } })
    await rig.catalogAsk('bb')
    await rig.catalogAsk('bbq')
    expect(asks).toHaveLength(2)
    asks.length = 0
    server = () => answer(Array.from({ length: 300 }, (_, i) => `bbq${i}`))
    await rig.catalogAsk('kk')
    await rig.catalogAsk('kkq')
    expect(asks).toHaveLength(2)
  })

  test('a different word is never cut from an unrelated one', async () => {
    await rig.catalogAsk('bb')
    await rig.catalogAsk('pog')
    expect(asks).toHaveLength(2)
  })
})

describe('the next pictures load before the press', () => {
  test('the first five clean pictures start loading when the answer lands, each url once', async () => {
    rig.catalogWarm(() => 'bbq')
    tick(250)
    await settle()
    expect(images).toHaveLength(5)
    expect(images[0]).toBe('https://cdn.example/7tv/bbqSauce.webp')
    rig.catalogPreload([hit('7tv', 'bbqSauce'), hit('bttv', 'bbqPls')]) // the cycle asks again
    expect(images).toHaveLength(5)
  })

  test('the file warmed is the file the Tab chip draws (its rung, webp), not the catalog raw one', () => {
    // a 7tv search hit comes as the 4x avif; the chip asks getChatResUrl for the 1x webp, so warming the raw
    // file left the chip's own file to load at the press, drawn as the name until it landed
    rig.catalogPreload([
      { ...hit('7tv', 'bbqSauce'), url: 'https://cdn.7tv.app/emote/01ABC/4x.avif' },
      { ...hit('bttv', 'bbqPls'), url: 'https://cdn.betterttv.net/emote/5f1/3x.webp' },
    ])
    expect(images).toEqual(['https://cdn.7tv.app/emote/01ABC/1x.webp', 'https://cdn.betterttv.net/emote/5f1/1x.webp'])
  })

  test('a flagged or non-https picture is never fetched ahead', () => {
    rig.catalogPreload([
      hit('7tv', 'nsfwOne', { cwCats: ['sexual'] }),
      { ...hit('7tv', 'plain'), url: 'http://cdn.example/x.webp' },
      hit('7tv', 'clean'),
    ])
    expect(images).toEqual(['https://cdn.example/7tv/clean.webp'])
  })
})

describe("the room's own pictures load on the typing pause, never on the key", () => {
  const roomEmote = (name) => ({ name, url: `https://cdn.example/room/${name}.webp` })
  test("the first Tab picks of the word start loading once typing pauses, through the chip's own lookup", () => {
    for (const n of ['Qux4', 'Qux40', 'Qux41']) room.emotes[n] = roomEmote(n)
    room.matches = (w) =>
      Object.keys(room.emotes)
        .filter((n) => n.startsWith(w))
        .map((name) => ({ type: 'emote', name }))
    rig.tabWarmLocal(() => 'Qux4')
    tick(119)
    expect(images).toHaveLength(0)
    tick(1)
    expect(images).toEqual([
      'https://cdn.example/room/Qux4.webp',
      'https://cdn.example/room/Qux40.webp',
      'https://cdn.example/room/Qux41.webp',
    ])
  })

  test('a burst of keys costs nothing per key: no frame booked, no match read, until the pause, then one', () => {
    // the match walks every emote of every open leg: read in the frame after each key, it held back the letter
    // just typed, so every key drew late
    let reads = 0
    room.emotes.KEKw = roomEmote('KEKw')
    room.matches = () => {
      reads++
      return [{ type: 'emote', name: 'KEKw' }]
    }
    for (let i = 0; i < 30; i++) {
      rig.tabWarmLocal(() => 'KEKw'.slice(0, 1 + (i % 4)))
      tick(40) // a fast typist: a key every 40ms
    }
    expect(frames).toHaveLength(0)
    expect(reads).toBe(0)
    tick(120)
    expect(reads).toBe(1)
    expect(images).toEqual(['https://cdn.example/room/KEKw.webp'])
  })

  test('emoji, a hidden emote and a name the lookup does not know are never fetched; no word asks nothing', () => {
    room.emotes.KEKw = roomEmote('KEKw')
    room.emotes.KEKflag = roomEmote('KEKflag')
    room.hidden.add(room.emotes.KEKflag)
    room.matches = () => [
      { type: 'emoji', name: 'kek' },
      { type: 'emote', name: 'KEKflag' },
      { type: 'emote', name: 'KEKgone' },
      { type: 'emote', name: 'KEKw' },
    ]
    rig.tabWarmLocal(() => 'KEK')
    tick(120)
    expect(images).toEqual(['https://cdn.example/room/KEKw.webp'])
    rig.tabWarmLocal(() => '')
    tick(120)
    expect(images).toHaveLength(1)
  })
})
