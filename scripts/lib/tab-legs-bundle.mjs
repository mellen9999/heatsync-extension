// The channels a chat tab holds (shared/tab-legs.ts, a byte copy of the site's) as one namespace object for the
// multichat bundle: `var hsTabLegs = (() => {...})()`. The rule's helpers (collect, moreItems, the link grammar's
// regexes) stay inside it, so none of their names can land on a name the shared scope already has.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { buildSync } from 'esbuild'

export const LEGS_GLOBAL = 'hsTabLegs'

/** The bundled source. A missing copy is a failed build: every tab strip, join and send reads it. */
export function tabLegsSource(root) {
  const entry = join(root, 'shared', 'tab-legs.ts')
  if (!existsSync(entry)) {
    throw new Error(`${entry} is missing: run scripts/sync-site-copies.sh (every tab reads ${LEGS_GLOBAL})`)
  }
  const out = buildSync({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: LEGS_GLOBAL,
    target: 'es2020',
    legalComments: 'none',
  })
  return out.outputFiles[0].text
}
