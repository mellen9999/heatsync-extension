/**
 * Runs shared/mention-match.vectors.json against mentionWordHit (src/multichat/mentions.js): does this
 * line mention this name. The same file runs on the site (matchesWord) and in the desktop app. A field
 * this runner does not know is a failure, never a skip.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'mentions.js'), 'utf8')
const CODE = SRC.slice(SRC.indexOf('function mentionWordHit('), SRC.indexOf('// Aliases'))
const mentionWordHit = new Function(`${CODE}\nreturn mentionWordHit`)()
const file = JSON.parse(readFileSync(join(import.meta.dir, '..', 'shared', 'mention-match.vectors.json'), 'utf8'))

describe('mention-match.vectors.json', () => {
  test('is a version this runner knows, with cases that mean something', () => {
    expect(file.version).toBe(1)
    expect(file.cases.length).toBeGreaterThanOrEqual(40)
  })
  for (const c of file.cases) {
    test(c.note, () => {
      expect(Object.keys(c).sort()).toEqual(['expected', 'needle', 'note', 'text'])
      expect(mentionWordHit(c.text, c.needle)).toBe(c.expected)
    })
  }
})
