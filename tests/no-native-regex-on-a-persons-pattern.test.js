/**
 * No pattern a person typed runs on the browser's own regex engine. A backtracking engine cannot be stopped once
 * it runs, so every such pattern goes through the one counted engine (shared/user-regex.ts, bundled as
 * hsUserRegex). The files below read a person's patterns (chat filter rules, the search box, the alert editor,
 * the content script's native rows): none of them may build a RegExp from a person's text, apart from the one
 * listed, which escapes a keyword first.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const SRC = resolve(import.meta.dir, '..', 'src')
const read = (f) => readFileSync(join(SRC, f), 'utf8')
const code = (f) =>
  read(f)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')

const CLEAN = [
  'multichat/live-search.js',
  'multichat/mention-rules.js',
  'multichat/filter-rules-ui.js',
  'content/native-filter-rules.js',
  'multichat/filter-rules-legacy.js',
]
const ONE_ESCAPED = { 'multichat/filter-rules.js': 1 }

describe('a person’s pattern never runs on the browser’s own engine', () => {
  for (const f of CLEAN) {
    test(`${f} builds no RegExp`, () => {
      expect(code(f).match(/new RegExp\(|RegExp\(/g) ?? []).toHaveLength(0)
    })
  }
  for (const [f, n] of Object.entries(ONE_ESCAPED)) {
    test(`${f} builds ${n} RegExp, from an escaped keyword`, () => {
      const src = code(f)
      expect(src.match(/new RegExp\(/g) ?? []).toHaveLength(n)
      expect(src).toMatch(/new RegExp\(`\$\{pre\}\$\{esc\}\$\{post\}`/)
    })
  }
  test('the rules engine and the search box have no timer and no shape check left', () => {
    for (const f of ['multichat/filter-rules.js', 'multichat/live-search.js']) {
      expect(code(f), f).not.toMatch(/performance\.now|_frTripsCatastrophic|_frIsDangerous|_lsIsDangerous|Backtracking/)
    }
  })
  test('the rules engine, the search box and the alert editor ask the bundled engine', () => {
    expect(read('multichat/live-search.js')).toContain('hsUserRegex.compileUserRegex')
    expect(read('multichat/mention-rules.js')).toContain('hsUserRegex.userRegexProblem')
    expect(read('multichat/filter-rules.js')).toContain('compileUserRegex')
    expect(read('multichat/filter-rules-ui.js')).toContain('setRegexEngine(hsUserRegex)')
    expect(read('content/content.js')).toContain('setRegexEngine(hsUserRegex)')
  })
})
