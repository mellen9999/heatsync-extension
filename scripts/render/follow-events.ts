// dev only: the follow event lines manager in the built chrome ext, end to end against a fake heatsync.org. Settings >
// notifications: 300 follows draw ~20 rows (virtualized), a click and j / k / space toggle and send one write, search then
// check all / uncheck all act on what the search shows (and on everything when nothing is typed), the note says what a new
// follow does, games add (with the live category suggestions) and remove, a refused write puts the account's lists back,
// a push from another client lands, and signed out says to sign in. Shots in /tmp/claude-1000/fe.
// (bun run build.js chrome --no-test first; W=340|700 bun scripts/render/follow-events.ts)
import { mkdirSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, closeContext, fail, fixtureHtml, ok, until } from './lib'

const OUT = process.env.OUT || '/tmp/claude-1000/fe'
const W = Number(process.env.W || 340)
mkdirSync(OUT, { recursive: true })
const prof = mkTmp('hs-ext-fe-')
const c = await launchWithExtension(prof, ['--window-size=1900,1000'], { viewport: { width: 1700, height: 900 } })
try {
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
  }
  const json = (r: any, status: number, body: unknown) =>
    r.fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) })
  // the fake account: the two lists, the way the server keeps them
  const account: { followEventChannels: any; followEventGames: string[] } = {
    followEventChannels: { mode: 'all', list: ['chan005', 'kick/ghost'] },
    followEventGames: ['Chess'],
  }
  const puts: any[] = []
  const asked: string[] = []
  let putStatus = 200
  const follows = Array.from({ length: 300 }, (_, i) => {
    const login = `chan${String(i + 1).padStart(3, '0')}`
    return { login, displayName: `Chan${String(i + 1).padStart(3, '0')}` }
  })
  await c.route('https://heatsync.org/**', (r: any) => r.abort())
  await c.route('https://heatsync.org/api/**', (r: any) => {
    const req = r.request()
    const path = new URL(req.url()).pathname
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors })
    asked.push(`${req.method()} ${path}`)
    if (path === '/api/settings' && req.method() === 'GET') return json(r, 200, { settings: account, updated_at: null })
    if (path === '/api/settings' && req.method() === 'PUT') {
      const body = req.postDataJSON()
      puts.push(body.patches)
      if (putStatus !== 200) return json(r, putStatus, { error: 'value is not a valid list' })
      Object.assign(account, body.patches)
      return json(r, 200, { ok: true, ts: Date.now() })
    }
    if (path === '/api/twitch/followed-channels') return json(r, 200, { channels: follows, truncated: false, cached: false })
    if (path === '/api/live/categories') {
      return json(r, 200, { categories: [{ name: 'Rust' }, { name: 'Just Chatting' }, { name: 'Chess' }] })
    }
    return json(r, 404, {})
  })
  await c.route(PLATFORMS[0].glob, (r: any) =>
    r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }),
  )
  await c.addCookies([{ name: 'auth', value: 'harnesstoken0000', domain: 'heatsync.org', path: '/', secure: true }])
  let sw = c.serviceWorkers()[0]
  if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const seed = await c.newPage()
  await seed.goto(`chrome-extension://${id}/popup.html`)
  await seed.evaluate(async (w: number) => {
    // @ts-ignore extension page
    await chrome.storage.local.set({
      auth_token: 'harnesstoken0000',
      hs_chat_width: w,
      hs_tour_seen: true,
      heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
    })
  }, W)
  await seed.close()
  const p = await c.newPage()
  const pageErrors: string[] = []
  p.on('pageerror', (e: unknown) => pageErrors.push(String(e).slice(0, 300)))
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('.hs-mc-tab[data-tab="settings"]', { timeout: 25_000 })
  const clip = { x: 1700 - 60 - Math.max(W, 300) - 60, y: 0, width: Math.max(W, 300) + 100, height: 900 }
  const shot = async (n: string) => {
    await p.waitForTimeout(300)
    await p.screenshot({ path: `${OUT}/${W}-${n}.png`, clip })
  }
  await p.click('.hs-mc-tab[data-tab="settings"]')
  await p.click('.hs-mc-set-subtab[data-set-subtab="notifs"]')
  await p.waitForSelector('.hs-mc-fe-list .hs-mc-fe-row', { timeout: 15_000 })
  const q = (sel: string) => p.evaluate((s: string) => document.querySelector(s)?.textContent || '', sel)
  const rowsDrawn = () => p.evaluate(() => document.querySelectorAll('.hs-mc-fe-row').length)
  const isOn = (login: string) =>
    p.evaluate((l: string) => {
      const rows = [...document.querySelectorAll('.hs-mc-fe-row')]
      const row = rows.find((r) => r.querySelector('.hs-mc-fe-name')?.textContent?.toLowerCase() === l)
      return row ? row.querySelector('.hs-mc-toggle-pill')?.classList.contains('active') : null
    }, login)
  const lastPut = () => puts[puts.length - 1]
  const settle = async () => {
    await p.waitForTimeout(500)
  }
  await p.evaluate(() => document.querySelector('.hs-mc-fe')?.scrollIntoView({ block: 'start' }))
  await shot('loaded')

  // ── virtualized: 301 rows exist, about 20 are drawn ─────────────────────
  const count = await q('.hs-mc-fe-count')
  if (count !== 'showing 301 of 301') fail(`the count says ${JSON.stringify(count)}`)
  const drawn = await rowsDrawn()
  if (drawn < 8 || drawn > 40) fail(`${drawn} rows drawn for 301: not a window`)
  ok(`${count}; ${drawn} rows drawn`)
  if ((await isOn('chan005')) !== false) fail('chan005 is on the hidden list and must show unchecked')
  if ((await isOn('chan001')) !== true) fail('chan001 must show checked')
  if ((await q('.hs-mc-fe-new')) !== 'new follows: shown') fail(`the new-follow note says ${JSON.stringify(await q('.hs-mc-fe-new'))}`)
  // the list is long: scroll to the end and the last rows exist, the first do not
  await p.evaluate(() => {
    const l = document.querySelector('.hs-mc-fe-list') as HTMLElement
    l.scrollTop = l.scrollHeight
  })
  if (!(await until(p, async () => (await isOn('kick/ghost')) === false, 5000))) {
    const dbg = await p.evaluate(() => {
      const l = document.querySelector('.hs-mc-fe-list') as HTMLElement
      return { top: l.scrollTop, sh: l.scrollHeight, ch: l.clientHeight, rows: [...document.querySelectorAll('.hs-mc-fe-row .hs-mc-fe-name')].map((n) => n.textContent) }
    })
    fail(`the off-list kick/ghost row never drew at the end: ${JSON.stringify(dbg)}`)
  }
  if ((await isOn('chan001')) !== null) fail('the first row is still drawn at the end of the list')
  await p.evaluate(() => {
    ;(document.querySelector('.hs-mc-fe-list') as HTMLElement).scrollTop = 0
  })
  await p.waitForTimeout(200)
  ok('scrolling draws the rows in view: the first at the top, the off-list kick/ghost at the end')

  // ── a click toggles one channel and sends the whole setting ─────────────
  const rowSel = (i: number) => `.hs-mc-fe-row[data-i="${i}"]`
  await p.click(rowSel(1)) // chan002
  await settle()
  if (JSON.stringify(lastPut()) !== JSON.stringify({ followEventChannels: { mode: 'all', list: ['chan005', 'kick/ghost', 'chan002'] } })) {
    fail(`a click sent ${JSON.stringify(lastPut())}`)
  }
  if ((await isOn('chan002')) !== false) fail('the clicked row did not turn off')
  ok(`a click sent ${JSON.stringify(lastPut())}`)

  // ── the keyboard: j j space toggles the row two below the cursor ────────
  await p.keyboard.press('j')
  await p.keyboard.press('j')
  await p.keyboard.press(' ')
  await settle()
  if (!lastPut().followEventChannels.list.includes('chan004')) fail(`j j space did not hide chan004: ${JSON.stringify(lastPut())}`)
  await p.keyboard.press('k')
  await p.keyboard.press('x')
  await settle()
  if (!lastPut().followEventChannels.list.includes('chan003')) fail(`k x did not hide chan003: ${JSON.stringify(lastPut())}`)
  ok('j k move, space and x toggle the row under the cursor')
  await shot('cursor')

  // ── / searches; check all / uncheck all act on what it shows ────────────
  await p.keyboard.press('/')
  const focus = await p.evaluate(() => (document.activeElement as HTMLElement)?.dataset?.feField)
  if (focus !== 'search') fail(`/ focused ${JSON.stringify(focus)}, not the follow search`)
  await p.keyboard.type('chan01')
  await p.waitForTimeout(200)
  if ((await q('.hs-mc-fe-count')) !== 'showing 10 of 301') fail(`the search count says ${JSON.stringify(await q('.hs-mc-fe-count'))}`)
  await p.click('[data-fe-action="none"]')
  await settle()
  const afterSearchNone = lastPut().followEventChannels
  if (afterSearchNone.mode !== 'all' || !['chan010', 'chan019'].every((k) => afterSearchNone.list.includes(k)) || afterSearchNone.list.includes('chan020')) {
    fail(`uncheck all with a search sent ${JSON.stringify(afterSearchNone)}`)
  }
  ok('uncheck all with a search typed hid only the ten it shows')
  await shot('search')
  await p.click('[data-fe-field="search"]')
  await p.keyboard.press('Escape') // the first Escape clears the search
  await p.waitForTimeout(200)
  if ((await q('.hs-mc-fe-count')) !== 'showing 301 of 301') fail('Escape did not clear the search')
  await p.click('[data-fe-action="none"]')
  await settle()
  if (JSON.stringify(lastPut().followEventChannels) !== JSON.stringify({ mode: 'only', list: [] })) {
    fail(`uncheck all with nothing typed sent ${JSON.stringify(lastPut())}`)
  }
  if ((await q('.hs-mc-fe-new')) !== 'new follows: hidden') fail('the note did not say new follows are hidden')
  await p.click('[data-fe-action="all"]')
  await settle()
  if (JSON.stringify(lastPut().followEventChannels) !== JSON.stringify({ mode: 'all', list: [] })) {
    fail(`check all with nothing typed sent ${JSON.stringify(lastPut())}`)
  }
  ok('with nothing typed, uncheck all is {only, []} (new follows hidden) and check all is {all, []}')

  // ── games: add with live suggestions, remove ────────────────────────────
  await p.evaluate(() => document.querySelector('[data-fe-field="game"]')?.scrollIntoView({ block: 'center' }))
  await p.click('[data-fe-field="game"]')
  await p.waitForFunction(() => document.querySelectorAll('#hs-mc-fe-cats option').length >= 3, null, { timeout: 8000 })
  const options = await p.evaluate(() => [...document.querySelectorAll('#hs-mc-fe-cats option')].map((o) => (o as HTMLOptionElement).value))
  if (!options.includes('Rust')) fail(`the game box got no live suggestions: ${JSON.stringify(options)}`)
  await p.keyboard.type('Rust')
  await p.keyboard.press('Enter')
  await settle()
  if (JSON.stringify(lastPut().followEventGames) !== JSON.stringify(['Chess', 'Rust'])) fail(`add a game sent ${JSON.stringify(lastPut())}`)
  await shot('games')
  // a game name is text: markup and quotes in it stay inside the row
  const nasty = 'a"><b id="fe-x">x</b>'
  await p.fill('[data-fe-field="game"]', nasty)
  await p.keyboard.press('Enter')
  await settle()
  const safe = await p.evaluate((n: string) => {
    const row = [...document.querySelectorAll('.hs-mc-fe-game')].find((r) => (r as HTMLElement).dataset.feGame === n)
    return { row: !!row, injected: !!document.getElementById('fe-x'), label: row?.querySelector('.hs-x')?.getAttribute('aria-label') || '' }
  }, nasty)
  if (!safe.row || safe.injected || !safe.label.includes(nasty)) fail(`a game name leaked out of its row: ${JSON.stringify(safe)}`)
  await p.click('.hs-mc-fe-game[data-fe-game="a\\"><b id=\\"fe-x\\">x</b>"] [data-fe-action="game-remove"]')
  await settle()
  ok('a game name with markup and quotes stays text: no element made, the label carries it whole')
  await p.click('.hs-mc-fe-game[data-fe-game="Chess"] [data-fe-action="game-remove"]')
  await settle()
  if (JSON.stringify(lastPut().followEventGames) !== JSON.stringify(['Rust'])) fail(`remove a game sent ${JSON.stringify(lastPut())}`)
  ok(`games: added Rust (suggestions ${JSON.stringify(options)}), removed Chess`)

  // ── a refused write puts the account's list back and says so ────────────
  putStatus = 400
  await p.evaluate(() => document.querySelector('.hs-mc-fe-list')?.scrollIntoView({ block: 'center' }))
  const before = JSON.stringify(account.followEventChannels)
  await p.click(rowSel(7))
  await settle()
  const toast = await p.evaluate(() => document.body.innerText.includes('that didn’t work'))
  if (!toast) fail('a refused write said nothing')
  if (!(await until(p, async () => (await p.evaluate(() => document.querySelectorAll('.hs-mc-fe-row .hs-mc-toggle-pill:not(.active)').length)) === 0, 8000))) {
    fail('the refused write left the row looking saved')
  }
  if (JSON.stringify(account.followEventChannels) !== before) fail('the refused write changed the account')
  putStatus = 200
  ok('a refused write: toast, and the row is back to what the account holds')

  // ── a push from another client lands without a reload ───────────────────
  const peek = await c.newPage()
  await peek.goto(`chrome-extension://${id}/popup.html`)
  await peek.evaluate(async () => {
    // @ts-ignore extension page
    const tabs = await chrome.tabs.query({ url: '*://www.twitch.tv/*' })
    for (const t of tabs) {
      // @ts-ignore extension page
      await chrome.tabs.sendMessage(t.id, {
        type: 'follow_event_filters_changed',
        channels: { mode: 'only', list: ['chan001', 'chan002'] },
      })
    }
  })
  await peek.close()
  if (!(await until(p, async () => (await q('.hs-mc-fe-new')) === 'new follows: hidden', 8000))) fail('a push from another client did not land')
  await p.evaluate(() => {
    ;(document.querySelector('.hs-mc-fe-list') as HTMLElement).scrollTop = 0
  })
  await p.waitForTimeout(300)
  if ((await isOn('chan001')) !== true || (await isOn('chan003')) !== false) fail('the pushed list is not what the rows show')
  ok('a push from another client redrew the list: only chan001 and chan002 show')
  await shot('pushed')

  // ── signed out: one plain line, nothing asked of the server ─────────────
  const out = await c.newPage()
  await out.goto(`chrome-extension://${id}/popup.html`)
  await out.evaluate(async () => {
    // @ts-ignore extension page
    await chrome.storage.local.remove(['auth_token', 'auth_token_encrypted'])
  })
  await out.close()
  await c.clearCookies()
  asked.length = 0
  await p.reload({ waitUntil: 'domcontentloaded' })
  await p.waitForSelector('.hs-mc-tab[data-tab="settings"]', { timeout: 25_000 })
  await p.click('.hs-mc-tab[data-tab="settings"]')
  await p.click('.hs-mc-set-subtab[data-set-subtab="notifs"]')
  await p.waitForTimeout(800)
  const signedOut = await p.evaluate(() => {
    const g = [...document.querySelectorAll('.hs-mc-settings-group')].find((x) => x.querySelector('[data-set-fold="followevents"]'))
    return g ? { text: g.textContent || '', list: !!g.querySelector('.hs-mc-fe-list') } : null
  })
  if (!signedOut || signedOut.list || !signedOut.text.includes('sign in to heatsync')) {
    fail(`signed out showed ${JSON.stringify(signedOut)}`)
  }
  await p.evaluate(() => document.querySelector('[data-set-fold="followevents"]')?.scrollIntoView({ block: 'center' }))
  await shot('signed-out')
  const stray = asked.filter((a) => a.includes('/api/settings') || a.includes('followed-channels') || a.includes('categories'))
  if (stray.length) fail(`signed out still asked the server: ${JSON.stringify(stray)}`)
  ok(`signed out: ${JSON.stringify(signedOut.text)}, no list, nothing asked of the server`)
  if (pageErrors.length) fail(`page errors: ${JSON.stringify(pageErrors)}`)
  console.log(`\nshots: ${OUT}/${W}-*.png`)
} finally {
  await closeContext(c, 'fe', prof)
}
process.exit(0)
