// Your emotes' list rules (shared/emote-list.ts, a byte copy of the site's) as one namespace object for the
// service worker: `var hsEmoteList = (() => {...})()`. The worker cannot import, so build.js puts this ahead of its
// parts, and every name the rules use (cleanList, planUnion, encodeCode...) stays inside it.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { buildSync } from 'esbuild'

export const LIST_GLOBAL = 'hsEmoteList'

/** The bundled source. A missing copy is a failed build: the worker's list reads and writes go through it. */
export function emoteListSource(root) {
  const entry = join(root, 'shared', 'emote-list.ts')
  if (!existsSync(entry)) {
    throw new Error(`${entry} is missing: run scripts/sync-site-copies.sh (the worker keeps your emotes by ${LIST_GLOBAL})`)
  }
  const out = buildSync({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: LIST_GLOBAL,
    target: 'es2020',
    legalComments: 'none',
  })
  return out.outputFiles[0].text
}
