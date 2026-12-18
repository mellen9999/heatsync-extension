import { expect, test } from 'bun:test'
import { buildLiveSearchMatcher } from '../src/multichat/live-search.js'

function msg(user, text) {
  return { user, text }
}

// ── empty / wildcard ──────────────────────────────────────────────────────────

test('empty query: matches everything', () => {
  const m = buildLiveSearchMatcher('')
  expect(m.test(msg('alice', 'hello world'))).toBe(true)
  expect(m.test(msg('', ''))).toBe(true)
})

// ── plain text substring ──────────────────────────────────────────────────────

test('plain text: matches message body', () => {
  const m = buildLiveSearchMatcher('hello')
  expect(m.test(msg('user', 'hello world'))).toBe(true)
  expect(m.test(msg('user', 'bye'))).toBe(false)
})

test('plain text: matches username', () => {
  const m = buildLiveSearchMatcher('alice')
  expect(m.test(msg('alice', 'bye'))).toBe(true)
  expect(m.test(msg('bob', 'no alice here'))).toBe(true) // body contains it
})

test('plain text: case-insensitive', () => {
  const m = buildLiveSearchMatcher('HELLO')
  expect(m.test(msg('user', 'hello world'))).toBe(true)
})

// ── @user prefix ──────────────────────────────────────────────────────────────

test('@name: matches user by prefix', () => {
  const m = buildLiveSearchMatcher('@alice')
  expect(m.test(msg('alice', 'hi'))).toBe(true)
  expect(m.test(msg('alice2', 'hi'))).toBe(true)
})

test('@name: rejects different user', () => {
  const m = buildLiveSearchMatcher('@alice')
  expect(m.test(msg('bob', 'hi'))).toBe(false)
})

test('@name: does not match body containing the name', () => {
  const m = buildLiveSearchMatcher('@alice')
  expect(m.test(msg('bob', 'alice says hi'))).toBe(false)
})

test('@name: case-insensitive prefix match', () => {
  const m = buildLiveSearchMatcher('@Alice')
  expect(m.test(msg('alice', 'hi'))).toBe(true)
})

// ── /regex/ mode ──────────────────────────────────────────────────────────────

test('/regex/: anchored match on body', () => {
  const m = buildLiveSearchMatcher('/^!/')
  expect(m.test(msg('user', '!command'))).toBe(true)
  expect(m.test(msg('user', 'normal message'))).toBe(false)
})

test('/regex/i: case-insensitive flag', () => {
  const m = buildLiveSearchMatcher('/HELLO/i')
  expect(m.test(msg('user', 'hello world'))).toBe(true)
  expect(m.test(msg('user', 'bye'))).toBe(false)
})

test('/regex/: matches username too', () => {
  const m = buildLiveSearchMatcher('/^ali/')
  expect(m.test(msg('alice', 'bye'))).toBe(true)
  expect(m.test(msg('bob', 'bye'))).toBe(false)
})

test('/regex/: no flag = case-sensitive', () => {
  const m = buildLiveSearchMatcher('/HELLO/')
  expect(m.test(msg('user', 'hello world'))).toBe(false)
  expect(m.test(msg('user', 'HELLO world'))).toBe(true)
})

// ── a repeated repeat is a real regex on the counted engine ───────────────────
// (shapes built from pieces, never written out whole)
const grp = (inner, rep) => `(${inner})${rep}`

test('a repeated repeat runs as a regex, on a long line, and answers', () => {
  const long = `${'a'.repeat(300)}b`
  for (const inner of ['a+', 'a|a']) {
    const m = buildLiveSearchMatcher(`/${grp(inner, '+')}$/`)
    expect(m.test(msg('user', long))).toBe(false)
    expect(m.test(msg('user', 'baaa'))).toBe(true)
  }
  // a regex, not literal text: the characters of the pattern are not needed to match
  expect(buildLiveSearchMatcher(`/${grp('a+', '+')}/`).test(msg('user', 'aaaaab'))).toBe(true)
})

test('a back-reference is searched as plain text', () => {
  const m = buildLiveSearchMatcher('/(a)\\1/')
  expect(m.test(msg('user', 'aa'))).toBe(false)
  expect(m.test(msg('user', 'see (a)\\1'))).toBe(true)
})

// ── Invalid regex ─────────────────────────────────────────────────────────────

test('invalid /[/ regex: falls back to literal without throwing', () => {
  const m = buildLiveSearchMatcher('/[/')
  expect(() => m.test(msg('user', 'test'))).not.toThrow()
  // Literal fallback matches the verbatim slice between slashes: "["
  expect(m.test(msg('user', 'a [ bracket'))).toBe(true)
  expect(m.test(msg('user', 'no bracket here'))).toBe(false)
})

test('invalid /(?P<x>)/ regex: falls back without throwing', () => {
  const m = buildLiveSearchMatcher('/(?P<x>)/')
  expect(() => m.test(msg('user', 'anything'))).not.toThrow()
})
