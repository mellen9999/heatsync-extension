// What the device keeps beside your emotes list (shared/emote-history.ts, a byte copy of the site's): undo, redo, removed
// pictures, named sets. One namespace object for the service worker: `var hsEmoteHistory = (() => {...})()`. Its one import
// is the list rules, which the worker already carries as `hsEmoteList` (emote-list-bundle.mjs), so that import is answered
// from the global and the rules are not bundled twice. build.js puts this after hsEmoteList.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildSync } from 'esbuild'

export const HISTORY_GLOBAL = 'hsEmoteHistory'

// the one import of the list rules, whole (a type-only name in it is erased with the types)
const LIST_IMPORT = /^import\s*\{([^}]*)\}\s*from\s*'\.\/emote-list'\s*$/m

/** The bundled source. A missing copy is a failed build: the worker's undo, restore and sets go through it. */
export function emoteHistorySource(root) {
  const entry = join(root, 'shared', 'emote-history.ts')
  if (!existsSync(entry)) {
    throw new Error(`${entry} is missing: run scripts/sync-site-copies.sh (the worker keeps your emotes' trail by ${HISTORY_GLOBAL})`)
  }
  const text = readFileSync(entry, 'utf8')
  const m = LIST_IMPORT.exec(text)
  if (!m) throw new Error(`${entry}: its import of ./emote-list changed shape; teach scripts/lib/emote-history-bundle.mjs`)
  const names = m[1]
    .split(',')
    .map((n) => n.trim())
    .filter((n) => n && !n.startsWith('type '))
  const contents = text.replace(LIST_IMPORT, `const { ${names.join(', ')} } = hsEmoteList`)
  const out = buildSync({
    stdin: { contents, loader: 'ts', sourcefile: 'shared/emote-history.ts', resolveDir: join(root, 'shared') },
    bundle: true,
    write: false,
    format: 'iife',
    globalName: HISTORY_GLOBAL,
    target: 'es2020',
    legalComments: 'none',
  })
  return out.outputFiles[0].text
}
