/**
 * Runs shared/tab-legs.vectors.json (the channels a chat tab holds) through the extension's own readers: the
 * shared rule as the multichat bundle carries it (`hsTabLegs`, shared/tab-legs.ts) and the /m/ link parser and
 * builder (src/multichat/layout-link.js). The same file is copied into every app that holds tabs; each runs it
 * against its own port. A field this runner does not know is a failure, never a skip. The ledger line must name
 * the file as it is, so a hand edit of the copy goes red.
 */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mcLayoutBuild, mcLayoutParse, mcLayoutYtUrl } from '../src/multichat/layout-link.js'

const DIR = join(import.meta.dir, '..', 'shared')
const raw = readFileSync(join(DIR, 'tab-legs.vectors.json'))
const V = JSON.parse(raw.toString())
const ledger = readFileSync(join(DIR, 'tab-legs.vectors.history'), 'utf8')
  .split('\n')
  .filter((l) => l && !l.startsWith('#'))
const { cleanMore, extraCodePlatform, extraLinkSegments, legsOf, linkValue, MAX_LEGS, MAX_YOUTUBE_LEGS } =
  globalThis.hsTabLegs
const unknown = (c, fields) => Object.keys(c).filter((k) => !fields.includes(k))

describe('tab legs: the shared vectors', () => {
  test('the copy is the file the ledger ends at', () => {
    expect(ledger.at(-1).split(/\s+/)[0]).toBe(createHash('sha256').update(raw).digest('hex'))
  })
  test('the sections this runner understands, enough cases to mean something, and the caps written down', () => {
    expect(Object.keys(V).sort()).toEqual(['about', 'clean', 'code', 'layouts', 'legs', 'link', 'old', 'value'])
    expect(V.legs.length).toBeGreaterThanOrEqual(15)
    expect(V.layouts.length).toBeGreaterThanOrEqual(8)
    expect(MAX_LEGS).toBe(6)
    expect(MAX_YOUTUBE_LEGS).toBe(2)
  })
  for (const c of V.legs) {
    test(`legs: ${c.name}`, () => {
      expect(unknown(c, ['name', 'entry', 'want'])).toEqual([])
      expect(legsOf(c.entry).map((l) => l.key)).toEqual(c.want)
    })
  }
  for (const c of V.clean) {
    test(`clean: ${c.name}`, () => {
      expect(unknown(c, ['name', 'entry', 'want'])).toEqual([])
      expect(cleanMore(c.entry)).toEqual(c.want)
      // what a writer sends is a fixed point: cleaning it again changes nothing
      expect(cleanMore({ ...c.entry, more: cleanMore(c.entry) })).toEqual(c.want)
    })
  }
  for (const c of V.link) {
    test(`link: ${c.name}`, () => {
      expect(unknown(c, ['name', 'entry', 'segs'])).toEqual([])
      expect(extraLinkSegments(c.entry)).toEqual(c.segs)
    })
  }
  for (const c of V.code)
    test(`code: ${JSON.stringify(c.code)} names ${c.want}`, () => expect(extraCodePlatform(c.code)).toBe(c.want))
  for (const c of V.value)
    test(`value: ${c.platform} ${JSON.stringify(c.raw)}`, () => expect(linkValue(c.platform, c.raw)).toBe(c.want))
  test('legsOf never throws on junk', () => {
    for (const j of [null, undefined, 0, 'x', [], { more: 7 }, { twitch: 7, more: [null] }])
      expect(() => legsOf(j)).not.toThrow()
  })
})

// the synced shape of what the link parser answers (the panel keeps empty strings; the shared file leaves them out)
const synced = (t) => ({
  ...(t.twitch ? { twitch: t.twitch } : {}),
  ...(t.kick ? { kick: t.kick } : {}),
  ...(t.youtube ? { youtube: t.youtube } : {}),
  ...(t.more ? { more: t.more } : {}),
})
// a parsed tab as a saved channel entry (the youtube leg is stored as the url the link's token makes)
const entryOf = (t) => ({ ...t, youtube: t.youtube ? mcLayoutYtUrl(t.youtube) : '' })

// what a parser did with a link before extra legs existed: the first three segments, the codes t k y. Kept as it was.
const oldParse = (layout) =>
  layout.split('+').map((tabStr) => {
    const tab = {}
    for (const seg of tabStr.split(',').slice(0, 3)) {
      const i = seg.indexOf(':')
      if (i < 1) continue
      const code = seg.slice(0, i).trim().toLowerCase()
      const v = seg
        .slice(i + 1)
        .trim()
        .replace(/^@/, '')
        .toLowerCase()
      if (code === 't' && /^[a-z0-9_-]{1,30}$/.test(v)) tab.twitch = v
      else if (code === 'k' && /^[a-z0-9_-]{1,30}$/.test(v)) tab.kick = v
      else if (code === 'y' && /^[a-z0-9_.-]{1,40}$/.test(v)) tab.youtube = v
    }
    return tab
  })

describe('tab legs: the /m/ link, read and written', () => {
  for (const c of V.layouts) {
    test(`parse: ${c.name}`, () => {
      expect(unknown(c, ['name', 'layout', 'want'])).toEqual([])
      expect(mcLayoutParse(c.layout).map(synced)).toEqual(c.want)
    })
    test(`a tab written back reads back the same: ${c.name}`, () => {
      const built = mcLayoutBuild(mcLayoutParse(c.layout).map(entryOf))
      expect(mcLayoutParse(built).map(synced)).toEqual(c.want)
    })
  }
  for (const c of V.old) {
    test(`old parsers: ${c.name}`, () => {
      expect(unknown(c, ['name', 'layout', 'old'])).toEqual([])
      expect(oldParse(c.layout)).toEqual(c.old)
      // and the new parser still finds those primaries first in the same link
      expect(mcLayoutParse(c.layout).map(({ more: _more, ...primaries }) => synced(primaries))).toEqual(c.old)
    })
  }
})
