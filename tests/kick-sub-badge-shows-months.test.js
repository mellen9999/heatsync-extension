/**
 * a kick sub's badge shows their months. the server's relay (and the archive
 * rows) send `{name, version:'1', count:<months>}`: the old string read
 * `version` first, so every sub got "subscriber/1" and the one-month art.
 * one function (kick-send-wire.js, which the worker and the page both carry)
 * makes the string for all five places that build it.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BG_PART_FILES } from './bg-src.js'

const SRC = join(import.meta.dir, '..', 'src')
const WIRE = readFileSync(join(SRC, 'lib', 'kick-send-wire.js'), 'utf8')
const { kickBadgeString } = new Function(`${WIRE.replace(/^export\s+/gm, '')}
  return { kickBadgeString }`)()

describe('kickBadgeString', () => {
  test("the relay's shape: a sub's months, not the version", () => {
    const relay = [
      { name: 'moderator', version: '1' },
      { name: 'subscriber', version: '1', count: 14 },
    ]
    expect(kickBadgeString(relay)).toBe('moderator/1,subscriber/14')
  })
  test("the tap's shape: type + count, no version", () => {
    expect(
      kickBadgeString([
        { type: 'subscriber', text: 'Subscriber', count: 3 },
        { type: 'vip', text: 'VIP' },
      ]),
    ).toBe('subscriber/3,vip/1')
  })
  test('only a sub takes months; a gifter or a role keeps its version', () => {
    expect(kickBadgeString([{ name: 'sub_gifter', version: '1', count: 25 }])).toBe('sub_gifter/1')
  })
  test('a count that is not a whole positive number falls back to the version', () => {
    for (const count of [0, -2, 1.5, NaN, '7', null, undefined, Infinity]) {
      expect(kickBadgeString([{ name: 'subscriber', version: '1', count }])).toBe('subscriber/1')
    }
  })
  test('a sub with only a version keeps it', () => {
    expect(kickBadgeString([{ name: 'subscriber', version: '6' }])).toBe('subscriber/6')
  })
  test('nothing in, nothing out; junk entries do not throw', () => {
    expect(kickBadgeString([])).toBe('')
    expect(kickBadgeString(undefined)).toBe('')
    expect(kickBadgeString([null, {}, 'x'])).toBe('badge/1,badge/1,badge/1')
  })
})

describe('every place that builds the string uses it', () => {
  const files = [
    ['multichat/irc.js'],
    ...BG_PART_FILES.filter((f) => /05-ws|10-kick-yt/.test(f)).map((f) => [`background/${f}`]),
  ]
  for (const [rel] of files) {
    test(`${rel} has no hand-rolled version-or-count string`, () => {
      const src = readFileSync(join(SRC, rel), 'utf8')
      expect(src).not.toMatch(/\.version\s*\|\|\s*[\w?.]+\.count/)
    })
  }
  test('irc.js imports it; the worker parts read it from the carried wire file', () => {
    expect(readFileSync(join(SRC, 'multichat/irc.js'), 'utf8')).toMatch(
      /import \{[^}]*kickBadgeString[^}]*\} from '\.\.\/lib\/kick-send-wire\.js'/,
    )
  })
})
