/**
 * Every name surface that draws a heatsync mark draws it the same way: a plus member wears the sub badge
 * before the name (subBadgeHtml) and no picked badge; anyone else keeps their pick after it. Chat row, feed
 * quote and reply header all go through hsNameMarksHtml for the after-name part (carved from main-messages.js,
 * which has top-level side effects).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const SRC = readFileSync(new URL('../src/multichat/main-messages.js', import.meta.url), 'utf8')
const from = SRC.indexOf('function hsNameMarksHtml(')
const marks = new Function(
  'renderHsBadgeToken',
  `${SRC.slice(from, SRC.indexOf('\n}', from) + 2)}\nreturn hsNameMarksHtml`,
)((id) => (id ? `<badge ${id}>` : ''))

describe('hsNameMarksHtml (the mark after the name)', () => {
  test('a plus member shows no picked badge: the sub badge is their one mark', () =>
    expect(marks('2026-01-01T00:00:00Z', 'founder')).toBe(''))
  test('anyone else keeps their picked badge', () => expect(marks(null, 'founder')).toBe('<badge founder>'))
  test('nothing for neither', () => expect(marks(null, null)).toBe(''))
})

describe('every name surface draws the sub badge before the name and the pick after it', () => {
  test('chat row, feed quote and reply header', () => {
    expect(SRC.match(/hsNameMarksHtml\(/g).length).toBe(4)
    expect(SRC).toContain('hsNameMarksHtml(feedSince')
    expect(SRC).toContain('hsNameMarksHtml(replySince')
    expect(SRC).toContain('hsNameMarksHtml(since')
    expect(SRC).toContain('${typeTag}${feedSubHtml}${userLink}${feedPlusHtml}')
    expect(SRC).toMatch(/&#8618;\$\{replySubHtml\}<a href=/)
  })
  test('the chat row draws its sub badge in the marks span (name-marks-data.js), once', () => {
    expect(SRC).toContain('${badges}${marksHtml}${avatarHtml}')
    expect(SRC).not.toContain('renderPlusTenureToken')
  })
})
