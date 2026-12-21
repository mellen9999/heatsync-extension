/**
 * The nightly's page, in words. A red nightly used to ring with "nightly-heap FAILED" and a run id;
 * the night of 12-17 had `panel 340x0` four times and `panel gone` ninety times in its log and the
 * page said none of it. Each e2e-live shard now uploads a slim report (slim() below); this folds them into the
 * `reason` the ops intake already takes (300 characters): findings grouped by host, the shape of
 * each named (not a raw check name), how many of how many, and which hosts are fine.
 *
 *   bun scripts/e2e/page-words.ts <dir of downloaded reports> [--needs <json of the needs context>]
 *
 * Prints the reason; writes it to $GITHUB_OUTPUT as `reason`. Pure `wordsOf` is what the test reads.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export type Report = {
  findings?: { scenario: string; what?: string; check?: string; host?: string; shape?: string }[]
  passes?: string[]
}

const HOSTS = ['kick', 'twitch', 'youtube'] as const
type Host = (typeof HOSTS)[number] | 'other'
/** a shard on trial shows its own red and does not fail the night: its findings are not the night's */
const TRIAL = new Set(['reader'])
export const REASON_MAX = 300

const hostIn = (s: string): Host | null => {
  const m = /\b(kick|twitch|youtube|yt)\b/i.exec(s)
  if (!m) return null
  return m[1].toLowerCase() === 'yt' ? 'youtube' : (m[1].toLowerCase() as Host)
}
const scnOf = (s: string) => /^(s\d+(?:-[a-z]+)?)/.exec(s)?.[1] ?? s.split(/\s/)[0]

/** what kind of trouble a finding is, in words a person recognises: never a raw check name */
export function shapeOf(text: string): string {
  const size = /\bpanel (\d+x\d+)( off screen| too small)?/.exec(text) ?? /panel too small to use \((\d+x\d+)\)/.exec(text)
  if (size) return `panel ${size[1]}${size[2] ?? ' too small'}`
  if (/panel not on screen/.test(text)) return 'panel off screen'
  if (/panel gone/.test(text)) return 'panel gone'
  if (/panel never mounted|panel is not up|not up on a live page/.test(text)) return 'panel not up'
  if (/squeezes the panel/.test(text)) return 'browse page squeezes the panel'
  if (/browse reached in-page.*(shows the panel|reserves a column)/.test(text)) return 'browse page shows the panel'
  if (/covers \d+px² of the video/.test(text)) return 'panel over the video'
  if (/click: Timeout|threw: click/.test(text)) return 'click timeout'
  if (/crashed|scenario crashed/.test(text)) return 'crashed'
  if (/contrast/.test(text)) return 'low contrast'
  return 'other'
}

type Cell = { host: Host; scn: string; shape: string; bad: number }

/** N of N: the findings of one host in one scenario, over those and the checks that held there */
export function wordsOf(reports: Report[], failedJobs: string[] = []): string {
  const bad = new Map<string, Cell>()
  const total = new Map<string, number>()
  const seen = new Set<Host>()
  for (const r of reports) {
    for (const p of r.passes ?? []) {
      const [scn, ...rest] = p.split(': ')
      const host = hostIn(rest.join(': ')) ?? hostIn(scn) ?? 'other'
      seen.add(host)
      const k = `${host}|${scnOf(scn)}`
      total.set(k, (total.get(k) ?? 0) + 1)
    }
    for (const f of r.findings ?? []) {
      const text = `${f.check ?? ''} ${f.what ?? ''}`
      const host = (f.host as Host | undefined) ?? hostIn(text) ?? hostIn(f.scenario) ?? 'other'
      const scn = scnOf(f.scenario)
      const shape = f.shape ?? shapeOf(text)
      const k = `${host}|${scn}|${shape}`
      const c = bad.get(k) ?? { host, scn, shape, bad: 0 }
      c.bad++
      bad.set(k, c)
      total.set(`${host}|${scn}`, (total.get(`${host}|${scn}`) ?? 0) + 1)
    }
  }
  const redHosts = new Set([...bad.values()].map((c) => c.host))
  const parts: string[] = []
  for (const host of [...HOSTS, 'other'] as Host[]) {
    if (!redHosts.has(host)) continue
    const cells = [...bad.values()].filter((c) => c.host === host).sort((a, b) => b.bad - a.bad)
    const said = cells.slice(0, 3).map((c) => `${c.shape} ${c.bad}/${total.get(`${c.host}|${c.scn}`)} (${c.scn})`)
    if (cells.length > 3) said.push(`+${cells.length - 3} more`)
    parts.push(`${host}: ${said.join(', ')}`)
  }
  const fine = HOSTS.filter((h) => seen.has(h) && !redHosts.has(h))
  const e2e = parts.length ? `${parts.join('; ')}${fine.length ? `; ${fine.join(' + ')} ok` : ''}` : ''
  const others = failedJobs.filter((j) => j !== 'e2e-live')
  const lead = others.length ? `${others.join(', ')} red` : ''
  const out = [lead, e2e || (failedJobs.includes('e2e-live') ? 'e2e-live red, no finding in any report' : '')].filter(Boolean).join('; ')
  return out.length <= REASON_MAX ? out : `${out.slice(0, REASON_MAX - 1).replace(/\s\S*$/, '')}…`
}

/**
 * What leaves the job: the page only needs which scenario, which host, what shape of trouble, and
 * how many checks held, so that is all that is kept. The raw report carries whatever a check said
 * about the page it was on (a name, a line of chat); the artifact of a public repo is open to anyone
 * signed in to github. No check text, no value, no url goes into the slim one.
 */
export function slim(r: Report): Report {
  const hostOf = (s: string): Host => hostIn(s) ?? 'other'
  return {
    passes: (r.passes ?? []).map((p) => {
      const [scn, ...rest] = p.split(': ')
      return `${scnOf(scn)}: ${hostIn(rest.join(': ')) ?? hostOf(scn)}`
    }),
    findings: (r.findings ?? []).map((f) => {
      const text = `${f.check ?? ''} ${f.what ?? ''}`
      return { scenario: scnOf(f.scenario), host: hostIn(text) ?? hostOf(f.scenario), shape: shapeOf(text) }
    }),
  }
}

/** the jobs that did not go green, from the `needs` context (job id → { result }) */
export function failedJobsOf(needs: Record<string, { result?: string }>): string[] {
  return Object.entries(needs)
    .filter(([, v]) => v?.result === 'failure' || v?.result === 'cancelled')
    .map(([k]) => k)
}

if (import.meta.main && process.argv[2] === '--slim') {
  const [from, to] = process.argv.slice(3)
  if (!from || !to) {
    console.error('usage: bun scripts/e2e/page-words.ts --slim <report.json> <slim.json>')
    process.exit(2)
  }
  writeFileSync(to, JSON.stringify(slim(JSON.parse(readFileSync(from, 'utf8')))))
} else if (import.meta.main) {
  const dir = process.argv[2]
  if (!dir) {
    console.error('usage: bun scripts/e2e/page-words.ts <reports dir> [--needs <json>]')
    process.exit(2)
  }
  const needsRaw = process.argv.includes('--needs') ? process.argv[process.argv.indexOf('--needs') + 1] : ''
  let failed: string[] = []
  try {
    failed = needsRaw ? failedJobsOf(JSON.parse(needsRaw)) : []
  } catch {
    // an unreadable needs context is no reason to lose the findings
  }
  const reports: Report[] = []
  for (const d of existsSync(dir) ? readdirSync(dir) : []) {
    const shard = d.replace(/^e2e-report-/, '')
    const f = [join(dir, d, 'report-slim.json'), join(dir, d, 'report.json')].find(existsSync)
    if (TRIAL.has(shard) || !f) continue
    try {
      reports.push(JSON.parse(readFileSync(f, 'utf8')))
    } catch {
      // a shard whose report did not parse says nothing; the page still carries the others
    }
  }
  const reason = wordsOf(reports, failed).replace(/[\r\n]+/g, ' ')
  console.log(reason)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `reason=${reason}\n`)
}
