/**
 * No bundle part reads, while the bundle loads, a const a later part declares. build.js concatenates files into
 * one scope in list order; own-name.js (in MULTICHAT_MODULES) had the top-level line
 * `MC_SUB_PANES.name = ownNamePane` while the table is a const of main-overlay.js (in MAIN_PARTS, later):
 * "Cannot access 'MC_SUB_PANES' before initialization", the bundle stopped there, no panel on twitch, kick or
 * youtube, and every test green (own-name's test handed the table in). Read from build.js's own lists, in its
 * order, no copy of them here.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadOrderBreaks } from '../scripts/lib/bundle-load-order.mjs'

const ROOT = join(import.meta.dir, '..')
const BUILD = readFileSync(join(ROOT, 'build.js'), 'utf8')

/** the quoted file names of one list in build.js: `const NAME = [ ... ]` */
const listOf = (name) => {
  const m = BUILD.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\]\\s*$`, 'm'))
  if (!m) throw new Error(`build.js has no list ${name}`)
  return [...m[1].replace(/^\s*\/\/.*$/gm, '').matchAll(/'([^']+)'/g)].map((x) => x[1])
}
/** files joined the way the build joins them: a `// --- file ---` line, then the text */
const joined = (dir, files) =>
  files.map((f) => `\n// --- ${f} ---\n${readFileSync(join(ROOT, 'src', dir, f), 'utf8')}\n`).join('')

const multichat = () => {
  const parts = [...listOf('MULTICHAT_MODULES'), ...listOf('HOST_MODULES'), ...listOf('MAIN_PARTS'), 'main.js']
  return { parts, text: joined('lib', listOf('LIB_ORDER')) + joined('multichat', parts) }
}
const background = () => {
  const parts = listOf('BG_PARTS')
  return { parts, text: joined('lib', listOf('BG_LIB')) + joined('background', parts) }
}

test('the lists are read, and the table that broke is where the test thinks it is', () => {
  const mc = multichat()
  expect(mc.parts.length).toBeGreaterThan(50)
  expect(background().parts.length).toBeGreaterThan(5)
  // the order that made the bug: own-name.js loads before the file that declares the pane table
  expect(mc.parts.indexOf('own-name.js')).toBeGreaterThan(-1)
  expect(mc.parts.indexOf('own-name.js')).toBeLessThan(mc.parts.indexOf('main-overlay.js'))
  expect(mc.text).toMatch(/^const MC_SUB_PANES = \{/m)
})

test('the multichat bundle reads no later const at load', () => {
  expect(loadOrderBreaks(multichat().text, 'multichat-core.js')).toEqual([])
})

test("the service worker's bundle reads no later const at load", () => {
  expect(loadOrderBreaks(background().text, 'background.js')).toEqual([])
})

test('the line that broke the bundle is found in the real sources when it is put back', () => {
  const { text } = multichat()
  const at = text.indexOf('\n// --- own-name.js ---\n')
  const end = text.indexOf('\n// --- ', at + 10)
  const broken = `${text.slice(0, end)}\nMC_SUB_PANES.name = ownNamePane\n${text.slice(end)}`
  const found = loadOrderBreaks(broken, 'multichat-core.js')
  expect(found.length).toBe(1)
  expect(found[0]).toMatch(/^own-name\.js:\d+ reads MC_SUB_PANES at load, before main-overlay\.js:\d+ declares it$/)
})

const breaks = (text) => loadOrderBreaks(text, 'b.js')

test('the finder: what runs at load is judged, what runs later is not', () => {
  const later = '\n// --- late.js ---\nconst TABLE = {}\nclass Box {}\nlet count = 0\n'
  // a top-level read, a write to a property, a call, a typeof, a class used as a base
  expect(breaks(`// --- a.js ---\nTABLE.x = 1${later}`)).toEqual([
    'a.js:1 reads TABLE at load, before late.js:1 declares it',
  ])
  expect(breaks(`// --- a.js ---\nconst n = count + 1${later}`).length).toBe(1)
  expect(breaks(`// --- a.js ---\nif (typeof TABLE !== 'undefined') go()${later}`).length).toBe(1)
  expect(breaks(`// --- a.js ---\nclass Mine extends Box {}${later}`).length).toBe(1)
  expect(breaks(`// --- a.js ---\nclass Mine { static all = TABLE }${later}`).length).toBe(1)
  // a function called on the spot, and an array walk's callback, run at load
  expect(breaks(`// --- a.js ---\n;(() => {\n  TABLE.x = 1\n})()${later}`).length).toBe(1)
  expect(breaks(`// --- a.js ---\n;['x'].forEach((k) => {\n  TABLE[k] = 1\n})${later}`).length).toBe(1)
  // a named function a load-time statement calls, and one it calls in turn
  expect(breaks(`// --- a.js ---\nfunction put(k) {\n  TABLE[k] = 1\n}\nput('x')${later}`)).toEqual([
    'a.js:4 calls put at load, which reads TABLE (a.js:2) at load, before late.js:1 declares it',
  ])
  expect(
    breaks(`// --- a.js ---\nconst put = (k) => inner(k)\nfunction inner(k) {\n  TABLE[k] = 1\n}\nput('x')${later}`)
      .length,
  ).toBe(1)
  // a catch at load can run
  expect(breaks(`// --- a.js ---\ntry {\n  go()\n} catch (e) {\n  TABLE.e = e\n}${later}`).length).toBe(1)
})

test('the finder: no false alarm for a body that runs later, a local, a property, a key or a comment', () => {
  const later = '\n// --- late.js ---\nconst TABLE = {}\nconst put = () => TABLE\n'
  const fine = [
    'function f() {\n  return TABLE\n}',
    'const f = () => TABLE.x',
    'el.addEventListener("x", () => TABLE.x)',
    'class A {\n  m() {\n    return TABLE\n  }\n  field = TABLE\n}',
    'const o = { TABLE: 1, f() { return TABLE } }\no.TABLE = 2',
    '// TABLE.x = 1\n/* TABLE */',
    '{\n  const TABLE = 1\n  use(TABLE)\n}',
    'for (const TABLE of []) use(TABLE)',
    ';((TABLE) => TABLE.x)({})',
    'function g(TABLE) {\n  return TABLE\n}\ng({})',
    // an async function called at load runs to its first await; the rest is later
    ';(async () => {\n  await ready()\n  TABLE.x = 1\n})()',
    // a promise callback is not an array walk
    'p.then(() => TABLE.x)',
  ]
  for (const code of fine) expect(breaks(`// --- a.js ---\n${code}${later}`), code).toEqual([])
  // declared first, read after: the normal order
  expect(breaks('// --- a.js ---\nconst TABLE = {}\n// --- b.js ---\nTABLE.x = 1\n')).toEqual([])
  // a called function may read a const declared before the call, even one after the function's own text
  expect(breaks('// --- a.js ---\nfunction put() {\n  TABLE.x = 1\n}\nconst TABLE = {}\nput()\n')).toEqual([])
})

test('the finder reads the bundle as the build writes it: one function called on the spot around it all', () => {
  const body = '// --- a.js ---\nTABLE.x = 1\n// --- late.js ---\nconst TABLE = {}\n'
  expect(breaks(`;(() => {\n'use strict'\n${body}})()\n`)).toEqual([
    'a.js:1 reads TABLE at load, before late.js:1 declares it',
  ])
  expect(breaks(`(function () {\n${body}})()\n`).length).toBe(1)
  // with a guard line before the wrapper, and a wrapper inside a wrapper
  expect(breaks(`if (window.__once) throw 0\n;(() => {\n${body}})()\n`).length).toBe(1)
  expect(breaks(`;(() => {\n;(() => {\n${body}})()\n})()\n`).length).toBe(1)
  // the same wrapped bundle in the right order is clean
  expect(breaks(`;(() => {\n// --- a.js ---\nconst TABLE = {}\n// --- b.js ---\nTABLE.x = 1\n})()\n`)).toEqual([])
})
