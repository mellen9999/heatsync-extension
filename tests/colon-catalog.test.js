/**
 * ":desert" lists what is here at once, and heatsync's emote search joins the END of the list when it answers
 * (src/multichat/colon-catalog.js). Real code: colon-catalog.js, catalog-search.js, the mcSearch*Api of emotes.js,
 * the emote law (the real offer, over a room the test owns) and the real colon-word reader of input.js. Stubs: apiFetch
 * (the background), a manual clock, the dropdown's draw. The route's real answer for "desert" is the fixture.
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cwCatsOf } from '../src/lib/emote-cw.js'
import { lawOfferRig } from './helpers/law-offer-rig.js'

const read = (...p) => readFileSync(join(import.meta.dir, '..', 'src', ...p), 'utf8')
const COLON = read('multichat', 'colon-catalog.js')
const CATALOG = read('multichat', 'catalog-search.js')
const EMOTES = read('multichat', 'emotes.js')
const INPUT = read('multichat', 'input.js')
const answer = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', 'emote-search-desert.json'), 'utf8'))

const carve = (src, a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)))
const SEARCH = carve(EMOTES, 'async function mcSearch7tvApi', '// Native HeatSync emote directory.')
const HS = carve(EMOTES, 'async function mcSearchHsApi', '\n// Provider → page-fetcher')
const TRIGGER = carve(INPUT, 'const _hsTriggerContextRe', 'function showEmojiDropdown')

let asks
let server
let timers
let now
let box
let drawn
let room
let rig
let dd

const tick = (ms) => {
  now += ms
  for (const t of [...timers].sort((a, b) => a.at - b.at)) {
    if (t.at <= now) {
      timers.splice(timers.indexOf(t), 1)
      t.fn()
    }
  }
}
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0))
}
/** a key: the box holds `text` with the caret at its end, the debounced local check runs (80ms), the rest restarts */
const type = (text) => {
  box.value = text
  box.selectionStart = text.length
  rig.colonRest()
  tick(80)
  rig.check()
}
const names = () => dd.matches.map((m) => m.name)
const route = (words) => {
  const rows = words.map((n) => ({
    name: n,
    url: `https://cdn.7tv.app/emote/${n}/1x.webp`,
    id: n
      .padEnd(26, '0')
      .toUpperCase()
      .replace(/[ILOU]/g, 'A'),
    animated: false,
    cw_cats: [],
    nsfw: false,
  }))
  return { ok: true, data: { results: { '7tv': rows, bttv: [], ffz: [], hs: [] }, merged: rows, partial: false } }
}

beforeEach(() => {
  asks = []
  timers = []
  now = 0
  drawn = []
  server = (path) => {
    const p = new URL(`https://x${path}`).searchParams.get('p')
    // the route answers each provider asked: the fixture, cut to those
    const results = Object.fromEntries(p.split(',').map((k) => [k, answer.results[k] || []]))
    const merged = answer.merged.filter((e) => p.split(',').includes(e.provider))
    return { ok: true, data: { results, merged, partial: false } }
  }
  const apiFetch = async (path) => {
    asks.push(path)
    return typeof server === 'function' ? server(path) : server
  }
  box = { value: '', selectionStart: 0 }
  dd = { active: false, matches: [], index: 0, query: '', plain: false }
  room = lawOfferRig({
    channelEmoteCaches: {
      'chan-a': new Map([
        ['DesertEagle', { url: 'https://cdn.7tv.app/emote/EAGLE/1x.avif', source: '7tv', state: 'global' }],
      ]),
    },
  })
  const fakeSetTimeout = (fn, ms) => {
    const t = { fn, at: now + ms }
    timers.push(t)
    return t
  }
  const fakeClear = (t) => {
    const i = timers.indexOf(t)
    if (i >= 0) timers.splice(i, 1)
  }
  const doc = {
    getElementById: () => ({ ...box, ...{} }),
    activeElement: null,
  }
  // the input element is live: its fields are read at call time
  const input = new Proxy({}, { get: (_, k) => box[k] })
  doc.getElementById = () => input
  doc.activeElement = input
  const built = new Function(
    'findEmoteMatches',
    'lawCatalogEmote',
    'document',
    'getSetting',
    'acState',
    'emojiAcState',
    'showEmojiDropdown',
    'EMOJI_DROPDOWN_MAX',
    'apiFetch',
    'MC_PAGE_SIZE',
    'cwCatsOf',
    'setTimeout',
    'clearTimeout',
    'Date',
    'getChatResUrl',
    `let wysiwygEnabled = false\n${TRIGGER}\n${CATALOG}\n${SEARCH}\n${HS}\n${COLON}\n` +
      // what checkEmojiAutocomplete does with the list (input.js), at the size it matters here
      `function check() {
        const ctx = getEmojiColonContext(document.getElementById())
        if (!ctx) return
        const matches = colonList(ctx.query)
        if (!matches.length) { emojiAcState.active = false; emojiAcState.matches = []; return }
        Object.assign(emojiAcState, { active: true, matches, query: ctx.query, plain: false, index: 0 })
        showEmojiDropdown(matches, 0)
      }
      return { colonRest, colonList, colonKeptRows, colonKept, check }`,
  )(
    (w, more) => room.findEmoteMatches(w, more),
    (it) => room.lawCatalogEmote(it),
    doc,
    (k) => room.settings[k],
    { active: false },
    dd,
    (matches, index) => void drawn.push({ names: matches.map((m) => m.name), index }),
    30,
    apiFetch,
    { '7tv': 24, bttv: 100, ffz: 200 },
    cwCatsOf,
    fakeSetTimeout,
    fakeClear,
    { now: () => now },
    (u) => u,
  )
  rig = built
})

describe('the keystroke path never waits on the network', () => {
  test('typing asks nothing: not on the key, not during the 100ms rest, and the local list draws at once', () => {
    type(':des')
    expect(asks).toHaveLength(0)
    tick(99 - 80)
    expect(asks).toHaveLength(0)
    expect(names()).toContain('DesertEagle')
  })

  test('the ask goes out once typing has rested 100ms, one request for the catalog and one for heatsync uploads', async () => {
    type(':dese')
    tick(20)
    await settle()
    expect(asks.sort()).toEqual(['/api/emote-search?q=dese&p=7tv,bttv,ffz', '/api/emote-search?q=dese&p=hs'])
  })

  test('every key restarts the rest: a burst asks only for the word it stops on', async () => {
    type(':des')
    type(':dese')
    type(':deser')
    await settle()
    expect(asks).toHaveLength(0)
    tick(19)
    await settle()
    expect(asks).toHaveLength(0)
    tick(1)
    await settle()
    expect(asks.every((a) => a.includes('q=deser&'))).toBe(true)
    expect(asks).toHaveLength(2)
  })

  test('two letters stay off the network, and so does the emoji-only list', async () => {
    type(':de')
    tick(500)
    await settle()
    expect(asks).toHaveLength(0)
    room.settings.colonListOrder = 'emojiOnly'
    type(':desert')
    tick(500)
    await settle()
    expect(asks).toHaveLength(0)
  })

  test('a word that is not an emote search (a link, a command) is never asked', async () => {
    type('see https://x.y/:des')
    tick(500)
    await settle()
    expect(asks.every((a) => !a.includes('https'))).toBe(true)
  })
})

describe('what the answer adds', () => {
  test('":desert" lists the local emote at once, then the catalog joins the end: every name that holds the word, one per name', async () => {
    type(':desert')
    expect(names()).toEqual(['DesertEagle'])
    tick(20)
    await settle()
    const got = dd.matches.map((m) => m.name)
    // what is here stays first, in place
    expect(got[0]).toBe('DesertEagle')
    // every provider's rows hold the word and appear once
    const want = new Set(answer.merged.filter((e) => e.name.toLowerCase().includes('desert')).map((e) => e.name))
    for (const n of got.slice(1)) expect(want.has(n)).toBe(true)
    expect(new Set(got).size).toBe(got.length)
    expect(got).toContain('desert')
    expect(got).toContain('DesertBeagle') // ffz
    expect(got.length).toBeLessThanOrEqual(30)
  })

  test('the selection stays where it is: the list the finger is on only grows after its last row', async () => {
    type(':desert')
    dd.index = 0 // the pick
    const before = dd.matches
    tick(20)
    await settle()
    expect(dd.matches.slice(0, before.length)).toEqual(before)
    expect(dd.index).toBe(0)
    expect(drawn.at(-1).index).toBe(0)
    expect(dd.matches.length).toBeGreaterThan(before.length)
  })

  test('a word nothing here holds opens its list when the answer lands', async () => {
    type(':deserting')
    expect(dd.active).toBe(false)
    server = () => route(['Deserting', 'desertingPls'])
    tick(20)
    await settle()
    expect(dd.active).toBe(true)
    expect(names()).toEqual(['Deserting', 'desertingPls'])
    expect(dd.index).toBe(0)
  })

  test('a row whose name does not hold the word (a tag hit) is never listed', async () => {
    type(':deserting')
    server = () => route(['Deserting', 'Mirage'])
    tick(20)
    await settle()
    expect(names()).toEqual(['Deserting'])
  })

  test('a flagged row the viewer has not opted in to is never listed; a blocked name neither', async () => {
    room.blocked = (n) => n === 'desertBlocked'
    type(':desert')
    server = () => {
      const a = route(['desertFlag', 'desertBlocked', 'desertOk'])
      a.data.results['7tv'][0].cw_cats = ['gore']
      return a
    }
    tick(20)
    await settle()
    const got = names()
    expect(got).toContain('desertOk')
    expect(got).not.toContain('desertFlag')
    expect(got).not.toContain('desertBlocked')
  })

  test('a name the room already has keeps its own picture: the catalog copy is not listed beside it', async () => {
    type(':desert')
    server = () => route(['DesertEagle', 'desertNew'])
    tick(20)
    await settle()
    expect(names().filter((n) => n === 'DesertEagle')).toHaveLength(1)
    expect(names()).toContain('desertNew')
  })

  test('a late answer for a word the caret has left is dropped', async () => {
    type(':desert')
    tick(20) // asks
    type(':xyz') // before the answer
    await settle()
    expect(names().some((n) => n.toLowerCase().includes('desert') && n !== 'DesertEagle')).toBe(false)
    expect(dd.query === 'xyz' || !dd.active).toBe(true)
  })

  test('a list closed with Esc while the second answer is still out is not opened again', async () => {
    let release
    const gate = new Promise((r) => {
      release = r
    })
    server = (path) => (path.includes('p=hs') ? gate.then(() => route(['desertingHs'])) : route(['desertingCat']))
    type(':deserting')
    tick(20)
    await settle()
    expect(names()).toEqual(['desertingCat'])
    dd.active = false // esc
    release()
    await settle()
    expect(dd.active).toBe(false)
  })

  test('a failed search leaves the local list standing, and the next typing asks again', async () => {
    server = () => ({ ok: false, status: 503 })
    type(':desert')
    tick(20)
    await settle()
    expect(names()).toEqual(['DesertEagle'])
    server = () => route(['desertBack'])
    type(':desertb')
    tick(20)
    await settle()
    expect(names()).toContain('desertBack')
  })

  test('works signed out: the asks carry no login', async () => {
    room.sign(false)
    type(':desert')
    tick(20)
    await settle()
    expect(asks).toHaveLength(2)
    expect(names().length).toBeGreaterThan(1)
  })
})

describe('an answer is kept for the word', () => {
  test('typing back to a word answered a moment ago lists the catalog at once with no new ask', async () => {
    type(':desert')
    tick(20)
    await settle()
    const first = names().length
    expect(first).toBeGreaterThan(1)
    asks.length = 0
    type(':deser')
    tick(20)
    await settle()
    asks.length = 0
    type(':desert')
    expect(names()).toHaveLength(first) // the check itself drew it, before any rest
    tick(20)
    await settle()
    expect(asks).toHaveLength(0)
  })

  test('an answer is forgotten after a minute', async () => {
    type(':desert')
    tick(20)
    await settle()
    expect(rig.colonKeptRows('desert')).not.toBeNull()
    tick(60000)
    expect(rig.colonKeptRows('desert')).toBeNull()
  })

  test('at most twenty words are kept', async () => {
    for (let i = 0; i < 25; i++) {
      type(`:wor${String.fromCharCode(97 + i)}x`)
      server = () => route([`wor${String.fromCharCode(97 + i)}xA`])
      tick(20)
      await settle()
    }
    expect(rig.colonKept.size).toBeLessThanOrEqual(20)
  })
})

describe('the emoji row label', () => {
  test('the law\'s emoji rows read ":desert:" once, whatever colons their name carries, and an emote reads as its name', () => {
    room.emoji.push({ name: 'desert', emoji: '🏜️' }, { name: 'desert_island', emoji: '🏝️' })
    const label = new Function(`${carve(COLON, 'function colonRowLabel', '/** the catalog')}\nreturn colonRowLabel`)()
    const rows = room.findEmoteMatches(':desert')
    const emoji = rows.filter((m) => m.type === 'emoji')
    expect(emoji.map((m) => m.name)).toContain(':desert:') // the law's own name keeps its colons
    expect(emoji.map(label)).toEqual([':desert:', ':desert_island:'])
    expect(label({ type: 'emoji', name: 'cat' })).toBe(':cat:')
    expect(label({ type: 'emote', name: 'DesertEagle' })).toBe('DesertEagle')
  })

  test('the dropdown draws the label function, not its own colons', () => {
    expect(INPUT).toContain('nameSpan.textContent = colonRowLabel(entry)')
    expect(INPUT).not.toContain("entry.type === 'emoji' ? `:${entry.name}:`")
  })
})
