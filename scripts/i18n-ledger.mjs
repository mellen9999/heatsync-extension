// the translation ledger's one command (see scripts/lib/i18n-ledger.mjs):
//   bun scripts/i18n-ledger.mjs                       rewrite the ledger from the locale files
//   bun scripts/i18n-ledger.mjs --same key1,key2      the english of these keys changed but not its meaning
// it refuses while an english line changed and no translation did, unless the key is named in --same.
import { join } from 'node:path'
import { refresh } from './lib/i18n-ledger.mjs'

const root = join(import.meta.dir, '..')
const arg = process.argv.indexOf('--same')
const same = arg > 0 ? (process.argv[arg + 1] ?? '').split(',').filter(Boolean) : []
if (arg > 0 && !same.length) {
  console.error('--same needs the keys: --same key1,key2')
  process.exit(2)
}
try {
  const n = refresh(join(root, 'src', '_locales'), join(root, 'tests', 'i18n-ledger.tsv'), same)
  console.log(`ledger written: ${n} keys`)
} catch (e) {
  console.error(e.message)
  process.exit(1)
}
