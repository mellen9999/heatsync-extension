#!/usr/bin/env bun
// audit-ignore-args.ts — turn scripts/audit-allowlist.txt into the
// `--ignore=GHSA-...` flags `bun audit` takes.
//
//   bun scripts/audit-ignore-args.ts [allowlist] [--today=YYYY-MM-DD]
//
// stdout is ONLY the flags, space separated (empty when nothing is accepted),
// so scripts/audit-high.sh can splice it straight into a command line. Everything a
// human should read goes to stderr. Exit 1 on a malformed line.
//
// WHY IT IS STRICT: an allowlist that fails open is a way to switch the scan
// off one advisory at a time. So a bad line stops the job instead of being
// skipped, an expired entry stops working instead of lingering, and the
// expiry is capped so "2099-01-01" is not an answer.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const MAX_ACCEPT_DAYS = 180
const GHSA = /^GHSA(-[a-z0-9]{4}){3}$/i
const DAY = /^\d{4}-\d{2}-\d{2}$/
const MS_DAY = 86_400_000

export interface Entry { id: string, expires: string, reason: string, line: number }
export interface Parsed { active: Entry[], expired: Entry[], errors: string[] }

const dayMs = (s: string) => Date.parse(`${s}T00:00:00Z`)

/** `today` is a YYYY-MM-DD string so a test can pin the clock. */
export function parseAllowlist(text: string, today: string): Parsed {
  const out: Parsed = { active: [], expired: [], errors: [] }
  const seen = new Set<string>()
  const now = dayMs(today)
  text.split('\n').forEach((raw, i) => {
    const line = i + 1
    const t = raw.trim()
    if (!t || t.startsWith('#')) return
    const [id, expires, ...why] = t.split(/\s+/)
    const reason = why.join(' ')
    const bad = (m: string) => out.errors.push(`line ${line}: ${m}`)
    if (!GHSA.test(id)) return bad(`"${id}" is not a GHSA id (GHSA-xxxx-xxxx-xxxx)`)
    if (!expires || !DAY.test(expires) || Number.isNaN(dayMs(expires))) return bad(`${id}: expiry must be YYYY-MM-DD`)
    if (why.length < 3) return bad(`${id}: say why waiting is safe (3+ words)`)
    // advisory ids are GHSA + lowercase; bun matches --ignore exactly
    const norm = `GHSA${id.slice(4).toLowerCase()}`
    if (seen.has(norm)) return bad(`${id}: listed twice`)
    seen.add(norm)
    if (dayMs(expires) - now > MAX_ACCEPT_DAYS * MS_DAY) return bad(`${id}: expiry is more than ${MAX_ACCEPT_DAYS} days out`)
    const e = { id: norm, expires, reason, line }
    ;(dayMs(expires) < now ? out.expired : out.active).push(e)
  })
  return out
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const today = args.find(a => a.startsWith('--today='))?.slice(8) ?? new Date().toISOString().slice(0, 10)
  const path = args.find(a => !a.startsWith('--')) ?? join(import.meta.dir, 'audit-allowlist.txt')
  let text = ''
  try { text = readFileSync(path, 'utf8') } catch (e: any) {
    if (e?.code !== 'ENOENT') { console.error(`audit-allowlist: cannot read ${path}: ${e?.message}`); process.exit(1) }
  }
  const { active, expired, errors } = parseAllowlist(text, today)
  for (const e of expired) console.error(`audit-allowlist: ${e.id} expired ${e.expires} — no longer ignored, re-review it (${e.reason})`)
  for (const e of active) console.error(`audit-allowlist: ignoring ${e.id} until ${e.expires} — ${e.reason}`)
  if (errors.length) {
    for (const m of errors) console.error(`audit-allowlist: ${m}`)
    process.exit(1)
  }
  process.stdout.write(active.map(e => `--ignore=${e.id}`).join(' '))
}
