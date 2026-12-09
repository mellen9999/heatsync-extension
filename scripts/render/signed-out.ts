import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchWithExtension } from '../lib/chromium'
import { PLATFORMS, closeContext, errors, fail, fixtureHtml, ok, until } from './lib'

// a repeat inside the toast's window reads "… ×2", so a line counts when it starts with the sentence
const NEEDS = 'that needs a heatsync account: log in at heatsync.org'

// Signed out is a way to use this, not a lesser one. Everything that needs an identity says so in the one plain
// sentence; nothing is asked of a server that was always going to say no; and the feed's own nudge does not send
// a reader to log in for what their device already does (follow).
export async function signedOutCheck() {
  console.log('\n── signed out: what needs an account says so, once, in plain words ──')
  const prof = mkdtempSync(join(tmpdir(), 'hs-ext-signedout-'))
  const c = await launchWithExtension(prof, ['--window-size=1500,900'])
  try {
    const json = (body: unknown, status = 200) => ({
      status,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify(body),
    })
    const asked: string[] = []
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route('https://heatsync.org/api/**', (r: any) => {
      const req = r.request()
      asked.push(`${req.method()} ${new URL(req.url()).pathname}`)
      // no account: every account route is a 401, the public reads answer
      if (req.method() !== 'GET') return r.fulfill(json({ error: 'Authentication required' }, 401))
      const path = new URL(req.url()).pathname
      if (path === '/api/messages/hot') {
        return r.fulfill(
          json({
            fallback: false,
            messages: [
              {
                base36_id: 'a1',
                content: 'a post anyone can read',
                heat: 3,
                reply_count: 0,
                created_at: new Date().toISOString(),
                username: 'someone',
                display_name: 'someone',
                user_id: '77',
                platform: 'twitch',
                reply_to: null,
              },
            ],
          }),
        )
      }
      if (path === '/api/messages') return r.fulfill(json({ messages: [], pagination: {} }))
      return r.fulfill(json({}, 404))
    })
    await c.route(PLATFORMS[0].glob, (r: any) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }),
    )

    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the signed-out check')
    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(async () => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
        hs_tour_done: true,
        hs_tour_state: { done: true },
      })
    })
    await seed.close()

    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`signed out: ${String(e).slice(0, 300)}`))
    await p.addInitScript(() => {
      const seen: string[] = []
      ;(window as any).__said = seen
      new MutationObserver(() => {
        for (const el of document.querySelectorAll('.hs-notif-toast-text')) {
          const t = (el as HTMLElement).innerText.trim()
          if (t && seen[seen.length - 1] !== t) seen.push(t)
        }
      }).observe(document, { childList: true, subtree: true, characterData: true })
    })
    await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
    const said = () => p.evaluate(() => (window as any).__said as string[])
    const clearSaid = () => p.evaluate(() => ((window as any).__said.length = 0))
    const type = async (line: string) => {
      await p.click('#hs-mc-input')
      await p.keyboard.type(line)
      await p.keyboard.press('Enter')
    }
    const clear = async () => {
      await p.click('#hs-mc-input')
      await p.keyboard.press('Control+a')
      await p.keyboard.press('Delete')
    }
    const tab = (name: string) =>
      p.evaluate((n) => (document.querySelector(`.hs-mc-tab[data-tab="${n}"]`) as HTMLElement).click(), name)

    // the feed's own line: no "log in to follow people" (the device keeps follows), and the public read is shown
    await tab('feed')
    await p.waitForSelector('.hs-mc-feed-fallback-banner', { timeout: 15_000 })
    const banner = await p.locator('.hs-mc-feed-fallback-banner').innerText()
    if (/log in/i.test(banner)) fail(`the feed banner sends a signed-out reader to log in: ${JSON.stringify(banner)}`)
    ok(`the feed banner does not ask for a login (${JSON.stringify(banner)})`)

    // a post from the feed says why it is not sent, where the reader is looking
    await clearSaid()
    await type('a post from nobody')
    if (!(await until(p, async () => (await said()).some((s) => s.startsWith(NEEDS)), 8000))) {
      fail(`a signed-out post from the feed said ${JSON.stringify(await said())}`)
    }
    if (asked.some((a) => a.startsWith('POST /api/messages'))) fail('a signed-out feed post was sent to the server')
    ok('a feed post with no account says what needs one, and sends nothing')
    await clear()

    // /op and /re name the real way in, not a command the reader may not have typed
    for (const line of ['/op hello', '/re hello']) {
      await tab('probechan')
      await clearSaid()
      await type(line)
      if (!(await until(p, async () => (await said()).some((s) => s.startsWith(NEEDS)), 8000))) {
        fail(`${line} signed out said ${JSON.stringify(await said())}`)
      }
      await clear()
    }
    if (asked.some((a) => a.startsWith('POST /api/messages'))) fail('/op or /re reached the server with no account')
    ok('/op and /re say the same plain sentence')

    // settings → filters → default: nothing to put back on an account that is not there, so no sign-in noise
    await tab('settings')
    await p.evaluate(() => (document.querySelector('[data-set-subtab="filters"]') as HTMLElement).click())
    await p.waitForSelector('.hs-mc-pagedefaults-btn', { timeout: 8000 })
    await clearSaid()
    asked.length = 0
    await p.evaluate(() => (document.querySelector('.hs-mc-pagedefaults-btn') as HTMLElement).click())
    await p.waitForTimeout(1500)
    const after = await said()
    if (after.some((s) => /sign in/i.test(s))) fail(`resetting filters signed out said ${JSON.stringify(after)}`)
    if (asked.some((a) => a.startsWith('PATCH /api/user/settings'))) fail('resetting filters signed out asked the server to save')
    ok('resetting the filters page signed out says nothing about signing in and saves nothing')
  } finally {
    await closeContext(c, 'signed out', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}
