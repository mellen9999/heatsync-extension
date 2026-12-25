/**
 * A script that takes its `cleanup` from the shared lifecycle (shared-utils.js createLifecycle) can only call what that
 * object holds. heatsync-button.js once called cleanup.setIntervalIfVisible, which only content.js's own cleanup had:
 * the button threw at load on every page and never mounted. Every `cleanup.<method>(` such a script calls is checked here.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const shared = read('src/content/shared-utils.js')
const body = shared.slice(shared.indexOf('function createLifecycle'), shared.indexOf('return { signal, cleanup'))
const held = new Set([...body.matchAll(/^ {6}([A-Za-z]+)(?:\(|: )/gm)].map((m) => m[1]))

const users = readdirSync(new URL('../src/content/', import.meta.url))
  .filter((f) => f.endsWith('.js'))
  .map((f) => `src/content/${f}`)
  .filter((p) => /cleanup[^\n]*=\s*window\.HS\.createLifecycle\(/.test(read(p)))

test('the shared lifecycle is found and some script uses it', () => {
  expect(held.has('setInterval')).toBe(true)
  expect(users).toContain('src/content/heatsync-button.js')
})

test.each(users)('%s calls only what the shared cleanup holds', (p) => {
  const called = new Set([...read(p).matchAll(/\bcleanup\.([A-Za-z]+)\(/g)].map((m) => m[1]))
  expect([...called].filter((m) => !held.has(m))).toEqual([])
})
