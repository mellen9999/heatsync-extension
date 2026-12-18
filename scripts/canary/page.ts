/**
 * The end of a canary run: fold what each host's leg wrote into one sentence, decide whether it
 * pages, and say it on the run's summary page.
 *
 *   bun scripts/canary/page.ts <dir of downloaded artifacts> [--prev <json>] [--prev-at <file>]
 *
 * <dir>/canary-<host>/canary.json is what a leg wrote (scripts/canary/host.ts). A leg that wrote
 * nothing is "canary did not run". <json> is the previous finished scheduled run's jobs
 * ([{name, conclusion}]): a host whose leg was red there too is the same red and does not page
 * again. <file> holds the previous run's start time (iso), empty when there was none: a committed
 * skeleton that turned older than 21 days since then pages once, even on a green run (the replay
 * test carries no date: it gates every push). Writes `page` (true / false) and `reason` (the sentence, ≤300 chars) to $GITHUB_OUTPUT.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Host } from './landmarks'
import { daysSince, type Outcome, pageable, reasonOf, STALE_DAYS, sentence, staleCrossed, staleReason } from './verdict'

const HOSTS: Host[] = ['kick', 'twitch', 'youtube']

/** what one leg wrote, or "missing" */
export function readLeg(dir: string, host: Host): Outcome {
  const f = join(dir, `canary-${host}`, 'canary.json')
  if (!existsSync(f)) return { host, status: 'missing' }
  try {
    const o = (JSON.parse(readFileSync(f, 'utf8')).hosts as Outcome[]).find((x) => x.host === host)
    return o ?? { host, status: 'missing' }
  } catch {
    return { host, status: 'missing' }
  }
}

/** the previous run's leg conclusions by host: `canary (kick)` → kick */
export function prevByHost(jobs: { name: string; conclusion: string | null }[]): Partial<Record<Host, string>> {
  const out: Partial<Record<Host, string>> = {}
  for (const j of jobs) {
    const h = HOSTS.find((x) => j.name === `canary (${x})`)
    if (h && j.conclusion) out[h] = j.conclusion
  }
  return out
}

/** the day each committed skeleton was taken, by host */
export function takenOf(dir: string): Partial<Record<Host, string>> {
  const out: Partial<Record<Host, string>> = {}
  for (const h of HOSTS) {
    try {
      out[h] = JSON.parse(readFileSync(join(dir, `${h}.skeleton.json`), 'utf8')).taken
    } catch {}
  }
  return out
}

if (import.meta.main) {
  const dir = process.argv[2]
  if (!dir) {
    console.error('usage: bun scripts/canary/page.ts <artifacts dir> [--prev <json>]')
    process.exit(2)
  }
  const prevFile = process.argv.includes('--prev') ? process.argv[process.argv.indexOf('--prev') + 1] : ''
  const prev = prevFile && existsSync(prevFile) ? prevByHost(JSON.parse(readFileSync(prevFile, 'utf8'))) : {}
  const outs = HOSTS.map((h) => readLeg(dir, h))
  const v = pageable(outs, prev)
  // how old each committed skeleton is: said every run, paged once when it crosses
  const now = Date.now()
  const taken = takenOf(new URL('../../tests/fixtures/host', import.meta.url).pathname)
  const atFile = process.argv.includes('--prev-at') ? process.argv[process.argv.indexOf('--prev-at') + 1] : ''
  const at = atFile && existsSync(atFile) ? Date.parse(readFileSync(atFile, 'utf8').trim()) : Number.NaN
  const crossed = staleCrossed(taken, now, Number.isNaN(at) ? null : at)
  const old = (Object.entries(taken) as [Host, string][]).filter(([, t]) => daysSince(t, now) > STALE_DAYS)
  const page = v.page || crossed.length > 0
  const reason = v.page ? reasonOf(outs) : crossed.length ? staleReason(crossed) : reasonOf(outs)
  console.log(`## host canary\n\n${sentence(outs)}\n`)
  if (v.repeats.length) console.log(`still red from the run before, not paged again: ${v.repeats.join(', ')}`)
  for (const [h, t] of old) console.log(`- warning: the ${h} skeleton is ${daysSince(t, now)} days old (taken ${t}): run bun scripts/canary/snapshot.ts and commit tests/fixtures/host/\n`)
  for (const [h, t] of old) console.log(`::warning::the ${h} skeleton is ${daysSince(t, now)} days old (taken ${t})`)
  console.log(v.red.length ? (v.page ? 'pages' : 'does not page (same red as the run before)') : crossed.length ? 'green, pages: a skeleton went stale' : 'green')
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `page=${page}\nreason=${reason.replace(/[\r\n]/g, ' ')}\n`)
  process.exit(v.red.length ? 1 : 0)
}
