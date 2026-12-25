/**
 * How long do the overlay's actions take, from the key or the click to the frame that shows the result?
 *
 *   bun run build.js chrome --minify && bun scripts/latency-ext.ts                       chromium, twitch + kick
 *   bun run build.js firefox --minify && bun scripts/latency-ext.ts --browser firefox     firefox, twitch + kick
 *   bun scripts/latency-ext.ts --platform kick --only resize-drag --reps 12
 *   bun scripts/latency-ext.ts --counts                                                   the per-push gate (counts only)
 *   bun scripts/latency-ext.ts --budget scripts/latency-budget.json                       the nightly (drift, never a release gate)
 *
 * The same actions on a twitch page and a kick page (the render rigs' fixtures, the real BUILT extension, three
 * rooms of a busy chat over a local socket; nothing leaves the machine): send a line, tab-complete an emote, open
 * the emote picker, open / switch / close a tab, switch channel, open whispers and the inbox, open a
 * user card and the row menu, scroll a long chat, and drag the chat resize bar. interaction-ext.ts says how much
 * main-thread work a hover or a keystroke costs; this says how long a person waits. See lib/latency-actions.ts.
 *
 * Two judgements, and they are different on purpose (a shared CI runner's clock is not the code's):
 *   --counts   the per-push gate. Only what belongs to the code: style recalcs and layouts an action cost (per
 *              frame, for a drag), nodes it changed, long tasks over 50ms. Each is the LEAST of the repetitions (load
 *              can only add work, never remove it) against scripts/latency-counts.json. Chromium only: firefox
 *              cannot be asked for its recalc counts.
 *   --budget   the nightly. Milliseconds, as the median of the repetitions, against the baseline recorded in
 *              scripts/latency-budget.json plus headroom. Over it is a drift: a warning on the run and a line in the
 *              job summary, exit 0. `--strict` makes it exit 1. A release never waits on this.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { install } from './lib/latency-driver'
import { ACTIONS, type Action, type Sample } from './lib/latency-actions'
import { type Platform, type Rig, startChromiumRig, startFirefoxRig } from './lib/latency-rig'
import { judgeCounts, judgeDrift, type Row, summarise } from './lib/latency-judge'

const arg = (name: string, dflt?: string) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 ? process.argv[i + 1] : dflt
}
const flag = (name: string) => process.argv.includes(`--${name}`)

const BROWSER = (arg('browser', 'chromium') as 'chromium' | 'firefox')
const PLATFORMS: Platform[] = arg('platform', 'both') === 'both' ? ['twitch', 'kick'] : [arg('platform') as Platform]
const COUNTS = flag('counts')
const REPS = Number(arg('reps', COUNTS ? '5' : '9'))
const CPU = Number(arg('cpu', '1'))
const ONLY = (arg('only') || '').split(',').filter(Boolean)
const JSON_OUT = arg('json')
const BUDGET = arg('budget')
const RECORD = arg('record')
const HERE = import.meta.dir

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const f = (n: number | undefined, w = 6) => (n === undefined || Number.isNaN(n) ? '-'.padStart(w) : n.toFixed(1).padStart(w))

async function measure(rig: Rig, actions: Action[]): Promise<Row[]> {
  const rows: Row[] = []
  await install(rig.driver)
  for (const a of actions) {
    const got: Sample[] = []
    // one throwaway first: the first run of anything pays for tier-up and a cold cache, and no person's second click does
    for (let n = -1; n < REPS; n++) {
      const tag = `lat${a.id.replace(/\W/g, '')}${n + 2}x`
      const s = await a.run({ d: rig.driver, platform: rig.platform, tag }).catch((e): Sample => ({ err: String(e?.message || e).slice(0, 160) }))
      if (n >= 0) got.push(s)
      await sleep(250)
    }
    const row = summarise(rig.driver.name, rig.platform, a, got)
    rows.push(row)
    const bad = got.filter((s) => s.err).length
    const line =
      a.kind === 'latency'
        ? `p50${f(row.p50)} p95${f(row.p95)} min${f(row.min)} max${f(row.max)} ms`
        : `frame gap p50${f(row.p50)} p95${f(row.p95)} max${f(row.max)} ms · over 33ms ${row.dropped ?? 0}/${row.frames ?? 0}`
    const work = [row.style !== undefined ? `style ${row.style} layout ${row.layout}` : '', `nodes ${row.mut ?? '-'}`, `long ${row.long ?? '-'}`].filter(Boolean).join(' · ')
    console.log(`${rig.platform.padEnd(6)} ${a.id.padEnd(15)} ${line}  | ${work}${row.releaseP50 !== undefined ? ` · release ${f(row.releaseP50).trim()}ms` : ''}${bad ? `  ! ${bad}/${got.length} failed: ${got.find((s) => s.err)?.err}` : ''}`)
  }
  return rows
}

const all: Row[] = []
for (const platform of PLATFORMS) {
  const rig = BROWSER === 'firefox' ? await startFirefoxRig(platform) : await startChromiumRig(platform, { cpu: CPU })
  try {
    console.log(`\n${rig.version} · ${platform} fixture · ${REPS} reps${CPU > 1 ? ` · cpu x${CPU}` : ''}`)
    const actions = ACTIONS.filter((a) => (!ONLY.length || ONLY.includes(a.id)) && (!a.platforms || a.platforms.includes(platform)))
    // tab-close needs the tab tab-open made; keep them in list order
    all.push(...(await measure(rig, actions)))
  } finally {
    await rig.close()
  }
}

if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(all, null, 2))
if (RECORD) {
  // a new baseline: the numbers this run measured, for a person to read and commit (scripts/latency-budget.json, latency-counts.json)
  writeFileSync(RECORD, JSON.stringify(all, null, 2))
  console.log(`\nwrote ${RECORD}`)
}

let failed = false
const summary: string[] = []
const failures = all.filter((r) => r.errs === r.reps)
for (const r of failures) {
  failed = true
  console.log(`✗ ${r.browser} ${r.platform} ${r.id}: every repetition failed: ${r.err}`)
}
if (COUNTS) {
  const limits = JSON.parse(readFileSync(join(HERE, 'latency-counts.json'), 'utf8'))
  const over = judgeCounts(all, limits)
  for (const o of over) console.log(`✗ ${o}`)
  if (over.length) failed = true
  else console.log(`✓ ${all.length} actions within their counts (style recalcs, layouts, nodes, long tasks)`)
}
if (BUDGET) {
  const budget = JSON.parse(readFileSync(BUDGET, 'utf8'))
  const { drift, lines } = judgeDrift(all, budget)
  summary.push(...lines)
  for (const d of drift) {
    console.log(`::warning title=latency drift::${d}`)
    console.log(`! drift: ${d}`)
  }
  if (!drift.length) console.log('✓ no action drifted past its baseline')
  if (drift.length && flag('strict')) failed = true
}
if (process.env.GITHUB_STEP_SUMMARY && summary.length) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join('\n')}\n`)
process.exit(failed ? 1 : 0)
