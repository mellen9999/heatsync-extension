/**
 * A test that stubs a global puts back exactly what was there: a name that was absent is deleted,
 * not set to undefined. Left as undefined it is still `k in globalThis`, and a later file's scope
 * that asks `in globalThis` falls through to it (12-31: merged-tab-fast-path left getChannelById
 * undefined, own-echo-identity then threw "getChannelById is not a function", ext ci red 3x).
 * The bare one-line restore loop is the shape that leaks.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const DIR = import.meta.dir
const LEAK = /^\s*for \(const (\w+) of .+\) globalThis\[\1\] = (\w+)\[\1\]\s*$/

test('no test restores a stubbed global with a bare loop that leaves absent names as undefined', () => {
  const hits = []
  for (const f of readdirSync(DIR)) {
    if (!/\.test\.[jt]s$/.test(f)) continue
    readFileSync(join(DIR, f), 'utf8')
      .split('\n')
      .forEach((line, i) => {
        const m = LEAK.exec(line)
        // the stub loop (`= w[n]`, `= v`) is fine; a restore from a saved copy is the leak
        if (m && /^(saved|prev|orig|old|was|keep)/.test(m[2])) hits.push(`${f}:${i + 1}`)
      })
  }
  expect(hits).toEqual([])
})
