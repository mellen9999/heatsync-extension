// Your own slash commands (shared/user-commands.ts, a byte copy of the site's) as one namespace object for the
// multichat bundle: `var hsUserCmds = (() => {...})()`. The rule's helpers (words, the name regex) stay inside it, so
// none of their names can land on a name the shared scope already has.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { buildSync } from 'esbuild'

export const USER_CMDS_GLOBAL = 'hsUserCmds'

/** The bundled source. A missing copy is a failed build: every send reads it. */
export function userCommandsSource(root) {
  const entry = join(root, 'shared', 'user-commands.ts')
  if (!existsSync(entry)) {
    throw new Error(`${entry} is missing: run scripts/sync-site-copies.sh (every send reads ${USER_CMDS_GLOBAL})`)
  }
  const out = buildSync({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: USER_CMDS_GLOBAL,
    target: 'es2020',
    legalComments: 'none',
  })
  return out.outputFiles[0].text
}
