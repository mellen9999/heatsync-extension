/**
 * The inline whisper row (a send echoed into the tab you sent from, or a whisper that came in) is cyan either way,
 * as on the site and in the desktop app: one whisper colour, direction told by the "you → name" pair. Cut out of
 * the real source: the row's colour is chosen in one line of main-messages.js.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../src/multichat/main-messages.js', import.meta.url), 'utf8')
const row = src.slice(src.indexOf("m.type === 'inline-dm'"), src.indexOf("m.type === 'inline-dm'") + 4000)

test('a sent whisper row and a received one share the cyan whisper accent', () => {
  expect(row).toContain("const dirColor = 'var(--hs-reply)'")
  expect(row).not.toMatch(/outgoing\s*\?\s*'var\(--hs-brand\)'/)
})

test('the pair still says which way it went', () => {
  expect(row).toContain('m.outgoing ? `${youTok}${arrow}${otherName}` : `${otherName}${arrow}${youTok}`')
})
