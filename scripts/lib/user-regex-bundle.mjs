// The one regex engine for a person's own patterns (shared/user-regex.ts, a byte copy of the site's) as one
// namespace object: `var hsUserRegex = (() => {...})()`. Its helpers stay inside it, so none of their names can
// land on a name the shared scope already has.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { buildSync } from 'esbuild'

export const USER_REGEX_GLOBAL = 'hsUserRegex'

/** The bundled source. A missing copy is a failed build: every filter rule and alert editor reads it. */
export function userRegexSource(root) {
  const entry = join(root, 'shared', 'user-regex.ts')
  if (!existsSync(entry)) {
    throw new Error(`${entry} is missing: run scripts/sync-site-copies.sh (patterns run on ${USER_REGEX_GLOBAL})`)
  }
  const out = buildSync({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: USER_REGEX_GLOBAL,
    target: 'es2020',
    legalComments: 'none',
  })
  return out.outputFiles[0].text
}
