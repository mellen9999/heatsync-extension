/**
 * A tab keeps its box in every state, asserted in a real browser.
 *
 *   bun run test:tabbox
 *
 * Loads the BUILT extension on a twitch fixture with two channels, then puts one
 * channel tab and the built-in mentions tab through every state a tab has (plain,
 * unread, mention red, whisper cyan, stream event, active, tab-mode cursor, hovered,
 * context menu open, cleared) and measures the tab's width and height each time.
 * They must all be the one plain box, to the hundredth of a pixel: bold, a fill, an
 * outline or a count may change how a tab reads but never how much room it takes
 * (12-28: right-clicking the red mentions tab to clear it shrank it by a few px,
 * because its unread label was bold and the cleared one is not).
 *
 * The tab bar is the one multichat bar the overlay draws for every host; the merged
 * tab and a channel tab are the same element with different data-tab. Run for the
 * bar at the top, and with the bar down the left and right side, where a tab is
 * stretched to the column and only its height can move.
 */
import { rmSync } from 'node:fs'
import { assertBuilt, launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const BODY =
  '<div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div>'

let failed = 0
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`)
}

// every class set a tab can wear, and how the box is asked to look then
const CLASS_STATES: Array<[string, string[]]> = [
  ['plain', []],
  ['unread', ['has-new']],
  ['mention red', ['has-new', 'has-mentions']],
  ['mention red alone', ['has-mentions']],
  ['whisper cyan', ['has-new', 'has-whispers']],
  ['stream event', ['has-new', 'has-stream-event']],
  ['active', ['active']],
  ['active + unread', ['active', 'has-new']],
  ['tab-mode cursor', ['hs-mc-tab-cursor']],
]

const irc = startMockIrc()
if (!irc) throw new Error('no openssl, no mock irc')
const prof = mkTmp('hs-tabbox-')
assertBuilt()
const c = await launchWithExtension(prof, [
  '--window-size=1500,900',
  `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
  '--ignore-certificate-errors',
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
])
try {
  await c.route('**/*', (r: any) => (r.request().url().startsWith('chrome-extension:') ? r.continue() : r.abort()))
  await c.route('https://www.twitch.tv/**', (r: any) =>
    r.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><html><head><title>fixture</title></head><body style="margin:0">${BODY}</body></html>`,
    }),
  )
  await c.addCookies([
    { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
    { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
  ])
  let sw = c.serviceWorkers()[0]
  if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 30_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  if (!id) throw new Error('no extension id')
  const seed = await c.newPage()
  await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
  await seed.evaluate(async () => {
    // @ts-ignore
    await chrome.storage.local.set({
      heatsync_multichat: {
        channels: [
          { id: 'probechan', twitch: 'probechan', kick: '', youtube: '' },
          { id: 'otherchan', twitch: 'otherchan', kick: '', youtube: '' },
        ],
      },
      user_info: { username: 'probeuser' },
    })
  })
  await seed.close()

  const p = await c.newPage()
  await p.setViewportSize({ width: 1500, height: 900 })
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('#hs-mc-input', { timeout: 40_000 })
  await p.waitForTimeout(2500)

  const box = (tab: string) =>
    p.evaluate((t: string) => {
      const r = document.querySelector(`#hs-mc-tabbar .hs-mc-tab[data-tab="${t}"]`)?.getBoundingClientRect()
      return r ? { w: +r.width.toFixed(2), h: +r.height.toFixed(2) } : null
    }, tab)
  const setClasses = (tab: string, classes: string[]) =>
    p.evaluate(
      ([t, cl]: [string, string[]]) => {
        const el = document.querySelector(`#hs-mc-tabbar .hs-mc-tab[data-tab="${t}"]`)!
        el.classList.remove('has-new', 'has-mentions', 'has-whispers', 'has-stream-event', 'active', 'hs-mc-tab-cursor')
        for (const k of cl) el.classList.add(k)
      },
      [tab, classes] as [string, string[]],
    )
  const park = () => p.mouse.move(700, 600)

  const tabs = ['otherchan', 'mentions']
  for (const side of ['top', 'left', 'right'] as const) {
    await p.evaluate((s: string) => {
      document.body.classList.remove('hs-tabs-top', 'hs-tabs-bottom', 'hs-tabs-left', 'hs-tabs-right')
      document.body.classList.add(`hs-tabs-${s}`)
    }, side)
    await p.waitForTimeout(400)
    for (const tab of tabs) {
      await park()
      await setClasses(tab, [])
      const plain = await box(tab)
      if (!plain) {
        check(`${side}: ${tab} tab is on the bar`, false, 'missing')
        continue
      }
      const same = (name: string, got: { w: number; h: number } | null) =>
        check(`${side}: ${tab} ${name} keeps the plain box ${plain.w}x${plain.h}`, !!got && got.w === plain.w && got.h === plain.h, `got ${got?.w}x${got?.h}`)

      for (const [name, classes] of CLASS_STATES) {
        await setClasses(tab, classes)
        same(name, await box(tab))
      }

      // hovered, on a plain tab and on an unread one
      for (const [name, classes] of [['hovered', []], ['hovered + unread', ['has-new']]] as Array<[string, string[]]>) {
        await setClasses(tab, classes)
        const r = await p.evaluate((t: string) => {
          const b = document.querySelector(`#hs-mc-tabbar .hs-mc-tab[data-tab="${t}"]`)!.getBoundingClientRect()
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
        }, tab)
        await p.mouse.move(r.x, r.y)
        await p.waitForTimeout(80)
        same(name, await box(tab))
        await park()
      }

      // the real right-click on a red tab: it clears the red and, on a reserved tab, the unread too
      await setClasses(tab, ['has-new', 'has-mentions'])
      const red = await box(tab)
      const at = await p.evaluate((t: string) => {
        const b = document.querySelector(`#hs-mc-tabbar .hs-mc-tab[data-tab="${t}"]`)!.getBoundingClientRect()
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
      }, tab)
      await p.mouse.click(at.x, at.y, { button: 'right' })
      await p.waitForTimeout(250)
      const cleared = await box(tab)
      check(`${side}: ${tab} right-click clearing the red keeps the box`, !!red && !!cleared && red.w === cleared.w && red.h === cleared.h, `red ${red?.w}x${red?.h} cleared ${cleared?.w}x${cleared?.h}`)
      same('after the clear', cleared)

      // the context menu open on a plain tab
      await setClasses(tab, [])
      await p.mouse.click(at.x, at.y, { button: 'right' })
      await p.waitForTimeout(250)
      same('menu open', await box(tab))
      await p.keyboard.press('Escape')
      await park()
    }
  }
} finally {
  irc.stop()
  await Promise.race([c.close(), new Promise((r) => setTimeout(r, 15_000))]).catch(() => {})
  rmSync(prof, { recursive: true, force: true })
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall tab box checks passed')
process.exit(failed ? 1 : 0)
