/**
 * ctrl+k search in a real browser, against the BUILT extension (heatsync.org is a local fixture, nothing leaves the box).
 *
 *   bun run build.js chrome --minify && bun scripts/render-ctrlk.ts
 *
 *   a. ctrl+k with focus in the host page's own text box does nothing (twitch, kick and youtube keep their keys)
 *   b. ctrl+k from the page opens the panel; typing asks /api/search?mode=all and draws the groups
 *   c. down + enter opens the picked row, on heatsync.org, in a new tab; enter alone opens the top hit
 *   d. a group that timed out says so; a failed ask says so; esc closes
 * SHOT=<file.png> keeps a picture of the open panel, to look at
 */
import { rmSync } from 'node:fs'
import { launchWithExtension } from './lib/chromium'
import { mkTmp } from './lib/tmp'

const html =
  '<!doctype html><html><head><title>fixture</title></head><body style="margin:0"><input id="hostbox" style="position:fixed;left:0;bottom:0"><div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div></body></html>'
const answer = {
  mode: 'all',
  groups: [
    { type: 'channels', results: [
      { platform: 'twitch', channel: 'amy', label: 'Amy', isLive: true, viewerCount: 1234, lastActive: new Date().toISOString() },
      { platform: 'kick', channel: 'amyplays', label: 'AmyPlays', isLive: false, viewerCount: 0, lastActive: new Date(Date.now() - 3 * 3600e3).toISOString() },
    ] },
    { type: 'profiles', results: [{ username: 'amy', displayName: 'Amy', userId: 1, platform: 'twitch', profileUrl: '/profile/amy' }] },
    { type: 'posts', results: [], degraded: true },
    { type: 'emotes', results: [{ hash: 'abc123', name: 'AmyHype', url: '/emotes/x.webp', uses: 4210 }] },
    { type: 'logs', scoped: false, results: [], hint: 'add from:user or in:channel to search the permanent chat archive' },
  ],
}

const failures: string[] = []
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) failures.push(msg)
}

const prof = mkTmp('hs-ext-ctrlk-')
const c = await launchWithExtension(prof, ['--window-size=1500,900'])
const asked: string[] = []
let mode: 'ok' | 'fail' = 'ok'
try {
  for (const h of ['https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**'])
    await c.route(h, (r: any) => r.abort())
  await c.route('https://heatsync.org/**', (r: any) => {
    const u = new URL(r.request().url())
    if (u.pathname === '/api/search') {
      asked.push(u.search)
      return mode === 'ok'
        ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) })
        : r.fulfill({ status: 429, contentType: 'application/json', body: '{"error":"slow down"}' })
    }
    if (u.pathname.startsWith('/search/') || u.pathname.startsWith('/profile/')) return r.fulfill({ status: 200, contentType: 'text/html', body: `<title>site</title>${u.pathname}` })
    return r.abort()
  })
  await c.route('https://www.twitch.tv/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: html }))
  let sw = c.serviceWorkers()[0]
  if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const seed = await c.newPage()
  await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
  await seed.evaluate(async () => {
    // @ts-ignore — extension page
    await chrome.storage.local.set({ heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] } })
  })
  await seed.close()
  const p = await c.newPage()
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'load' })
  await p.waitForSelector('#hs-mc-messages', { timeout: 30_000 })
  await p.waitForTimeout(1500)
  const open = () => p.evaluate(() => !!document.querySelector('.hs-os'))

  // a. a host page's own box keeps ctrl+k
  await p.focus('#hostbox')
  await p.keyboard.press('Control+k')
  await p.waitForTimeout(300)
  check(!(await open()), 'a. ctrl+k with focus in the host page\'s own text box does not open it')
  await p.evaluate(() => (document.activeElement as HTMLElement)?.blur())

  // b. from the page: opens, types, asks, draws
  await p.keyboard.press('Control+k')
  await p.waitForSelector('.hs-os', { timeout: 5000 })
  check(await p.evaluate(() => document.activeElement?.classList.contains('hs-os-q') ?? false), 'b. ctrl+k opens the panel with the query box focused')
  await p.keyboard.type('amy', { delay: 40 })
  await p.waitForSelector('.hs-os .hs-fl-row', { timeout: 8000 })
  check(asked.length === 1 && asked[0] === '?q=amy&mode=all&limit=50', `b. one ask, the site's route (${asked.join(' ')})`)
  const text = await p.evaluate(() => (document.querySelector('.hs-os') as HTMLElement).innerText)
  for (const w of ['channels', 'people', 'emotes', 'chat logs', '#Amy', '#AmyPlays', '1,234 watching', 'active 3h', '@amy', 'AmyHype', '4,210 uses', 'degraded', 'add from:user']) check(text.includes(w), `b. draws "${w}"`)
  const rows = await p.evaluate(() => document.querySelectorAll('.hs-os .hs-fl-row').length)
  check(rows === 4, `b. four selectable rows (got ${rows})`)
  if (process.env.SHOT) {
    await p.keyboard.press('ArrowDown')
    await p.keyboard.press('ArrowDown')
    await p.locator('#hs-mc-messages').screenshot({ path: process.env.SHOT })
    await p.keyboard.press('ArrowUp')
    await p.keyboard.press('ArrowUp')
  }

  // c. enter on the top hit opens the site page in a new tab
  const [tab] = await Promise.all([c.waitForEvent('page', { timeout: 8000 }), p.keyboard.press('Enter')])
  check(tab.url() === 'https://heatsync.org/search/logs/twitch/amy', `c. enter opens the top hit on heatsync.org in a new tab (${tab.url()})`)
  await tab.close()
  check(!(await open()), 'c. the panel is gone after opening a row')

  // c2. down down enter = the second row; j k work after tab
  await p.bringToFront()
  await p.keyboard.press('Meta+k')
  await p.waitForSelector('.hs-os')
  check(true, 'c. cmd+k opens it like ctrl+k')
  await p.keyboard.type('amy')
  await p.waitForSelector('.hs-os .hs-fl-row', { timeout: 8000 })
  await p.keyboard.press('Tab')
  for (let i = 0; i < 4; i++) await p.keyboard.press('j')
  const [tab2] = await Promise.all([c.waitForEvent('page', { timeout: 8000 }), p.keyboard.press('Enter')])
  check(tab2.url().startsWith('https://heatsync.org/search/emotes/abc123'), `c. tab, j four times, enter opens the fourth row, the emote's page (${tab2.url()})`)
  await tab2.close()

  // d. a failed ask says so; esc closes
  mode = 'fail'
  await p.bringToFront()
  await p.keyboard.press('Control+k')
  await p.waitForSelector('.hs-os')
  await p.keyboard.type('zed')
  await p.waitForFunction(() => /search failed/.test((document.querySelector('.hs-os') as HTMLElement)?.innerText || ''), null, { timeout: 8000 })
  check(true, 'd. a refused ask says "search failed"')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(200)
  const left = await p.evaluate(() => ({ open: !!document.querySelector('.hs-os'), q: (document.querySelector('.hs-os-q') as HTMLInputElement | null)?.value }))
  check(left.open && left.q === '', `d. a first esc clears the words and stays (got ${JSON.stringify(left)})`)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(200)
  check(!(await open()), 'd. a second esc closes the panel')
} finally {
  try {
    await Promise.race([c.close(), new Promise((r) => setTimeout(r, 8000))])
  } catch (_) {}
  rmSync(prof, { recursive: true, force: true })
}
if (failures.length) {
  console.error(`\n✗ ${failures.length} ctrl+k check(s) failed`)
  process.exit(1)
}
console.log('\n✓ ctrl+k checks passed')
process.exit(0)
