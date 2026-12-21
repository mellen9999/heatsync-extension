// s26 compares the saved channels across a start. A kick leg nobody typed (the twitch name, no
// kickExplicit) that heatsync says is no streamer is dropped by the product on a conclusive no only
// (seed-legs.js), so which start drops it follows the network: the drop is accepted when the same
// answer is in hand now, and nothing else may go (12-21 nightly: "the third start leaves the keys alone").
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { confirmGhosts, guessedKick, legsKept } from '../scripts/e2e/legs-kept.ts'

const mix = { id: 'mix-a', twitch: 'a', kick: 'b', youtube: '' }
const ghost = { id: 'a', twitch: 'a', kick: 'a', youtube: '' }
const noGhosts = new Set()

describe('legsKept', () => {
  test('a guessed kick leg the answer says is no streamer may go, and only that field', () => {
    expect(legsKept([mix, ghost], [mix, { ...ghost, kick: '' }], new Set(['a']))).toBe(true)
    expect(legsKept([mix, ghost], [mix, { ...ghost, kick: '', twitch: 'x' }], new Set(['a']))).toBe(false)
  })
  test('without the answer in hand the same drop is a loss', () => {
    expect(legsKept([mix, ghost], [mix, { ...ghost, kick: '' }], noGhosts)).toBe(false)
    expect(legsKept([mix, ghost], [mix, { ...ghost, kick: '' }], new Set(['zzz']))).toBe(false)
  })
  test('a leg someone typed, or a kick leg on another name, never goes', () => {
    const typed = { ...ghost, kickExplicit: true }
    expect(guessedKick(typed)).toBe('')
    expect(legsKept([typed], [{ ...typed, kick: '' }], new Set(['a']))).toBe(false)
    expect(legsKept([mix], [{ ...mix, kick: '' }], new Set(['b']))).toBe(false)
  })
  test('a leg the list had stays, an empty one may fill, an entry may not vanish', () => {
    expect(legsKept([{ ...mix, youtube: '' }], [{ ...mix, youtube: 'https://x' }], noGhosts)).toBe(true)
    expect(legsKept([mix], [{ ...mix, twitch: 'q' }], noGhosts)).toBe(false)
    expect(legsKept([mix, ghost], [mix], noGhosts)).toBe(false)
  })
  test('a dropped leg takes its send target with it, the other targets stay', () => {
    const st = { ...ghost, sendTargets: { kick: true, twitch: true } }
    expect(legsKept([st], [{ ...st, kick: '', sendTargets: { twitch: true } }], new Set(['a']))).toBe(true)
    expect(legsKept([st], [{ ...st, kick: '', sendTargets: {} }], new Set(['a']))).toBe(false)
  })
})

describe('confirmGhosts', () => {
  test('only a conclusive no counts: a failed or unsure answer does not', async () => {
    const said = { a: { streamer: false }, c: { streamer: true }, d: {} }
    const get = async (url) => {
      const n = new URL(url).searchParams.get('channel')
      if (n === 'e') throw new Error('down')
      return said[n] ?? null
    }
    const entries = [
      ghost,
      { id: 'c', twitch: 'c', kick: 'c' },
      { id: 'd', twitch: 'd', kick: 'd' },
      { id: 'e', twitch: 'e', kick: 'e' },
      mix,
    ]
    expect([...(await confirmGhosts(entries, get))]).toEqual(['a'])
  })
})

test('s26 reads the channels list through it, in both comparisons', () => {
  const s26 = readFileSync(new URL('../scripts/e2e/s26-upgrade.ts', import.meta.url), 'utf8')
  expect(s26).toContain('legsKept(x, y, ghosts)')
  expect(s26).toContain('lost(A, B, await confirmGhosts')
  expect(s26).toContain('lost(B, C, await confirmGhosts')
})
