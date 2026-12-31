/**
 * The firefox twin of render-title-emotes.ts: in real Firefox (the MV2 add-on, built to dist/firefox) a went-live
 * row draws its title with the streamer's own emotes. The checks are scripts/render/title-emotes.ts.
 *
 *   bun run build.js firefox --minify --no-test && bun scripts/render-title-emotes-firefox.ts
 *
 * Opt-in like render-firefox.ts (firefox, geckodriver, openssl and certutil).
 */
import { startSession } from './e2e/s30-driver'
import { haveCertTools, startFixtureWeb } from './lib/ff-web'
import { assertFirefoxBuilt, FF_EXT_DIR } from './lib/firefox'
import { titleEmoteChecks, titleMentionChecks } from './render/title-emotes'
import { titleSets } from './render/title-emotes-sets'

const CH = 'probechan'
const STREAMERS: [string, string] = ['streamerx', 'streamery']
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
  console.error('✗ firefox title emote run exceeded 6 min: killed')
  process.exit(124)
}, 6 * 60_000)
deadline.unref()

const web = startFixtureWeb({ roomEmotes: (room: string) => titleSets(room, CH) })
const s = await startSession(EXT, { profile: web.profile, prefs: web.prefs })
try {
  await s.store({
    heatsync_multichat: { channels: [{ id: CH, twitch: CH, kick: '', youtube: '' }] },
    user_info: { username: 'probeuser' },
  })
  await s.main.goto('https://www.twitch.tv/__prime')
  await s.main.goto(`https://www.twitch.tv/${CH}`)
  for (let i = 0; i < 120 && !(await s.main.evaluate(() => !!document.getElementById('hs-mc-messages')).catch(() => false)); i++)
    await new Promise((r) => setTimeout(r, 500))
  await new Promise((r) => setTimeout(r, 3000))

  let n = 0
  const driver: Parameters<typeof titleMentionChecks>[0] = {
    evaluate: (fn, arg) => s.main.evaluate(fn as any, arg),
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
    goLive: (ch, title, game) =>
      s.ext<number>(
        `const tabs = (await browser.tabs.query({})).filter((t) => (t.url || '').includes('twitch.tv/' + a.home))
         for (const t of tabs) await browser.tabs.sendMessage(t.id, { type: 'follow_stream_event', eventType: 'stream:online', channel: a.ch, platform: 'twitch', game: a.game, title: a.title, fresh: true }).catch(() => {})
         return tabs.length`,
        { home: CH, ch, game, title },
      ),
    line: (text) => {
      n++
      web.push(
        `@badges=;color=#00FF00;display-name=Chatter;id=m${n};room-id=1;tmi-sent-ts=${Date.now()};user-id=100 :chatter!chatter@chatter.tmi.twitch.tv PRIVMSG #${CH} :${text}\r\n`,
      )
    },
    check,
    home: CH,
    streamers: STREAMERS,
    goSwitch: (ch: string, game: string, prevGame: string) =>
      s.ext<number>(
        `const tabs = (await browser.tabs.query({})).filter((t) => (t.url || '').includes('twitch.tv/' + a.home))
         for (const t of tabs) await browser.tabs.sendMessage(t.id, { type: 'follow_stream_event', eventType: 'stream:update', channel: a.ch, platform: 'twitch', game: a.game, prevGame: a.prevGame, fresh: true }).catch(() => {})
         return tabs.length`,
        { home: CH, ch, game, prevGame },
      ),
  }
  await titleEmoteChecks(driver)
  await titleMentionChecks(driver)
  const errs = await s.ff.addonErrors()
  check(!errs.length, `firefox: the add-on logged no errors ${JSON.stringify(errs.slice(0, 2))}`)
} finally {
  await s.close()
  web.stop()
}
if (failures.length) {
  console.error(`\n✗ ${failures.length} firefox title emote check(s) failed`)
  process.exit(1)
}
console.log('\n✓ firefox title emote checks done')
process.exit(0)
