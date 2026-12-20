import { rmSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { mkTmp } from '../lib/tmp'
import { ONE_PX_PNG, PLATFORMS, closeContext, errors, fail, fixtureHtml, ok, until } from './lib'

/**
 * The read line: where you stopped reading.
 *
 * Leave a chat tab at its newest row and the line under that row turns red; what came in while
 * you were away lands below it, and alt l scrolls to it. The site, the desktop app and the
 * terminal do the same. What a fake dom cannot say, and this does against a real page:
 *
 *  1. leaving a tab at its newest row and coming back: ONE row wears the line, it is the row
 *     that was newest, rows follow it, the line is red and costs no height (the row is as tall
 *     as its neighbour), and a row that is the newest wears none
 *  2. alt l puts that row a quarter down the view and holds the list there (the resume pill)
 *  3. alt l on a tab with no line says so, in words
 *  4. the switch is a row of the chat settings, on, found by search
 */
export async function readLineCheck() {
  console.log('\n── the read line marks where you stopped, alt l goes back to it ──')
  const irc = startMockIrc()
  if (!irc) {
    console.log('  ! SKIPPED — openssl not available, so there is no live chat to leave.')
    console.log('    the read line is going UNVERIFIED in this run.')
    return
  }
  const prof = mkTmp('hs-ext-readline-')
  const c = await launchWithExtension(prof, [
    '--window-size=1500,900',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ])
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    for (const h of ['https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.betterttv.net/**'])
      await c.route(h, (r: any) => r.abort())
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
    if (!id) fail('could not resolve the extension id for the read-line check')
    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(async () => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        hs_tour_seen: true,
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
    p.on('pageerror', (e: unknown) => errors.push(`read-line: ${String(e).slice(0, 300)}`))
    await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })

    let n = 0
    const say = (text: string) =>
      irc.push(
        `@display-name=Bob;color=#00FF00;user-id=${100 + n};id=rl${++n} :bob!u@u.tmi.twitch.tv PRIVMSG #probechan :${text}\r\n`,
      )
    const num = (i: number) => String(i).padStart(3, '0')
    const rowCount = () => p.evaluate(() => document.querySelectorAll('#hs-mc-messages > .hs-mc-msg').length)
    const activeTab = () =>
      p.evaluate(
        () => (document.querySelector('.hs-mc-tabs-scroll .hs-mc-tab.active') as HTMLElement | null)?.dataset.tab || '',
      )
    const goTab = async (tab: string) => {
      await p.click(`.hs-mc-tab[data-tab="${tab}"]`)
      await until(p, async () => (await activeTab()) === tab, 8000)
      if ((await activeTab()) !== tab) fail(`the panel did not open ${tab} (on "${await activeTab()}")`)
    }
    await until(p, async () => irc.frames.some((f: string) => /JOIN #probechan/i.test(f)), 25_000)
    await p.waitForTimeout(500)

    // 12 lines, then leave at the newest; 70 more come in while away
    for (let i = 1; i <= 12; i++) say(`line ${num(i)}`)
    await until(p, async () => (await rowCount()) >= 12, 20_000)
    if ((await activeTab()) !== 'probechan') await goTab('probechan')
    await p.waitForTimeout(600)
    await goTab('otherchan')
    for (let i = 13; i <= 82; i++) say(`line ${num(i)}`)
    await p.waitForTimeout(1500)
    await goTab('probechan')
    await until(p, async () => (await rowCount()) >= 60, 20_000)
    await p.waitForTimeout(800)

    const line = () =>
      p.evaluate(() => {
        const list = document.getElementById('hs-mc-messages') as HTMLElement
        const rows = [...list.querySelectorAll(':scope > .hs-mc-msg')] as HTMLElement[]
        const marked = rows.filter((r) => r.classList.contains('hs-mc-read-line'))
        const row = marked[0]
        const i = row ? rows.indexOf(row) : -1
        const lr = list.getBoundingClientRect()
        const rr = row?.getBoundingClientRect()
        return {
          count: marked.length,
          text: (row?.textContent || '').match(/line \d+/)?.[0] || '',
          after: i < 0 ? 0 : rows.length - 1 - i,
          shadow: row ? getComputedStyle(row).boxShadow : '',
          height: rr ? Math.round(rr.height * 100) / 100 : 0,
          nextHeight: row?.nextElementSibling ? Math.round(row.nextElementSibling.getBoundingClientRect().height * 100) / 100 : 0,
          lastHeight: Math.round(rows[rows.length - 1].getBoundingClientRect().height * 100) / 100,
          lastMarked: rows[rows.length - 1].classList.contains('hs-mc-read-line'),
          fromTop: rr ? (rr.bottom - lr.top) / lr.height : -1,
          paneH: Math.round(lr.height),
          pill: (() => {
            const pill = document.getElementById('hs-mc-new-msgs') as HTMLElement | null
            // the code's own state: the stylesheet hides the pill whenever a player fills the pane
            return !!pill && pill.style.display !== 'none'
          })(),
        }
      })

    // ── 1. leave at the newest, come back ────────────────────────────────────
    const l = await line()
    if (l.count !== 1) fail(`one row should wear the line, ${l.count} do: ${JSON.stringify(l)}`)
    if (l.text !== 'line 012') fail(`the line should be on the row that was newest (line 012), it is on "${l.text}"`)
    if (l.after < 50) fail(`the rows that came in while away should follow it: ${JSON.stringify(l)}`)
    if (!l.shadow.includes('rgb(255, 0, 0)')) fail(`the line should be red (ansi red): ${JSON.stringify(l.shadow)}`)
    if (l.height !== l.nextHeight) fail(`the line should cost no height: ${l.height}px next to ${l.nextHeight}px`)
    if (l.lastMarked) fail('the newest row must not wear it')
    ok(`left probechan at line 012, came back to ${l.after} newer rows: one red line under line 012, no extra height`)
    await p.screenshot({ path: `${process.env.OUT || '.'}/read-line.png` }).catch(() => {})

    // ── 2. alt l goes back to it ─────────────────────────────────────────────
    // at the tail the row is far above the fold; the jump puts it a quarter down
    const before = await p.evaluate(() => (document.getElementById('hs-mc-messages') as HTMLElement).scrollTop)
    await p.keyboard.press('Alt+l')
    await until(p, async () => (await line()).pill, 5000)
    const j = await line()
    const after = await p.evaluate(() => (document.getElementById('hs-mc-messages') as HTMLElement).scrollTop)
    if (!(j.fromTop > 0.1 && j.fromTop < 0.4)) fail(`alt l should put the line about a quarter down the view: ${JSON.stringify(j)}`)
    if (after >= before) fail(`alt l should scroll up to it (${before} → ${after})`)
    if (!j.pill) fail(`the list should hold on the line (the resume pill is up): ${JSON.stringify(j)}`)
    if (j.count !== 1 || j.text !== 'line 012') fail(`the line stays where it was: ${JSON.stringify(j)}`)
    ok(`alt l scrolled to the line: ${(j.fromTop * 100).toFixed(0)}% down a ${j.paneH}px view, held by the pill`)

    // ── 3. alt l with no line says so ────────────────────────────────────────
    await goTab('otherchan')
    await p.keyboard.press('Alt+l')
    await until(p, async () => (await p.evaluate(() => document.body.textContent || '')).includes('no read line yet'), 5000)
    const said = await p.evaluate(() => (document.body.textContent || '').includes('no read line yet'))
    if (!said) fail('alt l on a tab with no line should say "no read line yet"')
    ok('alt l on a tab with no line says "no read line yet"')

    // ── 4. the switch is a chat setting, on, found by search ─────────────────
    await p.click('.hs-mc-tab[data-tab="settings"]')
    await p.waitForSelector('input.hs-mc-set-search', { timeout: 15_000 })
    await p.evaluate(() => (document.querySelector('input.hs-mc-set-search') as HTMLInputElement).focus())
    await p.keyboard.type('read line')
    await p.waitForSelector('[data-set-row="hs_read_line"]', { timeout: 10_000 })
    const row = await p.evaluate(() => {
      const r = document.querySelector('[data-set-row="hs_read_line"]') as HTMLElement
      const pill = r.querySelector('.hs-mc-toggle-pill') as HTMLElement | null
      return {
        text: (r.textContent || '').trim(),
        on: !!pill?.classList.contains('active'),
        hdr: r.closest('.hs-mc-settings-group')?.querySelector('.hs-mc-set-search-hdr')?.textContent || '',
      }
    })
    if (!/read line/.test(row.text)) fail(`the row should say "read line": ${JSON.stringify(row)}`)
    if (!row.on) fail(`the read line switch should be on: ${JSON.stringify(row)}`)
    ok(`search "read line" finds the switch under ${JSON.stringify(row.hdr.trim())}, on`)
  } finally {
    irc.stop()
    await closeContext(c, 'read-line', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  await readLineCheck()
  process.exit(0)
}
