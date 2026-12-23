/**
 * Every bundle build.js makes carries the lib files its parts call. The multichat bundle called
 * kickBadgeString (lib/kick-send-wire.js) while only the worker and the thin content script carried the file:
 * "kickBadgeString is not defined", every live kick row dead, history rows drawn, every test green (each test
 * loaded the lib file itself). Read from build.js's own lists, no copy of them here: what a bundle carries is
 * its lib list, and what a part calls is every name a lib file exports, found in the part's code.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { libExports, topLevelNames, undefinedLibCalls } from '../scripts/lib/bundle-lib-calls.mjs'

const ROOT = join(import.meta.dir, '..')
const SRC = join(ROOT, 'src')
const BUILD = readFileSync(join(ROOT, 'build.js'), 'utf8')
const read = (...p) => readFileSync(join(SRC, ...p), 'utf8')

// each walk parses a whole bundle's text; on a loaded box (a push under other builds) that passed bun's 5s
// default, so the parser-heavy tests get room. a missing file still fails at once, it does not wait
const PARSE_MS = 30_000

/** the quoted file names of one list in build.js: `const NAME = [ ... ]` */
const listOf = (name) => {
  const m = BUILD.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\]\\s*$`, 'm'))
  if (!m) throw new Error(`build.js has no list ${name}`)
  return [...m[1].replace(/^\s*\/\/.*$/gm, '').matchAll(/'([^']+)'/g)].map((x) => x[1])
}
/** the text of one function of build.js */
const funcOf = (name) => {
  const s = BUILD.indexOf(`function ${name}(`)
  if (s < 0) throw new Error(`build.js has no function ${name}`)
  return BUILD.slice(s, BUILD.indexOf('\n}\n', s))
}

const LIB_DIR = join(SRC, 'lib')
const LIB_FILES = readdirSync(LIB_DIR).filter((f) => f.endsWith('.js'))
const EXPORTS = libExports(LIB_DIR)

/** the lib files a piece of build.js names in a string (a file named only in a comment is not carried) */
const libNamed = (text) => {
  const sf = ts.createSourceFile('b.js', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const strings = new Set()
  const walk = (n) => {
    if (ts.isStringLiteralLike(n)) strings.add(n.text)
    ts.forEachChild(n, walk)
  }
  walk(sf)
  return LIB_FILES.filter((f) => strings.has(f))
}

/** every name a lib file exports that these parts call, whose file the bundle does not carry */
const missing = (parts, carried) => undefinedLibCalls(parts.join('\n'), EXPORTS, carried)

/** the imports of a part: a lib file named there must be a carried one */
function badImports(parts, carried) {
  const have = new Set(carried)
  const out = []
  for (const p of parts)
    for (const m of p.matchAll(/^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\.?\/lib\/([^'"]+)['"]/gm))
      if (!have.has(m[1])) out.push(m[1])
  return out
}

const multichat = () => {
  const files = [...listOf('MULTICHAT_MODULES'), ...listOf('HOST_MODULES'), ...listOf('MAIN_PARTS'), 'main.js']
  const parts = files.map((f) => read('multichat', f))
  // LIB_ORDER goes into every multichat bundle, and readMultichatModules adds the files it names itself
  const carried = [...listOf('LIB_ORDER'), ...libNamed(funcOf('readMultichatModules'))]
  return { parts, carried }
}
const background = () => ({
  parts: listOf('BG_PARTS').map((f) => read('background', f)),
  carried: listOf('BG_LIB'),
})

test('the lists are read: a lib export is found, both bundles have parts and carry files', () => {
  expect(EXPORTS.get('kickBadgeString')).toBe('kick-send-wire.js')
  for (const b of [multichat(), background()]) {
    expect(b.parts.length).toBeGreaterThan(5)
    expect(b.carried.length).toBeGreaterThan(3)
  }
})

test(
  'the multichat bundle carries every lib file its parts call',
  () => {
    const { parts, carried } = multichat()
    expect(missing(parts, carried)).toEqual([])
    expect(badImports(parts, carried)).toEqual([])
  },
  PARSE_MS,
)

test(
  "the service worker's bundle carries every lib file its parts call",
  () => {
    const { parts, carried } = background()
    expect(missing(parts, carried)).toEqual([])
    expect(badImports(parts, carried)).toEqual([])
  },
  PARSE_MS,
)

test('the finder finds a call to a file the bundle leaves out, and not a comment, a property or its own copy', () => {
  const carried = ['emote-ticket.js']
  expect(missing(['const s = kickBadgeString(b)'], carried)).toEqual(['kickBadgeString (src/lib/kick-send-wire.js)'])
  expect(
    missing(['// kickBadgeString(b)\n/* kickBadgeString */ x.kickBadgeString(1); ({ kickBadgeString: 1 })'], carried),
  ).toEqual([])
  expect(missing(['function kickBadgeString() {}\nkickBadgeString()'], carried)).toEqual([])
  expect(badImports(["import { kickBadgeString } from '../lib/kick-send-wire.js'"], carried)).toEqual([
    'kick-send-wire.js',
  ])
})

test('a lib file that exports nothing is seen too: every top-level name of it counts, a _private one does not', () => {
  expect(EXPORTS.get('lfRead')).toBe('local-follows.js')
  expect(EXPORTS.get('LF_TAGS_KEY')).toBe('local-follows.js')
  expect(
    topLevelNames('export const a = 1\nconst b = 2\nfunction c() {}\nclass D {}\nlet _e = 1\nconst { f, g: [h] } = x'),
  ).toEqual(new Set(['a', 'b', 'c', 'D', 'f', 'h']))
  expect([...EXPORTS.keys()].some((k) => k.startsWith('_'))).toBe(false)
})

test('a name read on one side of a ?: is a call, and a local of the same name is not the lib one', () => {
  const carried = []
  expect(missing(['const f = on ? lfRead : other'], carried)).toEqual(['lfRead (src/lib/local-follows.js)'])
  expect(missing(['const f = on ? other : lfRead'], carried)).toEqual(['lfRead (src/lib/local-follows.js)'])
  // one local `const lfRead` deep in a function never stood in for the global before; it still does not
  expect(missing(['function g() { const lfRead = 1 }\nlfRead()'], carried)).toEqual([
    'lfRead (src/lib/local-follows.js)',
  ])
  // but a parameter, a local or a catch binding that is the name is not a read of the global
  expect(missing(['function g(lfRead) { return lfRead() }'], carried)).toEqual([])
  expect(missing(['function g() { const lfRead = 1; return lfRead }'], carried)).toEqual([])
  expect(missing(['try { x() } catch (lfRead) { lfRead.y }'], carried)).toEqual([])
})

test(
  'the guard goes red when a bundle drops a lib file it needs: local-follows.js out of the list',
  () => {
    const { parts, carried } = multichat()
    expect(carried).toContain('local-follows.js')
    const out = missing(
      parts,
      carried.filter((f) => f !== 'local-follows.js'),
    )
    expect(out).toContain('lfRead (src/lib/local-follows.js)')
    expect(out.every((x) => x.endsWith('(src/lib/local-follows.js)'))).toBe(true)
    // and on the text the build is about to write (no list: the file's text is simply not there)
    const text = [
      ...listOf('LIB_ORDER')
        .filter((f) => f !== 'local-follows.js')
        .map((f) => read('lib', f)),
      ...parts,
    ].join('\n')
    expect(undefinedLibCalls(text, EXPORTS)).toContain('lfRead (src/lib/local-follows.js)')
  },
  PARSE_MS,
)

test('a lib file named only in a comment of readMultichatModules is not carried', () => {
  expect(libNamed("// the file 'local-follows.js' is not carried\nconst x = ['paint-core.js']")).toEqual([
    'paint-core.js',
  ])
})
