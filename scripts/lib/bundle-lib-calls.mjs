// A bundle that calls a src/lib function it does not carry. build.js concatenates lib files into each bundle by
// its own list; a part that calls kickBadgeString while the bundle's list lacks kick-send-wire.js builds, passes
// every test that loads the lib file itself, and throws ReferenceError on the first line that reaches it.
// One finder, two users: the build (on the text it is about to write) and tests/a-bundle-carries-every-lib-file-it-calls.test.js
// (on the sources, against build.js's own lists).
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** every name a src/lib file exports → the file */
export function libExports(libDir) {
  const out = new Map()
  for (const f of readdirSync(libDir).filter((x) => x.endsWith('.js'))) {
    const src = readFileSync(join(libDir, f), 'utf8')
    for (const m of src.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm))
      out.set(m[1], f)
  }
  return out
}

/** code without comments, so a name in a comment is not a call */
export function stripComments(s) {
  return s
    .replace(/^\s*\/\*[\s\S]*?\*\//gm, '')
    .replace(/\/\*.*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\s\/\/\s.*$/gm, '')
}

/**
 * The lib exports this code calls or reads that nothing in it declares, as `name (src/lib/file)`. With `carried`
 * (the lib files the bundle takes in) a name whose file is carried is fine as it stands: the check is then on
 * the sources, where the file's text is not part of `text`. A property (`x.name`), a key (`name:`) and a
 * string are not calls.
 * @param {string} text
 * @param {Map<string,string>} exports
 * @param {Iterable<string>} [carried]
 */
export function undefinedLibCalls(text, exports, carried) {
  const have = carried ? new Set(carried) : null
  const code = stripComments(text)
  const declared = new Set()
  for (const m of code.matchAll(/\b(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) declared.add(m[1])
  const used = new Set()
  for (const m of code.matchAll(/(?<![.\w$'"`])([A-Za-z_$][\w$]*)\b(?!\s*:|['"`])/g)) used.add(m[1])
  const out = []
  for (const [name, file] of exports) {
    if (!used.has(name) || declared.has(name)) continue
    if (have?.has(file)) continue
    out.push(`${name} (src/lib/${file})`)
  }
  return out
}
