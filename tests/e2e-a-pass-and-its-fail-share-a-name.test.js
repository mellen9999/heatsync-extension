// a live-site check that fails once and holds on the rerun is forgiven only if its pass and its fail carry
// the same name (scripts/e2e/confirm.ts). an `if (…) bad('x fired') else ok('x stayed quiet')` pair names
// the two sides differently, so the rerun's pass never matched and a one-off flake went red (12-21, s26
// "overlay watchdogs fired"). every such pair names its pass after its fail: `ok(text, name)` or badAs.
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { norm } from '../scripts/e2e/confirm.ts'

const DIR = join(import.meta.dir, '..', 'scripts', 'e2e')

/** the string literal starting at i: its text with every ${…} as '#', and the character after it */
function literal(s, i) {
  while (/\s/.test(s[i])) i++
  const q = s[i]
  if (!`'"\``.includes(q)) return null
  let out = ''
  let j = i + 1
  for (; j < s.length; j++) {
    const c = s[j]
    if (c === '\\') {
      out += c + s[++j]
      continue
    }
    if (q === '`' && c === '$' && s[j + 1] === '{') {
      out += '#'
      j++
      let d = 1
      while (d && ++j < s.length) {
        if (s[j] === '{') d++
        else if (s[j] === '}') d--
      }
      continue
    }
    if (c === q) break
    out += c
  }
  let k = j + 1
  while (/\s/.test(s[k])) k++
  return { text: out, next: s[k] }
}

function unnamedPairs(src) {
  const lines = src.split('\n')
  const out = []
  for (let i = 0; i < lines.length - 1; i++) {
    const b = lines[i].match(/\bbad\(/)
    const o = lines[i + 1].match(/^\s*else ok\(/)
    if (!b || !o || /\bbadAs\(/.test(lines[i])) continue
    const fail = literal(lines[i], b.index + 4)
    const pass = literal(lines[i + 1], o[0].length)
    if (!fail || !pass || pass.next === ',') continue
    if (norm(fail.text) !== norm(pass.text)) out.push(`${i + 2}: bad "${fail.text}" / ok "${pass.text}"`)
  }
  return out
}

describe('a live-site pass and its fail share one name', () => {
  test('the scanner sees a differently named pair, and a named one', () => {
    expect(unnamedPairs("    if (x) bad('a fired')\n    else ok('a stayed quiet')")).toHaveLength(1)
    expect(unnamedPairs("    if (x) bad('a fired')\n    else ok('a stayed quiet', 'a fired')")).toEqual([])
    expect(unnamedPairs('    if (x) bad(`${n}: 3 rows`)\n    else ok(`${n}: 9 rows`)')).toEqual([])
    expect(unnamedPairs("    if (x) badAs('a', 'fired')\n    else ok('a stayed quiet')")).toEqual([])
  })

  for (const f of readdirSync(DIR).filter((f) => f.endsWith('.ts'))) {
    test(f, () => {
      expect(unnamedPairs(readFileSync(join(DIR, f), 'utf8'))).toEqual([])
    })
  }
})
