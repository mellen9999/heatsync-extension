/**
 * The firefox twin of render-yt-not-live-row.ts: in real Firefox (the MV2 add-on, built to dist/firefox) the youtube
 * not-live line is a row of the message list that scrolls up and off with the lines after it. The checks are
 * scripts/render/yt-not-live-row.ts.
 *
 *   bun run build.js firefox --minify --no-test && bun scripts/render-yt-not-live-row-firefox.ts
 *
 * Opt-in like render-firefox.ts (firefox, geckodriver, openssl and certutil).
 */
import { startSession } from './e2e/s30-driver'
import { haveCertTools, startFixtureWeb } from './lib/ff-web'
import { assertFirefoxBuilt, FF_EXT_DIR } from './lib/firefox'
import { notLiveRowChecks } from './render/yt-not-live-row'

const CH = 'probechan'
const CH2 = 'sidechan'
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
  console.error('✗ firefox not-live row run exceeded 6 min: killed')
  process.exit(124)
}, 6 * 60_000)
deadline.unref()

const web = startFixtureWeb()
const s = await startSession(EXT, { profile: web.profile, prefs: web.prefs })
try {
  await s.store({
    heatsync_multichat: { channels: [
        { id: CH, twitch: CH, kick: '', youtube: '@sidehandle' },
        { id: CH2, twitch: CH2, kick: '', youtube: '@otherhandle' },
      ] },
    user_info: { username: 'probeuser' },
  })
  await s.main.goto('https://www.twitch.tv/__prime')
  await s.main.goto(`https://www.twitch.tv/${CH}`)
  const panelUp = async () => {
    for (let i = 0; i < 120 && !(await s.main.evaluate(() => !!document.getElementById('hs-mc-messages')).catch(() => false)); i++)
      await new Promise((r) => setTimeout(r, 500))
    await new Promise((r) => setTimeout(r, 3000))
  }
  await panelUp()

  let n = 0
  await notLiveRowChecks(
    {
      evaluate: (fn, arg) => s.main.evaluate(fn as any, arg),
      wait: (ms) => new Promise((r) => setTimeout(r, ms)),
      line: (ch) => {
        n++
        web.push(
          `@badges=;color=#00FF00;display-name=Chatter${n % 7};id=m${n};room-id=1;tmi-sent-ts=${Date.now()};user-id=${100 + (n % 7)} :chatter${n % 7}!chatter${n % 7}@chatter${n % 7}.tmi.twitch.tv PRIVMSG #${ch} :line number ${n}\r\n`,
        )
      },
      // the way the add-on's background hands youtube's answer to the page
      notLive: (ch) =>
        s.ext<number>(
          `const tabs = (await browser.tabs.query({})).filter((t) => (t.url || '').includes('twitch.tv/' + a))
           for (const t of tabs) await browser.tabs.sendMessage(t.id, { type: 'youtube_status', channelId: a, status: 'not-live' }).catch(() => {})
           return tabs.length`,
          ch,
        ),
      check,
      note: (m) => failures.push(m),
      channels: [CH, CH2],
      open: async (ch) => {
        await s.main.goto(`https://www.twitch.tv/${ch}`)
        await panelUp()
      },
    },
    () => n,
  )
  const errs = await s.ff.addonErrors()
  check(!errs.length, `firefox: the add-on logged no errors ${JSON.stringify(errs.slice(0, 2))}`)
} finally {
  await s.close()
  web.stop()
}
if (failures.length) {
  console.error(`\n✗ ${failures.length} firefox not-live row check(s) failed`)
  process.exit(1)
}
console.log('\n✓ firefox not-live row checks done')
process.exit(0)
