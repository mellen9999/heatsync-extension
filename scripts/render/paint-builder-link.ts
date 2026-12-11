// dev only: the paint builder line in the built chrome ext. Settings > display > cosmetics ends with one plain line that
// links to heatsync.org/settings/plus (new tab, no opener); a search for "paint" finds it; j/k walk onto it and Enter
// opens the page. Shots in /tmp/claude-1000/paintlink.
// (bun run build.js chrome --no-test first; W=340|700 bun scripts/render/paint-builder-link.ts)
import { mkdirSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, closeContext, fail, fixtureHtml, ok } from './lib'

const OUT = process.env.OUT || '/tmp/claude-1000/paintlink'
const W = Number(process.env.W || 340)
mkdirSync(OUT, { recursive: true })
const prof = mkTmp('hs-ext-paintlink-')
const c = await launchWithExtension(prof, ['--window-size=1900,1000'], { viewport: { width: 1700, height: 900 } })
try {
  const opened: string[] = []
  await c.route('https://heatsync.org/**', (r: any) => {
    const u = new URL(r.request().url())
    if (u.pathname === '/settings/plus') {
      opened.push(u.pathname)
      return r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>plus</title>plus' })
    }
    return r.abort()
  })
  await c.route(PLATFORMS[0].glob, (r: any) =>
    r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }),
  )
  let sw = c.serviceWorkers()[0]
  if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const seed = await c.newPage()
  await seed.goto(`chrome-extension://${id}/popup.html`)
  await seed.evaluate(async (w: number) => {
    // @ts-ignore extension page
    await chrome.storage.local.set({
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
  await p.click('.hs-mc-tab[data-tab="settings"]')
  await p.waitForSelector('.hs-mc-paint-link a', { timeout: 15_000 })
  const shot = (n: string) => p.screenshot({ path: `${OUT}/${W}-${n}.png` })

  // ── the row under the paint switches ───────────────────────────────────
  const row = await p.evaluate(() => {
    const a = document.querySelector('.hs-mc-paint-link a') as HTMLAnchorElement
    const group = a.closest('.hs-mc-settings-group') as HTMLElement
    const rows = [...group.querySelectorAll('.hs-mc-setting-row')]
    const cs = getComputedStyle(a)
    const r = a.getBoundingClientRect()
    return {
      href: a.href,
      target: a.target,
      rel: a.rel,
      text: a.textContent || '',
      title: group.querySelector('.hs-mc-settings-group-title')?.textContent || '',
      last: rows[rows.length - 1].contains(a),
      count: rows.length,
      size: parseFloat(cs.fontSize),
      radius: cs.borderRadius,
      clipped: r.right > (group.getBoundingClientRect().right + 1) || r.left < group.getBoundingClientRect().left - 1,
      links: document.querySelectorAll('.hs-mc-paint-link').length,
    }
  })
  if (row.href !== 'https://heatsync.org/settings/plus') fail(`href is ${row.href}`)
  if (row.target !== '_blank' || !/noopener/.test(row.rel)) fail(`target ${row.target} rel ${row.rel}`)
  if (!row.text.startsWith('design your own name paint on heatsync.org · saving needs plus')) fail(`text ${row.text}`)
  if (!/cosmetics/i.test(row.title)) fail(`it sits under ${JSON.stringify(row.title)}, not cosmetics`)
  if (!row.last) fail('the line is not the last row of its section')
  if (row.size < 13) fail(`text is ${row.size}px`)
  if (row.radius !== '0px') fail(`corners ${row.radius}`)
  if (row.clipped) fail('the line is clipped by its section')
  if (row.links !== 1) fail(`${row.links} paint lines`)
  ok(`display › ${JSON.stringify(row.title.trim())}: one line, ${row.size}px, last of ${row.count} rows: ${JSON.stringify(row.text)}`)
  await p.evaluate(() => document.querySelector('.hs-mc-paint-link')?.scrollIntoView({ block: 'center' }))
  await shot('row')

  // ── a click opens the site page in a new tab ───────────────────────────
  const popup = c.waitForEvent('page', { timeout: 10_000 })
  await p.click('.hs-mc-paint-link a')
  const tab = await popup
  await tab.waitForLoadState('domcontentloaded')
  if (tab.url() !== 'https://heatsync.org/settings/plus') fail(`the click opened ${tab.url()}`)
  ok(`a click opened ${tab.url()}`)
  await tab.close()

  // ── a search finds it ──────────────────────────────────────────────────
  await p.bringToFront()
  await p.evaluate(() => (document.querySelector('input.hs-mc-set-search') as HTMLInputElement).focus())
  await p.keyboard.type('own paint')
  await p.waitForSelector('.hs-mc-set-search-hdr[data-set-jump^="display|"]', { timeout: 10_000 })
  const hit = await p.evaluate(() => {
    const hdrs = [...document.querySelectorAll('.hs-mc-set-search-hdr')]
    const h = hdrs.find((x) => x.parentElement?.querySelector('.hs-mc-paint-link'))
    return h ? { head: h.textContent, jump: (h as HTMLElement).dataset.setJump } : null
  })
  if (!hit) fail('a search for "own paint" did not show the line')
  ok(`search "own paint" finds it under ${JSON.stringify(hit.head)} (jump ${hit.jump})`)
  await shot('search')
  await p.keyboard.press('Control+a')
  await p.keyboard.type('paint builder') // only the line is about a builder: it is the one result

  // ── the keyboard: from the search box to the row, Enter opens ──────────
  await p.waitForTimeout(400)
  await p.keyboard.press('Enter') // search box → first result row
  const focused = await p.evaluate(() => document.querySelector('.hs-mc-set-row-focus')?.getAttribute('data-set-row') || '')
  if (focused !== 'plus_paint_builder') fail(`the first row focused is ${JSON.stringify(focused)}`)
  await shot('focus')
  const popup2 = c.waitForEvent('page', { timeout: 10_000 })
  await p.keyboard.press('Enter')
  const tab2 = await popup2
  await tab2.waitForLoadState('domcontentloaded')
  if (tab2.url() !== 'https://heatsync.org/settings/plus') fail(`Enter opened ${tab2.url()}`)
  ok('Enter from the search box focused the row, Enter opened the plus settings page')
  await tab2.close()
  if (opened.length !== 2) fail(`the site was asked ${opened.length} times for the page`)

  // ── a search that is not about paint does not show it ──────────────────
  await p.bringToFront()
  await p.keyboard.press('/')
  await p.keyboard.press('Control+a')
  await p.keyboard.type('sound')
  await p.waitForTimeout(500)
  if (await p.locator('.hs-mc-paint-link').count()) fail('"sound" showed the paint line')
  ok('an unrelated search does not show it')
  if (pageErrors.length) fail(`page errors: ${JSON.stringify(pageErrors)}`)
  console.log(`\nshots: ${OUT}/${W}-*.png`)
} finally {
  await closeContext(c, 'paintlink', prof)
}
process.exit(0)
