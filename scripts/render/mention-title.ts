import { rmSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { ONE_PX_PNG, PLATFORMS, closeContext, errors, fail, fixtureHtml, ok, until } from './lib'
import { mkTmp } from '../lib/tmp'

/**
 * A mention's tab-title flash hands the title back as the PAGE has it now.
 *
 * The flash used to take document.title when it started and write that back when the tab came into
 * focus. Twitch is a single-page app that sets the title itself (a channel change, a stream going live
 * or offline), so the flash wrote back the title it had seen then: a stale one, or the blank one twitch
 * has between two pages. What a source test cannot say, and this does against a real page with live
 * chat and a window that is really unfocused:
 *
 *  1. the title flashes "@name ← title" while the window is unfocused
 *  2. the page sets a new title mid-flash and focus returns: the title ends as the page's new one
 *  3. the page's title is blank when the mention lands and set a moment later: it ends as the set one,
 *     never blank
 *  4. the page changes the title between two ticks and focus returns before the next one: left alone
 */
const FLASH = /^@\S+ ← /

export async function mentionTitleCheck() {
  console.log('\n── a mention flash gives the title back as the page has it now ──')
  const irc = startMockIrc()
  if (!irc) {
    console.log('  ! SKIPPED — openssl not available, so there is no live chat to say a mention in.')
    console.log('    the title flash is going UNVERIFIED in this run.')
    return
  }

  const prof = mkTmp('hs-ext-menttitle-')
  const c = await launchWithExtension(prof, [
    '--window-size=1500,900',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ])
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route('https://api.frankerfacez.com/**', (r: any) => r.abort())
    await c.route('https://7tv.io/**', (r: any) => r.abort())
    await c.route('https://api.betterttv.net/**', (r: any) => r.abort())
    await c.route('https://cdn.heatsync.org/**', (r: any) =>
      r.fulfill({ status: 200, contentType: 'image/png', body: ONE_PX_PNG }),
    )
    await c.route(PLATFORMS[0].glob, (r: any) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }),
    )
    await c.addCookies([
      { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
    ])

    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the mention title check')

    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(async () => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
        user_info: { username: 'probeuser' },
      })
    })
    await seed.close()

    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`mention title: ${String(e).slice(0, 300)}`))
    await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
    await until(p, async () => irc.frames.some((f: string) => /JOIN #probechan/i.test(f)), 25_000)
    await p.waitForTimeout(500)

    // the window's own focus, as the page sees it: playwright keeps every page "focused" unless told not to
    const cdp = await c.newCDPSession(p)
    const focus = (on: boolean) => cdp.send('Emulation.setFocusEmulationEnabled', { enabled: on })
    const hasFocus = () => p.evaluate(() => document.hasFocus())
    const unfocus = async () => {
      await focus(false)
      // a headless window that never held the focus reads false at once; one that did is made to let go
      await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      if (await hasFocus()) {
        const other = await c.newPage()
        await other.bringToFront()
        await until(p, async () => !(await hasFocus()), 3000)
        return other
      }
      return null
    }
    const title = () => p.evaluate(() => document.title)
    // twitch's own write: the MAIN world, where the page's scripts live
    const pageSets = (t: string) => p.evaluate((t: string) => { document.title = t }, t)
    let n = 0
    const mention = (user: string) =>
      irc.push(
        `@display-name=${user};color=#00FF00;user-id=${200 + n};id=mt${++n} ` +
          `:${user.toLowerCase()}!u@u.tmi.twitch.tv PRIVMSG #probechan :@probeuser hello\r\n`,
      )
    const refocus = async (other: any) => {
      await other?.close()
      await p.bringToFront()
      await focus(true)
      await p.evaluate(() => window.dispatchEvent(new Event('focus')))
    }

    // ── 1+2: flashes while unfocused; the page's new title wins ────────────
    await pageSets('probechan - Twitch')
    let other = await unfocus()
    if (await hasFocus()) fail('the page still reads as focused, so no mention can be unfocused')
    mention('Alice')
    if (!(await until(p, async () => FLASH.test(await title()), 5000))) {
      fail(`an unfocused mention never flashed the title, got ${JSON.stringify(await title())}`)
    }
    ok('an unfocused mention flashes the title')
    await pageSets('probechan is live - Twitch')
    await p.waitForTimeout(2600) // two ticks on: both must give way to the page's title
    if (FLASH.test(await title()) && !(await title()).includes('probechan is live')) {
      fail(`the flash kept writing the old title after the page changed it: ${JSON.stringify(await title())}`)
    }
    await refocus(other)
    if (!(await until(p, async () => !FLASH.test(await title()), 3000))) fail(`the flash outlived the focus: ${JSON.stringify(await title())}`)
    if ((await title()) !== 'probechan is live - Twitch') {
      fail(`the title ended as ${JSON.stringify(await title())}, the page's own was "probechan is live - Twitch"`)
    }
    ok("the title ends as the page's new one, not the one the flash saw first")

    // ── 3: blank when the mention lands, set a moment later ────────────────
    await pageSets('')
    other = await unfocus()
    mention('Bob')
    await until(p, async () => /^@bob ← /i.test(await title()), 5000)
    await pageSets('offline - Twitch')
    await p.waitForTimeout(1400)
    await refocus(other)
    await p.waitForTimeout(300)
    if ((await title()) !== 'offline - Twitch') {
      fail(`the title ended as ${JSON.stringify(await title())}; the page set "offline - Twitch" while it was flashing over a blank one`)
    }
    ok('a title blank when the mention landed ends as the one the page set, never blank')

    // ── 4: changed between two ticks, focus back before the next ───────────
    other = await unfocus()
    mention('Carol')
    await until(p, async () => FLASH.test(await title()), 5000)
    await pageSets('a third title - Twitch')
    await refocus(other)
    await p.waitForTimeout(300)
    if ((await title()) !== 'a third title - Twitch') {
      fail(`the title ended as ${JSON.stringify(await title())}, the page's own was "a third title - Twitch"`)
    }
    ok('a title the page set between two ticks is left as it is on focus')
    await p.waitForTimeout(1500)
    if ((await title()) !== 'a third title - Twitch') fail(`the title moved after focus: ${JSON.stringify(await title())}`)
    ok('and nothing writes the title once the window has focus')
  } finally {
    await closeContext(c, 'mention title', prof)
    rmSync(prof, { recursive: true, force: true })
    irc.stop()
  }
}
