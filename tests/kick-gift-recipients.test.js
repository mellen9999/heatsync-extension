/**
 * a gifted-sub line names who got the subs (`giftees`), when the frame carries them; the frame without
 * draws exactly what it did. (A ban's reason is a private note and never rides the frame: no line shows one.)
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const IRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'irc.js'), 'utf8')
const a = IRC.indexOf("// A person's words (a gift recipient's")
const b = IRC.indexOf('// Short relay/tap event names')
if (a < 0 || b < a) throw new Error('kick line helpers moved')
const { kickSubLine } = new Function(`${IRC.slice(a, b)}; return { kickSubLine }`)()

describe('gifted subs name their recipients', () => {
  const gift = (giftees, extra) => ({ eventType: 'gift', message: 'Big gifted 3 subs!', giftees, ...extra })
  test('the line names who got them', () => {
    expect(kickSubLine(gift(['a', 'b', 'c']))).toBe('Big gifted 3 subs! → a, b, c')
  })
  test('a long list shows 8 and counts the rest', () => {
    const many = Array.from({ length: 11 }, (_, i) => `u${i}`)
    expect(kickSubLine(gift(many))).toBe('Big gifted 3 subs! → u0, u1, u2, u3, u4, u5, u6, u7 +3')
  })
  test("a gift of 100 with 50 names says +92, from the frame's own count; a count that makes no sense is not trusted", () => {
    const fifty = Array.from({ length: 50 }, (_, i) => `u${i}`)
    expect(kickSubLine(gift(fifty, { count: 100 }))).toMatch(/u7 \+92$/)
    for (const count of [undefined, 3, 'x', -1, 1.5, 1e9, NaN])
      expect(kickSubLine(gift(fifty, { count }))).toMatch(/u7 \+42$/)
  })
  test('no recipients in the frame: the line is as it was', () => {
    for (const g of [undefined, null, [], 'a,b', {}, [null, '', 5]])
      expect(kickSubLine(gift(g))).toBe('Big gifted 3 subs!')
  })
  test('only a gift names recipients; a plain sub with a giftees field does not', () => {
    expect(kickSubLine({ eventType: 'new', message: 'A subscribed!', giftees: ['x'] })).toBe('A subscribed!')
  })
  test('names are one clean line each: no controls, no direction marks, bounded', () => {
    const line = kickSubLine(gift(['a\u202eb\nc', 'x'.repeat(200)]))
    expect(line).not.toMatch(/[\u202e\n]/)
    expect(line).toContain('ab c')
    expect(line.length).toBeLessThan(160)
  })
})

describe('the wiring', () => {
  test('the sub row draws through the helper, and a ban line carries no reason (its reason is private)', () => {
    expect(IRC).toContain('systemMsg: kickSubLine(message)')
    expect(IRC).not.toContain('kickModLine')
  })
})
