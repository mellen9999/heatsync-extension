/**
 * Every test file runs in one process, so a file that assigns globalThis.document or globalThis.window
 * and never puts it back changes what the next file sees, and the red lands on the innocent one
 * (own-send-origin, big-emote-lines). A file that borrows either must restore it: an afterAll /
 * afterEach, or a saved `prev` it puts back itself.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'

const BORROW = /(?:globalThis|global)\.(?:document|window) *=[^=]/
const RESTORES = /afterAll|afterEach|\bprev\w*\b/

test('a test file that borrows document or window gives it back', () => {
  const dir = new URL('.', import.meta.url).pathname
  const leakers = readdirSync(dir)
    .filter((f) => /\.test\.(js|ts)$/.test(f) && f !== 'globals-borrowed-are-returned.test.js')
    .filter((f) => {
      const src = readFileSync(dir + f, 'utf8')
      return BORROW.test(src) && !RESTORES.test(src)
    })
  expect(leakers).toEqual([])
})
