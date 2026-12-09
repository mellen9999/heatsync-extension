/**
 * Runs shared/kick-leg.vectors.json (which guessed kick legs survive) through the extension's own port,
 * mcKickLegVerdict in src/multichat/seed-legs.js. The same file is copied into every app that guesses a leg;
 * each runs it against its own port. A field this runner does not know is a failure, never a skip. The ledger
 * line must name the file as it is, so a hand edit of the copy goes red.
 */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mcKickLegVerdict } from '../src/multichat/seed-legs.js'

const DIR = join(import.meta.dir, '..', 'shared')
const raw = readFileSync(join(DIR, 'kick-leg.vectors.json'))
const file = JSON.parse(raw.toString())
const ledger = readFileSync(join(DIR, 'kick-leg.vectors.history'), 'utf8')
  .split('\n')
  .filter((l) => l && !l.startsWith('#'))

describe('kick leg: the shared vectors', () => {
  test('the copy is the file the ledger ends at', () => {
    expect(ledger.at(-1).split(/\s+/)[0]).toBe(createHash('sha256').update(raw).digest('hex'))
  })
  test('enough cases to mean something', () => expect(file.cases.length).toBeGreaterThanOrEqual(10))
  for (const c of file.cases) {
    test(c.name, () => {
      expect(Object.keys(c).filter((k) => !['name', 'entry', 'streamer', 'adopt', 'want'].includes(k))).toEqual([])
      expect(mcKickLegVerdict(c.entry, c.streamer, c.adopt === true)).toBe(c.want)
    })
  }
})
