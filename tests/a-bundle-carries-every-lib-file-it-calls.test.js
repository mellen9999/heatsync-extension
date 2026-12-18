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
import { libExports, undefinedLibCalls } from '../scripts/lib/bundle-lib-calls.mjs'

const ROOT = join(import.meta.dir, '..')
const SRC = join(ROOT, 'src')
const BUILD = readFileSync(join(ROOT, 'build.js'), 'utf8')
const read = (...p) => readFileSync(join(SRC, ...p), 'utf8')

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

/** the lib files named in a piece of build.js that exist in src/lib */
const libNamed = (text) => LIB_FILES.filter((f) => text.includes(`'${f}'`))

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

test('the multichat bundle carries every lib file its parts call', () => {
  const { parts, carried } = multichat()
  expect(missing(parts, carried)).toEqual([])
  expect(badImports(parts, carried)).toEqual([])
})

test("the service worker's bundle carries every lib file its parts call", () => {
  const { parts, carried } = background()
  expect(missing(parts, carried)).toEqual([])
  expect(badImports(parts, carried)).toEqual([])
})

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
