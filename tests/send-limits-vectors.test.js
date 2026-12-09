/**
 * Runs shared/send-limits.vectors.json (how long a line is against each platform's cap: kick counts 500 graphemes and
 * 2048 bytes) through the extension's own port, src/multichat/send-targets.js. The same file is copied into every app
 * that sends; each runs it against its own port. A field this runner does not know is a failure, never a skip.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const file = JSON.parse(readFileSync(resolve(import.meta.dir, '..', 'shared', 'send-limits.vectors.json'), 'utf8'))
const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'send-targets.js'), 'utf8')
const { sendCost, composerLength, composerCharLimit } = new Function(
  `${src}; return { sendCost, composerLength, composerCharLimit }`,
)()
const CAP = { twitch: 500, kick: 500, youtube: 200 }
const FIELDS = ['name', 'platform', 'parts', 'cost', 'tooLong']

describe('send limits: the shared vectors', () => {
  test('the file has the sections this runner understands, and enough cases to mean something', () => {
    expect(Object.keys(file).sort()).toEqual(['about', 'cases'])
    expect(file.cases.length).toBeGreaterThanOrEqual(15)
  })
  for (const c of file.cases) {
    test(c.name, () => {
      expect(
        Object.keys(c).filter((k) => !FIELDS.includes(k)),
        'field(s) this runner does not understand',
      ).toEqual([])
      const text = c.parts.map((p) => p.s.repeat(p.n)).join('')
      expect(sendCost(c.platform, text)).toBe(c.cost)
      expect(sendCost(c.platform, text) > CAP[c.platform]).toBe(c.tooLong)
    })
  }
  test('the composer counts a kick line the way kick does', () => {
    const legs = { kick: true }
    expect(composerLength(legs, '😀'.repeat(300))).toBe(300)
    expect(composerLength(legs, '👨‍👩‍👧‍👦'.repeat(82))).toBeGreaterThan(composerCharLimit(legs))
    // the tightest leg decides what "over" means
    expect(composerLength({ twitch: true, youtube: true }, 'a'.repeat(150))).toBe(150)
    expect(composerLength(null, 'abc')).toBe(3)
  })
})
