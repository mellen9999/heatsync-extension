// s26 compares the saved channels across a start. A kick leg nobody typed (the twitch name, no
// kickExplicit) is dropped by the product once heatsync says that kick channel is no streamer, and kept
// on any other answer (seed-legs.js), so which start drops it follows the network. It is a guess the
// extension made, not a saved thing: its drop is no loss, and nothing else may go (12-21 nightly: "the
// third start leaves the keys alone" flaked, and "the saved keys survive the upgrade" went red on a
// runner whose own answer from heatsync was not the one the extension got).
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { guessedKick, legsKept } from '../scripts/e2e/legs-kept.ts'

const mix = { id: 'mix-a', twitch: 'a', kick: 'b', youtube: '' }
const ghost = { id: 'a', twitch: 'a', kick: 'a', youtube: '' }

describe('legsKept', () => {
  test('a guessed kick leg may go, and only that field', () => {
    expect(legsKept([mix, ghost], [mix, { ...ghost, kick: '' }])).toBe(true)
    expect(legsKept([mix, ghost], [mix, { ...ghost, kick: '', twitch: 'x' }])).toBe(false)
    expect(legsKept([mix, ghost], [mix, { ...ghost, kick: '', id: 'z' }])).toBe(false)
  })
  test('a leg someone typed, or a kick leg on another name, never goes', () => {
    const typed = { ...ghost, kickExplicit: true }
    expect(guessedKick(typed)).toBe('')
    expect(legsKept([typed], [{ ...typed, kick: '' }])).toBe(false)
    expect(legsKept([mix], [{ ...mix, kick: '' }])).toBe(false)
  })
  test('a leg the list had stays, an empty one may fill, an entry may not vanish', () => {
    expect(legsKept([mix], [{ ...mix, youtube: 'https://x' }])).toBe(true)
    expect(legsKept([mix], [{ ...mix, twitch: 'q' }])).toBe(false)
    expect(legsKept([mix, ghost], [mix])).toBe(false)
  })
  test('a dropped leg takes its send target with it, the other targets stay', () => {
    const st = { ...ghost, sendTargets: { kick: true, twitch: true } }
    expect(legsKept([st], [{ ...st, kick: '', sendTargets: { twitch: true } }])).toBe(true)
    expect(legsKept([st], [{ ...st, kick: '', sendTargets: {} }])).toBe(false)
  })
})

test('s26 reads the channels list through it, in both comparisons', () => {
  const s26 = readFileSync(new URL('../scripts/e2e/s26-upgrade.ts', import.meta.url), 'utf8')
  expect(s26).toContain('legsKept(x, y)')
  expect(s26).toContain('lost(A, B)')
  expect(s26).toContain('lost(B, C)')
})
