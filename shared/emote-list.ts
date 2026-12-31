/**
 * Your emotes: the list that lives on a device, and the three things done to it that every client must do
 * the same way. docs/planning/device-emotes-2026-12-21.md is the design; shared/emote-list.vectors.json is
 * the contract the extension, the desktop app and the terminal client copy whole and run against their own port.
 *
 *   CLEAN   what a record may hold                         cleanEntry / cleanList
 *   UNION   a list meets another (sign-in, a pasted code)  planUnion
 *   CODE    the list as one line of plain text             encodeCode / decodeCode, crc32
 *
 * One record per saved picture: `p` provider, `id` (the provider's id, or the heatsync hash), `n` the
 * picture's own name, `a` your private alias (only when it differs), `z` zero-width. No url (a client
 * builds it from `p` + `id`, so a hostile list can never point one at another host), no clock, no user id.
 * The word you type for an entry is `a ?? n`; the law (shared/emote-law.ts) gets it as `lawEntry`.
 *
 * Pure: no DOM, no clock, no network, no storage. A client keeps the list wherever it keeps things.
 */
import type { Emote } from './emote-law'

export const LIST_MAX = 5000
/**
 * How many favorites the ACCOUNT carries (the synced setting `emoteFavorites`, a list code's favs) and
 * what every other app keeps of it: the extension reads 32 and writes its 32 back, so a longer account
 * list would be cut there, and the cut copy would then replace it. A device can hold more (FAV_KEEP);
 * the account's copy is its FAV_MAX most recently used (shared/emote-fav-lru.ts).
 */
export const FAV_MAX = 32
/**
 * The most bytes of JSON the account's favorites may be: the server refuses a synced value over 10 KB
 * (server/routes/settings.ts MAX_VALUE_BYTES = 10240) and the extension adds nothing past 9000. The worst
 * realistic record, `{name 50, url https://cdn.heatsync.org/uploads/<64 hex>.webp, provider, hash 64,
 * zeroWidth, animated}`, is 295 bytes: 32 of them are 9473, so 30 fit and the budget, not the count,
 * decides (a 7tv record is 189 bytes: 32 of them are 6081). Past it the least recently used go.
 */
export const FAV_BYTES = 9000
/**
 * The most favorites a device keeps. Nothing of these goes over the wire, so only this browser's
 * store bounds them: the worst record plus its last-used time (`"u":` and 13 digits, 313 bytes) times 300
 * is 94 KB, under 2% of the 5 MB a browser gives a site. Past it the one used longest ago goes.
 */
export const FAV_KEEP = 300
/** the longest a name or alias may be: the ticket gate drops a longer one (server/lib/emote-ticket-resolve.ts) */
export const NAME_MAX = 50
export const CODE_MAX = 200000
export const CODE_PREFIX = 'hsl1'

export type ListProvider = '7tv' | 'bttv' | 'ffz' | 'hs'

export interface ListEntry {
  p: ListProvider
  id: string
  /** the picture's own name */
  n: string
  /** your alias; only present when it differs from `n` */
  a?: string
  /** a zero-width (overlay) emote */
  z?: true
}

/** the whole list: the saved pictures, then the favorites as picture keys (`p:id`) in pinned order */
export interface ListState { entries: ListEntry[]; favs: string[] }

const LETTER: Record<ListProvider, string> = { '7tv': '7', bttv: 'b', ffz: 'f', hs: 'h' }
const PROVIDER_OF: Record<string, ListProvider> = { '7': '7tv', b: 'bttv', f: 'ffz', h: 'hs' }

/** per-provider id grammar: the same one the server holds a ref to (server/lib/message-emote-refs.ts) */
const ID_RE: Record<ListProvider, RegExp> = {
  '7tv': /^(?:[0-9A-HJKMNP-TV-Z]{26}|[a-f0-9]{24})$/i,
  bttv: /^[a-f0-9]{24}$/i,
  ffz: /^[0-9]{1,9}$/,
  hs: /^[a-f0-9]{8,64}$/i,
}

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)
const isProvider = (v: unknown): v is ListProvider => typeof v === 'string' && own(LETTER, v)

/** one spelling per id: hex ids lowercase, a 7tv ULID uppercase, so one picture is one key */
function normId(p: ListProvider, id: string): string {
  if (p === 'ffz') return id
  if (p === '7tv' && id.length === 26) return id.toUpperCase()
  return id.toLowerCase()
}

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
// eslint-disable-next-line no-control-regex
const BAD_WORD = /[\s\x00-\x1f\x7f]/

/** a word you can type as one token: not empty, no whitespace or control character, at most NAME_MAX, valid text */
export const isWord = (s: unknown): s is string =>
  typeof s === 'string' && s.length > 0 && s.length <= NAME_MAX && !BAD_WORD.test(s) && !LONE_SURROGATE.test(s)

/** the picture: `provider:id` */
export const entryKey = (e: { p: string; id: string }): string => `${e.p}:${e.id}`
/** the word you type for it */
export const entryWord = (e: ListEntry): string => e.a ?? e.n

/** the law's own emote for an entry: `name` is the word you type, `real` the picture's name when you gave it another */
export function lawEntry(e: ListEntry): Emote {
  const out: Emote = { key: entryKey(e), name: entryWord(e), provider: e.p, id: e.id }
  if (e.a !== undefined) out.real = e.n
  if (e.z) out.zeroWidth = true
  return out
}

// ── CLEAN ────────────────────────────────────────────────────────────────────

/**
 * One record, or null when it is not a saved picture. Names are any one word (`__proto__` included); a bad
 * alias is dropped and the picture kept (a picture is never lost for a spare name); a platform provider is
 * no entry (a twitch or kick emote means nothing a ref can carry); an alias equal to the name is no alias.
 */
export function cleanEntry(raw: unknown): { entry: ListEntry; aliasDropped: boolean } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const p = r.p
  if (!isProvider(p) || typeof r.id !== 'string' || !ID_RE[p].test(r.id) || !isWord(r.n)) return null
  const entry: ListEntry = { p, id: normId(p, r.id), n: r.n }
  let aliasDropped = false
  if (r.a !== undefined && r.a !== null && r.a !== '') {
    if (isWord(r.a)) { if (r.a !== r.n) entry.a = r.a } else aliasDropped = true
  }
  if (r.z === true) entry.z = true
  return { entry, aliasDropped }
}

export interface Dropped {
  /** not a saved picture */
  invalid: number
  /** a second record of a picture the list already holds (the first stays) */
  duplicate: number
  /** an alias that was no word: the picture stays without it */
  aliases: number
  /** past the guard: the list is full */
  over: number
}

/** a list as stored, cleaned. The guard stops the list at `max`; what is past it is counted, never silently evicting */
export function cleanList(raw: unknown, max = LIST_MAX): { entries: ListEntry[]; dropped: Dropped } {
  const dropped: Dropped = { invalid: 0, duplicate: 0, aliases: 0, over: 0 }
  const entries: ListEntry[] = []
  const seen = new Set<string>()
  if (!Array.isArray(raw)) return { entries, dropped }
  for (const item of raw) {
    const c = cleanEntry(item)
    if (!c) { dropped.invalid++; continue }
    const k = entryKey(c.entry)
    if (seen.has(k)) { dropped.duplicate++; continue }
    if (entries.length >= max) { dropped.over++; continue }
    seen.add(k)
    if (c.aliasDropped) dropped.aliases++
    entries.push(c.entry)
  }
  return { entries, dropped }
}

const FAV_KEY = /^(?:7tv|bttv|ffz|hs):/

/** favorites as picture keys: refable pictures only, each once, in order, at most `max` */
export function cleanFavs(raw: unknown, max = FAV_MAX): string[] {
  const out: string[] = []
  if (!Array.isArray(raw)) return out
  const seen = new Set<string>()
  for (const k of raw) {
    if (typeof k !== 'string' || !FAV_KEY.test(k)) continue
    const at = k.indexOf(':')
    const p = k.slice(0, at) as ListProvider
    const id = k.slice(at + 1)
    if (!ID_RE[p].test(id)) continue
    const key = `${p}:${normId(p, id)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(key)
  }
  return out.slice(0, max)
}

export const cleanState = (raw: { entries?: unknown; favs?: unknown } | null | undefined, max = LIST_MAX): ListState =>
  ({ entries: cleanList(raw?.entries, max).entries, favs: cleanFavs(raw?.favs) })

// ── UNION ────────────────────────────────────────────────────────────────────

export type Note =
  /** the same picture on both sides, called two things: the held list's word stays, this alias is spare */
  | { kind: 'alias_dropped'; key: string; kept: string; dropped: string }
  /** another picture already holds the word: this entry took the first free `word2`, `word3`... as its alias */
  | { kind: 'renamed'; key: string; wanted: string; got: string }

export interface Plan {
  /** the list after the union: the held list as it was, then what was new, in the other list's order */
  entries: ListEntry[]
  /** what is new to the held list, with the alias it ends up under: what a sign-in posts */
  post: ListEntry[]
  /** what did not fit under the guard: it stays where it came from */
  left: ListEntry[]
  favs: string[]
  /** favorites that did not fit (32, or the byte budget): they stay where they came from */
  favsLeft: string[]
  notes: Note[]
  counts: { found: number; have: number; add: number; renamed: number; aliasDropped: number; left: number }
}

export interface UnionOpts {
  /** the guard on the list; default LIST_MAX */
  max?: number
  /** favorites kept; default FAV_MAX */
  maxFavs?: number
  /** the favorites' byte budget, with `size` saying what one costs; absent = no byte rule */
  maxBytes?: number
  size?: (key: string) => number
}

/** a word's case-insensitive spelling: one entry a name, whatever the case (the import route skips "same name in any case") */
const fold = (s: string) => s.toLowerCase()

/** `word2`, `word3`... the first not taken, cut so it still fits NAME_MAX */
export function freeWord(taken: ReadonlySet<string>, word: string): string {
  const chars = Array.from(word)
  for (let i = 2; ; i++) {
    const suffix = String(i)
    const base = chars.slice()
    while (base.join('').length + suffix.length > NAME_MAX) base.pop()
    const cand = base.join('') + suffix
    if (!taken.has(fold(cand))) return cand
  }
}

/**
 * The held list meets another (the account's meets this device's at sign-in; a pasted code is another device).
 * In order:
 *   1. the same picture on both sides is one entry
 *   2. its name is the held list's: the other list's spare alias is dropped and listed
 *   3. a different picture with the same word (any case): the held list keeps the word and the new entry takes
 *      the first free `word2`, `word3`... as its alias, keeping its own name
 *   4. a picture on one side only is kept: a union, never a replace
 *   5. favorites: the held list's order first, then the other's new ones, up to the count and byte budget
 *   6. usage and recents are not in a list and never merge
 *   7. idempotent: planUnion(plan.entries, other) answers the same entries and posts nothing
 * Both sides are cleaned first: neither is trusted.
 */
export function planUnion(held: { entries?: unknown; favs?: unknown } | null | undefined, other: { entries?: unknown; favs?: unknown } | null | undefined, opts: UnionOpts = {}): Plan {
  const max = opts.max ?? LIST_MAX
  const maxFavs = opts.maxFavs ?? FAV_MAX
  // the guard is on the list that comes out, not on either side going in
  const side = Math.max(max, LIST_MAX)
  const a = cleanList(held?.entries, side).entries
  const d = cleanList(other?.entries, side).entries
  const byKey = new Map<string, ListEntry>()
  const taken = new Set<string>()
  for (const e of a) { byKey.set(entryKey(e), e); taken.add(fold(entryWord(e))) }
  const entries = [...a]
  const post: ListEntry[] = []
  const left: ListEntry[] = []
  const notes: Note[] = []
  let have = 0, renamed = 0, aliasDropped = 0
  for (const e of d) {
    const k = entryKey(e)
    const mine = byKey.get(k)
    if (mine) {
      have++
      if (entryWord(mine) !== entryWord(e)) { aliasDropped++; notes.push({ kind: 'alias_dropped', key: k, kept: entryWord(mine), dropped: entryWord(e) }) }
      continue
    }
    if (entries.length >= max) { left.push(e); continue }
    let out = e
    if (taken.has(fold(entryWord(e)))) {
      const got = freeWord(taken, entryWord(e))
      out = { p: e.p, id: e.id, n: e.n }
      if (got !== e.n) out.a = got
      if (e.z) out.z = true
      renamed++
      notes.push({ kind: 'renamed', key: k, wanted: entryWord(e), got })
    }
    taken.add(fold(entryWord(out)))
    byKey.set(k, out)
    entries.push(out)
    post.push(out)
  }
  const favs: string[] = []
  const favsLeft: string[] = []
  const have2 = new Set<string>()
  let bytes = 0
  const size = opts.size ?? (() => 0)
  for (const k of [...cleanFavs(held?.favs, Infinity), ...cleanFavs(other?.favs, Infinity)]) {
    if (have2.has(k)) continue
    have2.add(k)
    const cost = Math.max(0, size(k) || 0)
    if (favs.length < maxFavs && (opts.maxBytes === undefined || bytes + cost <= opts.maxBytes)) { favs.push(k); bytes += cost } else favsLeft.push(k)
  }
  return { entries, post, left, favs, favsLeft, notes, counts: { found: d.length, have, add: post.length, renamed, aliasDropped, left: left.length } }
}

// ── CODE ─────────────────────────────────────────────────────────────────────

let crcTable: Uint32Array | null = null

/** CRC-32 (IEEE 802.3, the zlib one) of a string's utf-8 bytes, as 8 lowercase hex digits */
export function crc32(text: string): string {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (const b of new TextEncoder().encode(text)) crc = (crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8)) >>> 0
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0')
}

const UNRESERVED = /[A-Za-z0-9_-]/

/** percent-encode every utf-8 byte except [A-Za-z0-9_-], so ":" ";" "|" "=" "%" and a space can never break the code */
function esc(s: string): string {
  let out = ''
  for (const b of new TextEncoder().encode(s)) {
    const ch = String.fromCharCode(b)
    out += b < 0x80 && UNRESERVED.test(ch) ? ch : `%${b.toString(16).toUpperCase().padStart(2, '0')}`
  }
  return out
}

/** the text back, or null when it is not percent-encoded utf-8 */
function unesc(s: string): string | null {
  if (/%(?![0-9A-Fa-f]{2})/.test(s)) return null
  const bytes: number[] = []
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '%') { bytes.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2 } else bytes.push(s.charCodeAt(i))
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)) } catch { return null }
}

/**
 * The list as one line of text: `hsl1.<crc>.<body>`, body `s=<entries>|f=<keys>`. Entries sorted by key in code
 * point order (one list is one code), favorites in pinned order. Names and aliases are percent-encoded; trailing
 * empty fields are dropped (`7:id:KEKW:kek:z`, `7:id:KEKW::z`, `b:id:Pog`). The input is cleaned first.
 */
export function encodeCode(state: { entries?: unknown; favs?: unknown }): string {
  const { entries, favs } = cleanState(state, Infinity)
  const rows = entries.map(e => {
    const fields = [LETTER[e.p], e.id, esc(e.n), e.a === undefined ? '' : esc(e.a), e.z ? 'z' : '']
    while (fields[fields.length - 1] === '') fields.pop()
    return { key: `${LETTER[e.p]}:${e.id}`, text: fields.join(':') }
  })
  rows.sort((x, y) => cmpKey(x.key, y.key))
  const keys = favs.map(k => { const at = k.indexOf(':'); return `${LETTER[k.slice(0, at) as ListProvider]}:${k.slice(at + 1)}` })
  const body = `s=${rows.map(r => r.text).join(';')}|f=${keys.join(';')}`
  return `${CODE_PREFIX}.${crc32(body)}.${body}`
}

/** code point order, the law's: never `<` over UTF-16 units. A key is ASCII, so this is plain byte order */
const cmpKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export type CodeErrorKind = 'not_code' | 'cut' | 'newer' | 'big'

/** one plain sentence per failure; a client words it in its own language from `kind` */
export const CODE_MESSAGES: Record<CodeErrorKind, string> = {
  not_code: 'that is not a heatsync code',
  cut: 'that code is cut off. copy it again',
  newer: 'this code is from a newer heatsync. update the app',
  big: 'that code holds too much to bring in',
}

export type Decoded = { ok: true; list: ListState } | { ok: false; kind: CodeErrorKind; message: string }

export interface DecodeOpts { maxChars?: number; maxEntries?: number; maxFavs?: number }

const fail = (kind: CodeErrorKind): Decoded => ({ ok: false, kind, message: CODE_MESSAGES[kind] })

/**
 * A pasted code, read. Whitespace and line breaks go first (chat apps wrap), then the checksum must match: a
 * mangled paste is caught, never guessed. An unknown prefix, section, provider letter or flag fails, it never
 * skips. A code over `maxChars` characters, 5,000 entries or 32 favorites is refused. Nothing here asks a network.
 */
export function decodeCode(text: unknown, opts: DecodeOpts = {}): Decoded {
  const maxChars = opts.maxChars ?? CODE_MAX
  const maxEntries = opts.maxEntries ?? LIST_MAX
  const maxFavs = opts.maxFavs ?? FAV_MAX
  if (typeof text !== 'string') return fail('not_code')
  if (text.length > maxChars * 2) return fail('big')
  const t = text.replace(/\s+/g, '')
  if (t.length > maxChars) return fail('big')
  const v = /^hsl(\d+)\./.exec(t)
  if (!v) return fail('not_code')
  if (v[1] !== '1') return fail(Number(v[1]) > 1 ? 'newer' : 'not_code')
  const m = /^hsl1\.([0-9a-f]{8})\.(.*)$/.exec(t)
  if (!m) return fail('cut')
  const body = m[2]
  if (crc32(body) !== m[1]) return fail('cut')
  if (!/^[A-Za-z0-9_\-%:;|=]*$/.test(body)) return fail('not_code')

  let rows: string[] | null = null
  let keys: string[] | null = null
  for (const section of body.split('|')) {
    const eq = section.indexOf('=')
    if (eq !== 1) return fail('not_code')
    const list = section.slice(2) === '' ? [] : section.slice(2).split(';')
    if (section[0] === 's') { if (rows) return fail('not_code'); rows = list } else if (section[0] === 'f') { if (keys) return fail('not_code'); keys = list } else return fail('newer')
  }
  if ((rows?.length ?? 0) > maxEntries || (keys?.length ?? 0) > maxFavs) return fail('big')

  const entries: ListEntry[] = []
  const seen = new Set<string>()
  for (const row of rows ?? []) {
    const f = row.split(':')
    if (f.length < 3 || f.length > 5) return fail('not_code')
    const p = PROVIDER_OF[f[0]]
    if (!p) return fail('newer')
    if (f[4] !== undefined && f[4] !== '' && f[4] !== 'z') return fail('newer')
    const n = unesc(f[2])
    const a = f[3] === undefined || f[3] === '' ? undefined : unesc(f[3])
    if (n === null || a === null) return fail('not_code')
    const c = cleanEntry({ p, id: f[1], n, a, z: f[4] === 'z' })
    // a code the encoder made holds only clean records: one that does not was made by something else
    if (!c || c.aliasDropped) return fail('not_code')
    const k = entryKey(c.entry)
    if (seen.has(k)) return fail('not_code')
    seen.add(k)
    entries.push(c.entry)
  }
  const favs: string[] = []
  for (const k of keys ?? []) {
    const f = k.split(':')
    if (f.length !== 2) return fail('not_code')
    const p = PROVIDER_OF[f[0]]
    if (!p) return fail('newer')
    if (!ID_RE[p].test(f[1])) return fail('not_code')
    const key = `${p}:${normId(p, f[1])}`
    if (favs.includes(key)) return fail('not_code')
    favs.push(key)
  }
  return { ok: true, list: { entries, favs } }
}
