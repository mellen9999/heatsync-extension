/**
 * The firefox twin of render-zebra-rows.ts: in real Firefox (the MV2 add-on, built to dist/firefox) the lines of a tab
 * are gray and plain in turn with zebra on. The checks are scripts/render/zebra-rows.ts.
 *
 *   bun run build.js firefox --minify --no-test && bun scripts/render-zebra-rows-firefox.ts
 *
 * Opt-in like render-firefox.ts (firefox, geckodriver, openssl and certutil).
 */
import { KEY, startSession } from './e2e/s30-driver'
import { haveCertTools, startFixtureWeb } from './lib/ff-web'
import { assertFirefoxBuilt, FF_EXT_DIR } from './lib/firefox'
import { zebraRowChecks } from './render/zebra-rows'

const CH = 'probechan'
const CH2 = 'sidechan'
const CH3 = 'histchan'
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
  console.error('✗ firefox zebra row run exceeded 6 min: killed')
  process.exit(124)
}, 6 * 60_000)
deadline.unref()

let backlog: string[] | null = null
const web = startFixtureWeb({ recent: (room) => (backlog ?? []).filter((l) => l.includes(` #${room} :`)) })
const s = await startSession(EXT, { profile: web.profile, prefs: web.prefs })
try {
  await s.store({
    heatsync_multichat: { channels: [
        { id: CH, twitch: CH, kick: '', youtube: '@sidehandle' },
        { id: CH2, twitch: CH2, kick: '', youtube: '@otherhandle' },
        { id: CH3, twitch: CH3, kick: '', youtube: '@thirdhandle' },
      ] },
    user_info: { username: 'probeuser' },
  })
  // the stripe is off by default; the guard keeps the once-only migration from turning it off
  await s.ext(`const cur = (await browser.storage.sync.get('ui_settings')).ui_settings || {}
    await browser.storage.sync.set({ ui_settings: { ...cur, zebra: true, zebraOff_v1: true } })
    return 1`)
  await s.main.goto('https://www.twitch.tv/__prime')
  await s.main.goto(`https://www.twitch.tv/${CH}`)
  const panelUp = async () => {
    for (let i = 0; i < 120 && !(await s.main.evaluate(() => !!document.getElementById('hs-mc-messages')).catch(() => false)); i++)
      await new Promise((r) => setTimeout(r, 500))
    await new Promise((r) => setTimeout(r, 3000))
  }
  await panelUp()

  await zebraRowChecks({
    evaluate: (fn, arg) => s.main.evaluate(fn as any, arg),
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
    irc: (raw) => web.push(raw),
    // the way the add-on's background hands youtube's answer to the page
    ytStatus: (ch, status) =>
      s.ext<number>(
        `const tabs = (await browser.tabs.query({})).filter((t) => (t.url || '').includes('twitch.tv/' + a[0]))
         for (const t of tabs) await browser.tabs.sendMessage(t.id, { type: 'youtube_status', channelId: a[0], status: a[1] }).catch(() => {})
         return tabs.length`,
        [ch, status],
      ),
    send: async (text) => {
      await s.main.type(text)
      await s.main.keys('#hs-mc-input', KEY.enter)
      await new Promise((r) => setTimeout(r, 600))
    },
    backlog: (l) => {
      backlog = l
    },
    check,
    note: (m) => failures.push(m),
    channels: [CH, CH2, CH3],
    open: async (ch) => {
      await s.main.goto(`https://www.twitch.tv/${ch}`)
      await panelUp()
    },
  })
  const errs = await s.ff.addonErrors()
  check(!errs.length, `firefox: the add-on logged no errors ${JSON.stringify(errs.slice(0, 2))}`)
} finally {
  await s.close()
  web.stop()
}
if (failures.length) {
  console.error(`\n✗ ${failures.length} firefox zebra row check(s) failed`)
  process.exit(1)
}
console.log('\n✓ firefox zebra row checks done')
process.exit(0)
