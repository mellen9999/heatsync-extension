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

// s14 names a fail by its change (`kick hs_emote_size=4: 1 new in hs_errors`) and passes once for the whole
// sweep: the fails carry the sweep's name, or a one-off line in hs_errors counted red with a clean rerun
test("s14's fails inside the sweep carry the sweep's name, and only a clean sweep passes it", () => {
  const s14 = readFileSync(join(DIR, 's14-firefox-settings.ts'), 'utf8')
  expect(s14).toContain('const sweep = `${name}: all ${all.length} changes')
  expect(s14).toContain("${why.join('; ')}`, undefined, sweep)")
  expect(s14).toContain('after their step was judged: ${hsEnd.first}`, undefined, sweep)')
  expect(s14).toContain('if (!broke.length && !hsEnd.n) ok(sweep)')
})

test("s13's fails inside the sweep carry the sweep's name too", () => {
  const s13 = readFileSync(join(DIR, 's13-settings-sweep.ts'), 'utf8')
  expect(s13).toContain('const sweep = `${host}: all ${all.length} changes')
  expect(s13).toContain("${why.join('; ')}`, undefined, sweep)")
  expect(s13).toContain('if (!broke.length) ok(sweep)')
})

// a watchdog check with no pass of its own can never be forgiven: the rerun had nothing to hold (12-21,
// s15 "kick: overlay watchdogs fired during the walk" counted with a clean rerun)
test('every "overlay watchdogs fired" fail has a pass under its name on the next line', () => {
  const alone = []
  for (const f of readdirSync(DIR).filter((f) => f.endsWith('.ts'))) {
    const lines = readFileSync(join(DIR, f), 'utf8').split('\n')
    lines.forEach((l, i) => {
      if (/\bbad\(.*overlay watchdogs fired/.test(l) && !/^\s*else ok\(/.test(lines[i + 1] || ''))
        alone.push(`${f}:${i + 1}`)
    })
  }
  expect(alone).toEqual([])
})

// s27 named its misses apart from anything it passed, so a one-off counted with a clean rerun (12-24, the
// kick ar menus): every fail there carries a name that the same run also passes. bare bad() is left for
// the two that end the leg before anything can hold
test('s27 judges its checks under one name, pass and fail', () => {
  const s27 = readFileSync(join(DIR, 's27-locale.ts'), 'utf8')
  expect(s27.match(/\bbad\(.*/g).map((l) => /welcome page|chat never flowed/.test(l))).not.toContain(false)
})
