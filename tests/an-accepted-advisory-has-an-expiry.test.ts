import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'bun:test'
import { MAX_ACCEPT_DAYS, parseAllowlist } from '../scripts/audit-ignore-args'

// Guards the accepted-advisory list the supply-chain jobs read
// (scripts/audit-allowlist.txt -> scripts/audit-high.sh -> `bun audit --ignore`).
// The failure to catch is an allowlist that fails OPEN: a typo that is silently
// skipped, an entry that never expires, or a bun audit call that forgot the
// flags and so ignores nothing while the file looks like it works.

const TODAY = '2026-11-08'
const ID = 'GHSA-r6q2-hw4h-h46w'
const line = (id: string, exp: string, why = 'dev only no prod path') => `${id} ${exp} ${why}`

describe('parseAllowlist', () => {
  it('accepts a dated entry with a reason, skipping comments and blanks', () => {
    const r = parseAllowlist(`# note\n\n${line(ID, '2026-12-31')}\n`, TODAY)
    expect(r.errors).toEqual([])
    expect(r.active.map(e => e.id)).toEqual([ID])
  })

  it('stops ignoring an entry the day after it expires, and says so', () => {
    expect(parseAllowlist(line(ID, '2026-11-08'), TODAY).active).toHaveLength(1)
    const r = parseAllowlist(line(ID, '2026-11-07'), TODAY)
    expect(r.active).toEqual([])
    expect(r.expired.map(e => e.id)).toEqual([ID])
  })

  it('fails loud on anything it cannot read, never skips it', () => {
    for (const bad of [
      line('lodash', '2026-12-31'), // a package name would hide every future advisory on it
      line('GHSA-1234', '2026-12-31'),
      `${ID} soon dev only no prod path`,
      `${ID} 2026-12-31`, // no reason
      `${ID} 2026-12-31 because`, // not a reason
      `${ID}`,
    ]) {
      const r = parseAllowlist(bad, TODAY)
      expect(r.errors).toHaveLength(1)
      expect(r.active).toEqual([])
    }
  })

  it('refuses an expiry past the cap and a repeated id', () => {
    const edge = new Date(Date.parse(`${TODAY}T00:00:00Z`) + MAX_ACCEPT_DAYS * 86_400_000).toISOString().slice(0, 10)
    const past = new Date(Date.parse(`${TODAY}T00:00:00Z`) + (MAX_ACCEPT_DAYS + 1) * 86_400_000).toISOString().slice(0, 10)
    expect(parseAllowlist(line(ID, edge), TODAY).errors).toEqual([])
    expect(parseAllowlist(line(ID, past), TODAY).errors).toHaveLength(1)
    expect(parseAllowlist(`${line(ID, '2026-12-01')}\n${line(ID.toLowerCase(), '2026-12-02')}`, TODAY).errors).toHaveLength(1)
  })

  it('normalises casing to what bun matches (GHSA upper, rest lower)', () => {
    const r = parseAllowlist(line('ghsa-R6Q2-HW4H-H46W', '2026-12-31'), TODAY)
    expect(r.active[0].id).toBe(ID)
  })
})

describe('audit-ignore-args cli', () => {
  const run = (text: string | null, today = TODAY) => {
    const dir = mkdtempSync(join(tmpdir(), 'audit-allow-'))
    const file = join(dir, 'allow.txt')
    if (text !== null) writeFileSync(file, text)
    return spawnSync('bun', ['scripts/audit-ignore-args.ts', file, `--today=${today}`], { encoding: 'utf8' })
  }

  it('prints only --ignore flags on stdout', () => {
    const r = run(`${line(ID, '2026-12-31')}\n${line('GHSA-23hp-3jrh-7fpw', '2026-12-31')}\n`)
    expect(r.status).toBe(0)
    expect(r.stdout).toBe(`--ignore=${ID} --ignore=GHSA-23hp-3jrh-7fpw`)
  })

  it('prints nothing for a missing or empty file, and for an expired entry', () => {
    expect(run(null).stdout).toBe('')
    expect(run('# nothing accepted\n').stdout).toBe('')
    const r = run(line(ID, '2026-01-01'))
    expect(r.stdout).toBe('')
    expect(r.stderr).toContain('expired')
  })

  it('exits 1 on a malformed line', () => {
    expect(run('not-an-advisory 2026-12-31 dev only thing').status).toBe(1)
  })

  it('the committed allowlist parses clean', () => {
    const text = readFileSync('scripts/audit-allowlist.txt', 'utf8')
    expect(parseAllowlist(text, new Date().toISOString().slice(0, 10)).errors).toEqual([])
  })
})

describe('audit-high.sh', () => {
  const src = readFileSync('scripts/audit-high.sh', 'utf8')

  it('hands the allowlist to the bun audit call that gates', () => {
    expect(src).toMatch(/bun audit "\$\{ignore\[@\]\}" --audit-level=high/)
  })

  it('stops the run when the allowlist is malformed instead of auditing without it', () => {
    expect(src).toMatch(/ignore_flags=\$\(bun scripts\/audit-ignore-args\.ts\) \|\| \{[\s\S]*?exit 1/)
  })
})
