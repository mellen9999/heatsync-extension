import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { launchWithExtension } from '../lib/chromium'
import { PLATFORMS, closeContext, errors, fail, fixtureHtml, ok, until } from './lib'
import { mkTmp } from '../lib/tmp'

// a repeat inside the toast's window reads "… ×2", so a line counts when it starts with the sentence
const NEEDS = 'that needs a heatsync account: log in at heatsync.org'

// Signed out is a way to use this, not a lesser one. Everything that needs an identity says so in the one plain
// sentence; nothing is asked of a server that was always going to say no; and the feed's own nudge does not send
// a reader to log in for what their device already does (follow).
export async function signedOutCheck() {
  console.log('\n── signed out: what needs an account says so, once, in plain words ──')
  const prof = mkTmp('hs-ext-signedout-')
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
      const authed = !!req.headers().authorization
      asked.push(`${req.method()} ${new URL(req.url()).pathname}${authed ? ' authed' : ''}`)
      // a post with no account goes out as anonymous (12-09); the server takes it
      if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/messages') {
        return r.fulfill(json({ success: true, data: { base36_id: 'anon1', content: 'x', username: 'anonymous' } }, 201))
      }
      // no account: every other account route is a 401, the public reads answer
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

    // the feed is follows only: none yet, so its card says so with no "log in" (the device keeps follows), no
    // stranger's post fills it, and what's hot is one link to the site
    await tab('feed')
    await p.waitForSelector('.hs-mc-empty-card .hs-mc-empty-title', { timeout: 15_000 })
    const title = await p.locator('.hs-mc-empty-card .hs-mc-empty-title').innerText()
    if (/log in/i.test(title)) fail(`the empty feed sends a signed-out reader to log in: ${JSON.stringify(title)}`)
    if (await p.$('#hs-mc-messages [data-msg-id]')) fail('a post sits in a follows feed that follows nobody')
    const hot = await p.getAttribute('.hs-mc-empty-card a.hs-mc-empty-btn.primary', 'href')
    if (hot !== 'https://heatsync.org/feed') fail(`the empty feed's hot link goes to ${hot}`)
    ok(`the empty feed asks no login (${JSON.stringify(title)}), shows no stranger, and links to what's hot`)

    // a post from the feed with no account goes out as anonymous: sent, with no token, and no login sentence
    const posts = () => asked.filter((a) => a.startsWith('POST /api/messages'))
    await clearSaid()
    await type('a post from nobody')
    if (!(await until(p, async () => posts().length === 1, 8000))) fail('a signed-out feed post never reached the server')
    if (posts().some((a) => a.endsWith(' authed'))) fail('a signed-out feed post carried a token')
    if ((await said()).some((s) => s.startsWith(NEEDS))) fail('a signed-out feed post was told it needs an account')
    ok('a feed post with no account goes out as anonymous, with no token')
    await clear()

    // /op posts the same way; /re with no op on screen to answer says that, not that it needs an account
    await tab('probechan')
    await clearSaid()
    await type('/op hello')
    if (!(await until(p, async () => posts().length === 2, 8000))) fail('/op signed out never reached the server')
    if ((await said()).some((s) => s.startsWith(NEEDS))) fail('/op signed out was told it needs an account')
    await clear()
    await clearSaid()
    await type('/re hello')
    if (!(await until(p, async () => (await said()).length > 0, 8000))) fail('/re signed out said nothing')
    if ((await said()).some((s) => s.startsWith(NEEDS))) fail('/re signed out was told it needs an account')
    await clear()
    if (posts().some((a) => a.endsWith(' authed'))) fail('/op carried a token with no account')
    ok('/op posts as anonymous, /re never asks for an account')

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
