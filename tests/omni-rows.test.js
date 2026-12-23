// ctrl+k search: the site's search answer read as rows, the keys over the list, and where ctrl+k may start.
// The vectors (shared/omni-rows.vectors.json) are held byte for byte by the desktop app too.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { mainSource } from './main-src.js'

const rd = (f) => readFileSync(new URL(`../src/multichat/${f}`, import.meta.url), 'utf8')
const V = JSON.parse(readFileSync(new URL('../shared/omni-rows.vectors.json', import.meta.url), 'utf8'))
const O = new Function(
  `${rd('omni-rows.js')}\nreturn { omniParse, omniKey, omniFlat, omniLine, omniOpensOn, OMNI_ROWS_PER_GROUP }`,
)()
const NOW = Date.parse(V.now)

describe('the answer as rows', () => {
  for (const c of V.parse) {
    test(c.name, () => expect(O.omniParse(c.data, NOW)).toEqual(c.out))
  }
  test('a group keeps at most 12 rows', () => {
    const results = Array.from({ length: 30 }, (_, i) => ({ platform: 'twitch', channel: `c${i}` }))
    const [g] = O.omniParse({ groups: [{ type: 'channels', results }] }, NOW)
    expect(g.rows.length).toBe(12)
    expect(g.rows[0].name).toBe('#c0')
  })
  test('hostile shapes never throw', () => {
    for (const d of [null, 7, 'x', [], { groups: 'x' }, { groups: [null, 3, { type: 'posts', results: 'x' }] }])
      expect(() => O.omniParse(d, NOW)).not.toThrow()
    expect(
      O.omniParse({ groups: [{ type: 'emotes', results: [null, 4, 'x', { hash: 'ok', name: 'N' }] }] }, NOW)[0].rows
        .length,
    ).toBe(1)
  })
  test("the rows you can step over are every group's, in order", () => {
    const g = O.omniParse(V.parse[0].data, NOW).concat(O.omniParse(V.parse[2].data, NOW))
    expect(O.omniFlat(g).map((r) => r.name)).toEqual(['#Amy', '#a b', '#Zed', 'Amy', 'bob'])
  })
})

describe('the keys over the list', () => {
  for (const c of V.keys) {
    test(c.name, () => expect(O.omniKey(c.st, c.key, c.now, c.repeat)).toEqual(c.out))
  }
})

describe('where ctrl+k starts', () => {
  const ev = (o = {}) => ({
    key: 'k',
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    ...o,
  })
  test("ctrl+k and only ctrl+k, the site's rule", () => {
    expect(O.omniOpensOn(ev(), true)).toBe(true)
    expect(O.omniOpensOn(ev({ ctrlKey: false }), true)).toBe(false)
    expect(O.omniOpensOn(ev({ ctrlKey: false, metaKey: true }), true)).toBe(true)
    expect(O.omniOpensOn(ev({ ctrlKey: false, metaKey: true, shiftKey: true }), true)).toBe(false)
    expect(O.omniOpensOn(ev({ shiftKey: true }), true)).toBe(false)
    expect(O.omniOpensOn(ev({ altKey: true }), true)).toBe(false)
    expect(O.omniOpensOn(ev({ key: 'j' }), true)).toBe(false)
    expect(O.omniOpensOn(ev({ isComposing: true }), true)).toBe(false)
  })
  test("a host page's own box is not ours to take", () => {
    expect(O.omniOpensOn(ev(), false)).toBe(false)
  })
  const src = rd('omni-search.js')
  const targetOk = new Function(
    `${src.slice(src.indexOf('function omniTargetOk'), src.indexOf('const omniGroupLabel'))}\nreturn omniTargetOk`,
  )
  test('the page, the overlay and the panel take it; a host input does not', () => {
    const body = { tagName: 'BODY' }
    const g = globalThis
    g.document = { body, documentElement: { tagName: 'HTML' } }
    try {
      const ok = targetOk()
      const el = (tagName, inside, extra = {}) => ({
        tagName,
        isContentEditable: false,
        closest: () => (inside ? {} : null),
        ...extra,
      })
      expect(ok(null)).toBe(true)
      expect(ok(body)).toBe(true)
      expect(ok(el('DIV', false))).toBe(true)
      expect(ok(el('INPUT', false))).toBe(false)
      expect(ok(el('TEXTAREA', false))).toBe(false)
      expect(ok(el('DIV', false, { isContentEditable: true }))).toBe(false)
      expect(ok(el('INPUT', true))).toBe(true)
      expect(ok(el('DIV', true, { isContentEditable: true }))).toBe(true)
    } finally {
      g.document = undefined
    }
  })
})

describe('wired', () => {
  test("the overlay starts it, the bundle carries both files, the route is the site's", () => {
    expect(mainSource()).toContain('initOmniSearch(mcSignal)')
    const build = readFileSync(new URL('../build.js', import.meta.url), 'utf8')
    expect(build).toContain("'omni-rows.js'")
    expect(build).toContain("'omni-search.js'")
    expect(rd('omni-search.js')).toContain('/api/search?q=${encodeURIComponent(q)}&mode=all&limit=50')
    expect(rd('omni-search.js')).toContain('auth: false')
  })
})
