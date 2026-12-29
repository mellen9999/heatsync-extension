/**
 * In real Firefox (the MV2 add-on, built to dist/firefox): "/w <your own twitch name> hi" says plainly that twitch does
 * not let you whisper yourself, sends nothing, and leaves the line in the box. It was a toast naming three causes at once
 * (empty, blocked words, sent to yourself) after a round trip, or nothing readable at all.
 *
 *   bun run build.js firefox --minify --no-test && bun scripts/render-whisper-self-firefox.ts
 *
 * Opt-in like render-box-buttons-firefox.ts (firefox, geckodriver, openssl and certutil).
 */
import { KEY, startSession } from './e2e/s30-driver'
import { haveCertTools, startFixtureWeb } from './lib/ff-web'
import { assertFirefoxBuilt, FF_EXT_DIR } from './lib/firefox'

const CH = 'probechan'
const ME = 'probeuser'
const failures: string[] = []
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) failures.push(msg)
}
if (!process.env.FF_EXT_DIR) assertFirefoxBuilt()
const EXT = process.env.FF_EXT_DIR || FF_EXT_DIR
if (!haveCertTools()) {
  console.log("! SKIPPED: openssl and certutil (nss-tools) are needed for the fixture web's certificate")
  process.exit(0)
}
const deadline = setTimeout(() => {
  console.error('✗ firefox whisper-self run exceeded 6 min: killed')
  process.exit(124)
}, 6 * 60_000)
deadline.unref()

const web = startFixtureWeb()
const s = await startSession(EXT, { profile: web.profile, prefs: web.prefs })
try {
  await s.store({ heatsync_multichat: { channels: [{ id: CH, twitch: CH, kick: '', youtube: '' }] }, user_info: { username: ME } })
  await s.main.goto('https://www.twitch.tv/__prime')
  await s.main.goto(`https://www.twitch.tv/${CH}`)
  for (let i = 0; i < 120 && !(await s.main.evaluate(() => !!document.getElementById('hs-mc-input')).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 500))
  await s.main.type(`/w ${ME} hello there`)
  await s.main.keys('#hs-mc-input', KEY.enter)
  let toasts: string[] = []
  for (let i = 0; i < 20 && !toasts.some((x) => /yourself/.test(x)); i++) {
    await new Promise((r) => setTimeout(r, 250))
    toasts = await s.main.evaluate(() => [...document.querySelectorAll('[class*=toast]')].map((e) => e.textContent || ''))
  }
  check(toasts.some((x) => x.includes('twitch does not let you whisper yourself')), `the toast says twitch does not let you whisper yourself ${JSON.stringify(toasts.slice(0, 3))}`)
  const left = await s.main.evaluate(() => (document.getElementById('hs-mc-input') as HTMLElement).textContent)
  check(left === `/w ${ME} hello there`, `the line stays in the box (${JSON.stringify(left)})`)
  const errs = await s.ff.addonErrors()
  check(!errs.length, `firefox: the add-on logged no errors ${JSON.stringify(errs.slice(0, 2))}`)
} finally {
  await s.close()
  web.stop()
}
if (failures.length) {
  console.error(`\n✗ ${failures.length} firefox whisper-self check(s) failed`)
  process.exit(1)
}
console.log('\n✓ firefox whisper-self checks done')
process.exit(0)
