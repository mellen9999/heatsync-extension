/**
 * A run's log and report are public (a public repo's job log, an artifact): a chatter's name or a
 * line of chat must never be in them. The specs say "the chatter" and give counts; this is the
 * net under them for what slips: every row the panel check sees is remembered here, and what is
 * printed or filed passes through `scrub`, which blanks any remembered name (3+ characters), any whole
 * short line (6-13 characters) and any stretch of 14+ characters of a remembered line. It runs again
 * over the whole report and every summary line when they are written, so a name first seen by a later
 * look is blanked in what an earlier check recorded.
 */

const NAMES = new Set<string>()
const SHINGLES = new Set<string>()
const SHINGLE = 14
const SHORT_MIN = 6
const SHORTS = new Set<string>()
const MAX = 40_000
// our own words that a chatter could also be called: never blanked
const OURS = new Set(['feed', 'live', 'kick', 'twitch', 'youtube', 'panel', 'chat', 'saved', 'whispers', 'mentions', 'discover', 'settings', 'twitch', 'rows', 'menu', 'card', 'mute', 'block', 'hide', 'null', 'true', 'false', 'none', 'the', 'and', 'row', 'rows', 'tab', 'off', 'all', 'new', 'own', 'old', 'run', 'not', 'one', 'two', 'ok', 'bar', 'box', 'pin', 'hit', 'ran', 'was', 'for', 'seen', 'miss', 'with', 'from', 'that', 'this', 'when', 'the chatter'])
let re: RegExp | null = null
let shortRe: RegExp | null = null

/** one look at the rows on a page: [name, line] pairs */
export function noteChat(rows: [string, string][]) {
  for (const [rawName, rawText] of rows) {
    const name = String(rawName || '').trim().replace(/^@/, '').toLowerCase()
    if (/^[\p{L}\p{N}_]{3,40}$/u.test(name) && !OURS.has(name) && NAMES.size < MAX && !NAMES.has(name)) {
      NAMES.add(name)
      re = null
    }
    for (const t of new Set([String(rawText || '').trim(), String(rawText || '').replace(/\s+/g, ' ').trim()])) {
      if (t.length >= SHORT_MIN && t.length < SHINGLE && SHORTS.size < MAX && !SHORTS.has(t.toLowerCase())) {
        SHORTS.add(t.toLowerCase())
        shortRe = null
      }
      for (let i = 0; i + SHINGLE <= t.length && SHINGLES.size < MAX * 10; i += 4) SHINGLES.add(t.slice(i, i + SHINGLE))
    }
  }
}

const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function scrub(s: string): string {
  let out = s
  if (NAMES.size) {
    re ??= new RegExp(`(?<![\\p{L}\\p{N}_])(?:${[...NAMES].map(esc).join('|')})(?![\\p{L}\\p{N}_])`, 'giu')
    out = out.replace(re, 'the chatter')
  }
  if (SHORTS.size) {
    shortRe ??= new RegExp(`(?<![\\p{L}\\p{N}_])(?:${[...SHORTS].map(esc).join('|')})(?![\\p{L}\\p{N}_])`, 'giu')
    out = out.replace(shortRe, '[a row]')
  }
  if (SHINGLES.size && out.length >= SHINGLE) {
    // a stretch of a remembered line: blank every window that matches (the windows are 4 apart in the line, so test every offset here)
    const hit = new Uint8Array(out.length)
    for (let i = 0; i + SHINGLE <= out.length; i++) if (SHINGLES.has(out.slice(i, i + SHINGLE))) hit.fill(1, i, i + SHINGLE)
    // the windows were taken 4 apart: a stretch runs up to 3 characters past its last window, either side
    const wide = hit.map((_, i) => (hit.slice(Math.max(0, i - 3), i + 4).includes(1) ? 1 : 0))
    hit.set(wide)
    if (hit.includes(1)) out = [...out].map((c, i) => (hit[i] ? '\u0000' : c)).join('').replace(/\u0000+/g, '[a row]')
  }
  return out
}

/** the same for a finding's detail: any shape, every string inside blanked (keys too) */
export function scrubDeep<T>(v: T, depth = 0): T {
  if (typeof v === 'string') return scrub(v) as T
  if (v === null || typeof v !== 'object' || depth > 8) return v
  if (Array.isArray(v)) return v.map((x) => scrubDeep(x, depth + 1)) as T
  const out: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[scrub(k)] = scrubDeep(x, depth + 1)
  return out as T
}
