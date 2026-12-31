// The favorites rule (shared/emote-fav-lru.ts, a byte copy of the site's) as one namespace object for the multichat
// bundle: `var hsFavLru = (() => {...})()`. A pin never says full: past the limit the one used longest ago goes.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { buildSync } from 'esbuild'

export const FAV_LRU_GLOBAL = 'hsFavLru'

/** The bundled source. A missing copy is a failed build: every pin and every send reads it. */
export function favLruSource(root) {
  const entry = join(root, 'shared', 'emote-fav-lru.ts')
  if (!existsSync(entry)) {
    throw new Error(`${entry} is missing: run scripts/sync-site-copies.sh (every pin reads ${FAV_LRU_GLOBAL})`)
  }
  const out = buildSync({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: FAV_LRU_GLOBAL,
    target: 'es2020',
    legalComments: 'none',
  })
  return out.outputFiles[0].text
}
