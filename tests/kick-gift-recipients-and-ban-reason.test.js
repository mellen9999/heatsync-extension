/**
 * two lines kick's frames carry more for than the extension drew: a gifted-sub line names who got the subs
 * (`giftees`), and a ban or timeout line gives the moderator's reason when the frame carries one. Both only
 * when the field is there; the frame without it draws exactly what it did.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const IRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'irc.js'), 'utf8')
const a = IRC.indexOf("// A person's words (a ban's reason")
const b = IRC.indexOf('// Short relay/tap event names')
if (a < 0 || b < a) throw new Error('kick line helpers moved')
const { kickSubLine, kickModLine, kickNoteText } = new Function(
  `${IRC.slice(a, b)}; return { kickSubLine, kickModLine, kickNoteText }`,
)()

describe('gifted subs name their recipients', () => {
  const gift = (giftees, extra) => ({ eventType: 'gift', message: 'Big gifted 3 subs!', giftees, ...extra })
  test('the line names who got them', () => {
    expect(kickSubLine(gift(['a', 'b', 'c']))).toBe('Big gifted 3 subs! → a, b, c')
  })
  test('a long list shows 8 and counts the rest', () => {
    const many = Array.from({ length: 11 }, (_, i) => `u${i}`)
    expect(kickSubLine(gift(many))).toBe('Big gifted 3 subs! → u0, u1, u2, u3, u4, u5, u6, u7 +3')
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

describe('a ban or timeout line gives the reason', () => {
  test('a reason shows in brackets on a ban and a timeout', () => {
    expect(kickModLine('x was banned', 'ban', 'spam links')).toBe('x was banned (spam links)')
    expect(kickModLine('x timed out', 'timeout', 'spam')).toBe('x timed out (spam)')
  })
  test('no reason, an empty one, or a non-string: the line as it was', () => {
    for (const r of [undefined, null, '', '   ', 5, {}, '\u202e\u200b'])
      expect(kickModLine('x was banned', 'ban', r)).toBe('x was banned')
  })
  test('an unban or a delete never carries one', () => {
    expect(kickModLine('x unbanned', 'unban', 'why')).toBe('x unbanned')
    expect(kickModLine('deleted', 'delete', 'why')).toBe('deleted')
  })
  test('the reason is bounded to the 100 kick lets a mod type', () => {
    expect(kickNoteText('r'.repeat(300), 100).length).toBe(100)
  })
})

describe('the wiring', () => {
  test('the sub row and the moderation line draw through the helpers', () => {
    expect(IRC).toContain('systemMsg: kickSubLine(message)')
    expect(IRC).toContain('message.reason,')
  })
})
