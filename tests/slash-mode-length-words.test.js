import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseModeLength } from '../src/multichat/slash-registry.js'

// "/slow 2m" and "/followers 1d": a mode's length in words, read by one function shared with the site (registry
// parseModeLength). Slow counts seconds (bare = seconds; s, m, h), followers minutes (bare = minutes; s, m, h, d, w).
const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
const from = SRC.indexOf('function _parseModeDuration')
const parse = new Function(
  'parseModeLength',
  `${SRC.slice(from, SRC.indexOf('\n}\n', from) + 3)}\nreturn _parseModeDuration`,
)(parseModeLength)

test('slow reads seconds, minutes and hours; a day or a week is not a slow mode', () => {
  expect(parse('30', 'sec')).toBe(30)
  expect(parse('30s', 'sec')).toBe(30)
  expect(parse('2m', 'sec')).toBe(120)
  expect(parse('1h', 'sec')).toBe(3600)
  expect(parse('2d', 'sec')).toBeNull()
  expect(parse('1w', 'sec')).toBeNull()
})

test('followers reads minutes, hours, days and weeks; seconds round up to a minute', () => {
  expect(parse('10', 'min')).toBe(10)
  expect(parse('10m', 'min')).toBe(10)
  expect(parse('2h', 'min')).toBe(120)
  expect(parse('1d', 'min')).toBe(1440)
  expect(parse('1w', 'min')).toBe(10080)
  expect(parse('90s', 'min')).toBe(2)
  expect(parse('2 H', 'min')).toBe(120)
  expect(parse('0', 'min')).toBe(0)
})

test("what is no length is null, and a long one stops at the mode's ceiling", () => {
  for (const bad of ['', 'soon', '-5', '1.5h', '2x', '1d2h']) expect(parse(bad, 'min'), bad).toBeNull()
  expect(parse('9999d', 'min')).toBe(129600)
  expect(parse('999h', 'sec')).toBe(86400)
})
