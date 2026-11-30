/**
 * hs-origins.js keeps what it was told per message id for the whole test process, so two test files that
 * make the same message id (`kick-1`) hand one file's send id to the other, and the red lands on whichever
 * file runs second (a directory order that differs per checkout). A test file that imports the real
 * hs-origins.js must make ids with a literal prefix of its own, and no id literal may be shared between files.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'

const dir = new URL('.', import.meta.url).pathname
const ID = /\bid(?: =|:) *(`|'|")([^`'"]*?)(\$\{|\1)/g

test('message ids made by tests that use the real hs-origins.js are theirs alone', () => {
  const owner = new Map() // prefix or literal -> file
  const bad = []
  for (const f of readdirSync(dir).filter(
    (n) => /\.test\.(js|ts)$/.test(n) && n !== 'hs-origins-test-ids-are-private.test.js',
  )) {
    const src = readFileSync(dir + f, 'utf8')
    if (!/src\/multichat\/hs-origins\.js/.test(src)) continue
    for (const [, , text, end] of src.matchAll(ID)) {
      const key = end === '${' ? `template ${text}` : `literal ${text}`
      if (end === '${' && !/[A-Za-z]/.test(text))
        bad.push(`${f}: an id template that starts with \${ has no prefix of its own`)
      const had = owner.get(key)
      if (had && had !== f) bad.push(`${f} and ${had} both make ${key}`)
      else owner.set(key, f)
    }
  }
  expect([...new Set(bad)]).toEqual([])
})
