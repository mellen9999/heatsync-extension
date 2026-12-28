/**
 * Real-site end-to-end hunt. Loads the built extension (dist/chrome, or E2E_EXT) into
 * chromium against live twitch, kick and youtube and runs scenarios built from the bug
 * classes that have shipped. Read-only on the platforms: no login, no sends.
 *
 *   bun run build.js chrome            # a plain (non-minified) build keeps the debug probes
 *   bun scripts/e2e/run.ts             # every scenario (s8 runs an hour: E2E_S8_MIN)
 *   bun scripts/e2e/run.ts --only s2   # one family: s2-twitch, s2-youtube, s2-kick
 *
 * Exit 1 on any finding that fails twice: the scenarios that had findings run once more and a
 * finding counts only if the same check fails again (confirm.ts). Artifacts (report.json,
 * screenshots) go to E2E_OUT.
 */
import { appendFileSync } from 'node:fs'
import { runConfirmed } from './confirm-run'
import { scrub } from './chat-scrub'
import { findings, knownHits, OUT, passes, passKeys, skips, writeReport } from './lib'
import { s1Tabs } from './s1-tabs'
import { s2Kick, s2Twitch, s2Youtube } from './s2-spa'
import { s3Sw } from './s3-sw'
import { s4Caps } from './s4-caps'
import { s5Kick, s5Outage } from './s5-outage'
import { s6Settings } from './s6-settings'
import { s7Host } from './s7-host'
import { s8Soak } from './s8-soak'
import { s9Firefox } from './s9-firefox'
import { s10Merged } from './s10-merged'
import { s11FirefoxTabs } from './s11-firefox-tabs'
import { s12Popout } from './s12-popout'
import { s13SettingsSweep } from './s13-settings-sweep'
import { s14FirefoxSettings } from './s14-firefox-settings'
import { s15SettingsUi } from './s15-settings-ui'
import { s16Channels } from './s16-channels'
import { s17MuteBlock } from './s17-mute-block'
import { s18Kick, s18Twitch, s18Youtube } from './s18-composer'
import { s19FirstRun } from './s19-first-run'
import { s20Scroll } from './s20-scroll'
import { s21Hide } from './s21-hide'
import { s22Keys } from './s22-keys'
import { s23RowMenu } from './s23-row-menu'
import { s24Native } from './s24-native'
import { s25Rows } from './s25-rows'
import { s26Upgrade } from './s26-upgrade'
import { s27Kick, s27Locale } from './s27-locale'
import { s28SettingsRest } from './s28-settings-rest'
import { s29Network } from './s29-network'
import { s30FirefoxPanel } from './s30-firefox-panel'
import { s31SignedOut } from './s31-signed-out'

const SCENARIOS: [string, () => Promise<unknown>][] = [
  ['s1-tabs', s1Tabs],
  ['s2-twitch', s2Twitch],
  ['s2-youtube', s2Youtube],
  ['s2-kick', s2Kick],
  ['s3-sw', s3Sw],
  ['s4-caps', s4Caps],
  ['s5-outage', s5Outage],
  ['s5-kick', s5Kick],
  ['s6-settings', s6Settings],
  ['s7-host', s7Host],
  ['s8-soak', s8Soak],
  ['s9-firefox', s9Firefox],
  ['s10-merged', s10Merged],
  ['s11-firefox-tabs', s11FirefoxTabs],
  ['s12-popout', s12Popout],
  ['s13-settings-sweep', s13SettingsSweep],
  ['s14-firefox-settings', s14FirefoxSettings],
  ['s15-settings-ui', s15SettingsUi],
  ['s16-channels', s16Channels],
  ['s17-mute-block', s17MuteBlock],
  ['s18-twitch', s18Twitch],
  ['s18-kick', s18Kick],
  ['s18-youtube', s18Youtube],
  ['s19-first-run', s19FirstRun],
  ['s20-scroll', s20Scroll],
  ['s21-hide', s21Hide],
  ['s22-keys', s22Keys],
  ['s23-row-menu', s23RowMenu],
  ['s24-native', s24Native],
  ['s25-rows', s25Rows],
  ['s26-upgrade', s26Upgrade],
  ['s27-locale', s27Locale],
  ['s27-kick', s27Kick],
  ['s28-settings-rest', s28SettingsRest],
  ['s29-network', s29Network],
  ['s30-firefox-panel', s30FirefoxPanel],
  ['s31-signed-out', s31SignedOut],
]

const args = process.argv.slice(2)
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : ''
// a family by its number: s2 is s2-twitch, s2-youtube and s2-kick; s1 is s1-tabs, never s10 or s11
const picked = SCENARIOS.filter(([id]) => !only || only.split(',').some((o) => id === o || id.startsWith(`${o}-`)))
if (!picked.length) {
  console.error(`no scenario matches "${only}" — have: ${SCENARIOS.map(([id]) => id).join(', ')}`)
  process.exit(2)
}

const startedAt = Date.now()
const ceilingMs = Number(process.env.E2E_CEILING_MIN || 120) * 60_000
const ceiling = setTimeout(() => {
  console.error('✗ e2e run exceeded its ceiling — aborting')
  writeReport({ aborted: true })
  process.exit(1)
}, ceilingMs)

// the job summary page (GitHub's own file; nothing off CI)
const summary = (line: string) => {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`)
}

// A finding counts only if the same check fails again on a second run of its scenario
// (confirm.ts). The scenarios that had none run once.
const outcome = await runConfirmed(picked, {
  findings,
  passKeys,
  passes,
  skips,
  log: (l) => console.log(l),
  summary,
  now: Date.now,
  ceilingAt: startedAt + ceilingMs,
})
clearTimeout(ceiling)
writeReport({ flakedOnce: outcome.flaked, failedOnlyOnRerun: outcome.fresh, reran: outcome.reran, skips })
console.log(
  `\n${findings.length ? '✗' : '✓'} e2e: ${passes.length} checks passed, ${findings.length} findings${outcome.flaked.length ? `, ${outcome.flaked.length} flaked once (not counted)` : ''}${knownHits.length ? `, ${knownHits.length} known (dated, not counted)` : ''} — ${OUT}`,
)
for (const f of findings) console.log(scrub(`  ✗ [${f.scenario}] ${f.what}`))
// a scenario with no busy room to read on is not green and not red: SKIPPED, with the reason, on the log, the
// job summary and a job annotation. The workflow's "shard skipped" step (keyed on this output) is what the
// release gate looks for, and the annotation is where it reads the reason (scripts/lib/release-gate.mjs)
if (skips.length) {
  console.log(`\n⊘ ${skips.length} scenario(s) SKIPPED, nothing was read on them:`)
  summary('### SKIPPED, not green')
  for (const k of skips) {
    console.log(`  ⊘ [${k.scenario}] ${k.reason}`)
    summary(`- skipped [${k.scenario}]: ${k.reason}`)
  }
  const said = skips.map((k) => `[${k.scenario}] ${k.reason}`).join(' | ')
  console.log(`::warning title=e2e skipped::${scrub(said).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`)
}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `skipped=${skips.length}\n`)
for (const k of knownHits) summary(scrub(`- known until ${k.until} (not counted): [${k.scenario}] ${k.what}`))
if (outcome.reran.length) summary(`e2e: ${findings.length} counted, ${outcome.flaked.length} flaked once, reran ${outcome.reran.join(', ')}`)
process.exit(findings.length ? 1 : 0)
