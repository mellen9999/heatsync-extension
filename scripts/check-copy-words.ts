/**
 * Copy-words gate. A person never reads "inventory", "slot" or a "5,000" emote count in this
 * extension: a person saves emotes to a list on their device. This fails when one comes back.
 *
 *   bun scripts/check-copy-words.ts        # judge the copy paths below, exit 1 on a hit
 *
 * It reads a fixed list of copy paths (locale files, store text, readmes, the html pages), never
 * code, so a variable called `inventory` cannot trip it and cannot hide behind it. Not read, on
 * purpose: CHANGELOG.md (history is never rewritten), docs/emote-law-map.md and
 * docs/ARCHITECTURE.md (internal maps of the code), scripts/, tests/, src/ (code and its comments).
 * A hardcoded english string in src/ is held by tests/copy-words.test.js instead.
 *
 * Every allowlist entry below names an exact file (or locale key) and says why.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

// the words, in any language this extension ships: english on every path, the translated
// "inventory" noun inside the locale files (each regex is written for its own script)
const L = '(?<![\\p{L}\\p{N}])' // left word boundary that works outside ascii
const ANY = [
  ['inventory', /\binventor(?:y|ies)\b/i],
  ['slot', /\bslots?\b/i],
  ['5,000', /(?<![\d.,])5[ ,.\u00a0\u202f]?000(?!\d)/],
  ['bring your emotes', /bring your emotes/i],
] as const
const LOCALE_INVENTORY: Record<string, RegExp> = {
  ar: new RegExp(`${L}مخزون`, 'u'),
  bg: new RegExp(`${L}инвентар`, 'iu'),
  cs: new RegExp(`${L}inventá?[řr]`, 'iu'),
  de: new RegExp(`${L}inventar`, 'iu'),
  el: new RegExp(`${L}αποθήκη`, 'iu'),
  es: new RegExp(`${L}inventario`, 'iu'),
  fi: new RegExp(`${L}varasto`, 'iu'),
  fr: new RegExp(`${L}inventaire`, 'iu'),
  he: new RegExp(`${L}מלאי(?![\\p{L}\\p{N}])`, 'u'),
  hi: new RegExp(`${L}(?:इन्वेंटरी|संग्रह)`, 'u'),
  id: new RegExp(`${L}inventaris`, 'iu'),
  it: new RegExp(`${L}inventario`, 'iu'),
  ja: /インベントリ/u,
  ko: /인벤토리/u,
  ms: new RegExp(`${L}inventori`, 'iu'),
  nl: new RegExp(`${L}inventaris`, 'iu'),
  pl: new RegExp(`${L}ekwipunek`, 'iu'),
  pt_BR: new RegExp(`${L}inventário`, 'iu'),
  pt_PT: new RegExp(`${L}inventário`, 'iu'),
  ro: new RegExp(`${L}inventar`, 'iu'),
  ru: new RegExp(`${L}инвентар`, 'iu'),
  sk: new RegExp(`${L}inventá?[řr]`, 'iu'),
  sv: new RegExp(`${L}(?:förråd|inventarie)`, 'iu'),
  tr: new RegExp(`${L}envanter`, 'iu'),
  uk: new RegExp(`${L}інвентар`, 'iu'),
  zh_CN: /库存/u,
  zh_TW: /庫存/u,
}

// the short list. { file, key?, why }: an exact file (a trailing * is a prefix), and when `key` is
// given only that locale key in it. nothing else is allowed.
export const ALLOW: { file: string; key?: string; why: string }[] = [
  {
    file: 'src/_locales/*',
    key: 'mc_twapi_ql_drops',
    why: "the link label names twitch's own page, which twitch calls inventory (twitch.tv/inventory)",
  },
  {
    file: 'src/_locales/*',
    key: 'mc_tab_temp_title',
    why: 'slot in the tab-bar sense (a temporary tab gives up its place), not an emote slot',
  },
  {
    file: 'src/_locales/nl/messages.json',
    key: 'mc_ms_shield_confirm',
    why: 'dutch "op slot" is "locked": chat goes on lockdown, nothing to do with a slot',
  },
]

type Hit = { file: string; at: string; word: string; text: string }

// plain text copy: whole file, line numbers in the report
const TEXT_FILES = [
  'README.md',
  'SECURITY.md',
  'CONTRIBUTING.md',
  'TRADEMARK.md',
  'docs/STORE-LISTING.md',
  'docs/AMO-REVIEW-NOTES.md',
  'docs/PRIVACY.md',
  'docs/RELEASING.md',
]
// folders whose files of this extension are copy too
const TEXT_DIRS: [string, string][] = [
  ['docs/store-listing-kit', '.md'],
  ['docs/store-listing-kit', '.txt'],
  ['docs/store-description', '.txt'],
  ['chrome', '.html'],
]

function allowed(file: string, key?: string): boolean {
  const here = (a: string) => (a.endsWith('*') ? file.startsWith(a.slice(0, -1)) : a === file)
  return ALLOW.some((a) => here(a.file) && (a.key === undefined || a.key === key))
}

/** the retired words a piece of copy says, allowlist aside (what an allowlist entry has to be hiding) */
export function words(text: string, locale: string | null): string[] {
  const rules: (readonly [string, RegExp])[] = [...ANY]
  const own = locale ? LOCALE_INVENTORY[locale] : undefined
  if (own) rules.push(['inventory (translated)', own])
  return rules.filter(([, re]) => re.test(text)).map(([w]) => w)
}

function judge(file: string, at: string, text: string, locale: string | null, key?: string, out: Hit[] = []): Hit[] {
  if (allowed(file, key)) return out
  for (const word of words(text, locale)) out.push({ file, at, word, text: text.trim().slice(0, 140) })
  return out
}

export function scan(root: string = ROOT): Hit[] {
  const hits: Hit[] = []
  const has = (p: string) => existsSync(join(root, p))
  const rd = (p: string) => readFileSync(join(root, p), 'utf8')
  const ls = (d: string, ext: string) =>
    has(d)
      ? readdirSync(join(root, d))
          .filter((n) => n.endsWith(ext))
          .sort()
          .map((n) => `${d}/${n}`)
      : []
  const texts = [...TEXT_FILES, ...TEXT_DIRS.flatMap(([d, e]) => ls(d, e))]
  for (const f of texts) {
    if (!has(f)) continue
    rd(f)
      .split('\n')
      .forEach((line, i) => judge(f, `line ${i + 1}`, line, f.match(/^docs\/store-description\/(\w+)\.txt$/)?.[1] ?? null, undefined, hits))
  }
  // package.json: the description is the one line a person reads (npm, github)
  if (has('package.json')) judge('package.json', 'description', JSON.parse(rd('package.json')).description ?? '', null, undefined, hits)
  // locale files: every shipped message, and the seeds that could write one back
  for (const loc of readdirSync(join(root, 'src/_locales')).sort()) {
    const msgs = JSON.parse(rd(`src/_locales/${loc}/messages.json`))
    for (const [k, v] of Object.entries<{ message: string }>(msgs)) {
      judge(`src/_locales/${loc}/messages.json`, k, v.message ?? '', loc === 'en' ? null : loc, k, hits)
    }
    const seed = `tools/patches/${loc}.json`
    if (has(seed)) {
      for (const [k, v] of Object.entries<string>(JSON.parse(rd(seed)))) {
        judge(seed, k, String(v), loc === 'en' ? null : loc, k, hits)
      }
    }
  }
  return hits
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const hits = scan()
  if (hits.length) {
    console.error(`copy words: ${hits.length} hit${hits.length === 1 ? '' : 's'} (person-facing copy says a retired word)`)
    for (const h of hits) console.error(`  ${h.file}  ${h.at}  [${h.word}]  ${h.text}`)
    console.error('say "save", "saved", "your emotes", "yours" (docs/store-listing-kit/README.md rules); allowlist: scripts/check-copy-words.ts')
    process.exit(1)
  }
  console.log('copy words: clean')
}
