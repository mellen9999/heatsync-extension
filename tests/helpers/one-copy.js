/** where a shared function is written, and which of build.js's bundle lists take the file that holds it */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = join(import.meta.dir, '..', '..')
const walk = (dir) =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.js') ? [join(dir, e.name)] : [],
  )

/** every file under src/ that declares `name` as a function or a top-level value */
export function definedIn(name) {
  // a function at any depth, or a value at the top of a file: a local variable of the same name is not a copy
  const def = new RegExp(
    `^(?:\\s*(?:export\\s+)?(?:async\\s+)?function\\s+|(?:export\\s+)?(?:const|let|var)\\s+)${name}\\b`,
    'm',
  )
  return walk('src')
    .filter((f) => def.test(readFileSync(join(ROOT, f), 'utf8')))
    .map((f) => relative(ROOT, join(ROOT, f)))
}

/** the text of one list in build.js, from its declaration to its closing line */
export function buildList(name) {
  const src = readFileSync(join(ROOT, 'build.js'), 'utf8')
  const at = src.indexOf(`const ${name} = `)
  if (at < 0) throw new Error(`build.js has no ${name}`)
  const end = src.slice(at).search(/\n(\]\)?|\})\n/)
  return src.slice(at, at + end)
}

/** one entry's array inside a { 'file.js': [...] } list */
export function entryList(list, entry) {
  const text = buildList(list)
  const at = text.indexOf(`'${entry}': [`)
  if (at < 0) return ''
  return text.slice(at, text.indexOf(']', at))
}
