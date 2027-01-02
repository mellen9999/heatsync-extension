// The edit rules for which followed channels show their event lines (shared/follow-event-filters.ts, a byte copy of
// the site's) as one namespace object for the multichat bundle: `var hsFollowEvt = (() => {...})()`. Only the names
// the settings manager asks for are kept: the file's server half (the per-event decision) is not the extension's job,
// the server applies the filter before a line is sent. The rule's helpers stay inside the namespace, so none of their
// names can land on a name the shared scope already has.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { buildSync } from 'esbuild'

export const FOLLOW_EVT_GLOBAL = 'hsFollowEvt'

const KEPT = [
  'DEFAULT_FOLLOW_EVENT_CHANNELS',
  'MAX_FOLLOW_EVENT_CHANNELS',
  'MAX_FOLLOW_EVENT_GAMES',
  'MAX_FOLLOW_EVENT_GAME_LEN',
  'followEventKey',
  'isChannelShown',
  'normalizeFollowEventChannels',
  'normalizeFollowEventGames',
  'setChannelsShown',
  'withGame',
  'withoutGame',
]

/** The bundled source. A missing copy is a failed build: the manager reads it for every click. */
export function followEventFiltersSource(root) {
  const dir = join(root, 'shared')
  if (!existsSync(join(dir, 'follow-event-filters.ts'))) {
    throw new Error(`${dir}/follow-event-filters.ts is missing: run scripts/sync-site-copies.sh (the settings read ${FOLLOW_EVT_GLOBAL})`)
  }
  const out = buildSync({
    stdin: { contents: `export { ${KEPT.join(', ')} } from './follow-event-filters.ts'`, resolveDir: dir, loader: 'ts' },
    bundle: true,
    write: false,
    format: 'iife',
    globalName: FOLLOW_EVT_GLOBAL,
    target: 'es2020',
    legalComments: 'none',
  })
  return out.outputFiles[0].text
}
