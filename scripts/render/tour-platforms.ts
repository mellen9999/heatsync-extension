import { rmSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { closeContext, fail, fixtureHtml, ok, PLATFORMS, until } from './lib'
import { mkTmp } from '../lib/tmp'

/**
 * The first-run tour on kick and youtube, as a person meets it (tourCheck walks the same cards on twitch):
 * a fresh profile opens the page, the card is on screen and clear of the composer, and the two cards that
 * point at something (the row menu, the hide button) draw their arrow on a real target, on screen and off the
 * card. The look card's switches and the saved place are the same code on every site (tests/tour.test.js).
 */
export async function tourPlatformsCheck() {
  console.log('\n── the first-run tour on kick and youtube ──')
  for (const plat of PLATFORMS.filter((x) => x.name !== 'twitch')) {
    const prof = mkTmp(`hs-ext-tour-${plat.name}-`)
    const c = await launchWithExtension(prof, ['--window-size=1400,900'])
    try {
      await c.route('https://heatsync.org/**', (r: any) => r.abort())
      await c.route(plat.glob, (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(plat.body) }))
      if (!c.serviceWorkers()[0]) await c.waitForEvent('serviceworker', { timeout: 20_000 })
      const p = await c.newPage()
      await p.goto(plat.url, { waitUntil: 'domcontentloaded' })
      await p.waitForSelector('#hs-mc-messages', { timeout: 25_000 })
      const geo = () =>
        p.evaluate(() => {
          const q = (s: string) => document.querySelector(s) as HTMLElement | null
          const box = (s: string) => {
            const e = q(s)
            const r = e?.getBoundingClientRect()
            return r && r.width > 0 && r.height > 0 ? r : null
          }
          const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
          const card = box('#hs-mc-tour')
          const arrow = box('#hs-mc-tour-arrow')
          const bar = box('#hs-mc-inputbar')
          const vw = innerWidth
          const vh = innerHeight
          return {
            n: q('.hs-mc-tour-n')?.textContent || '',
            shown: !!card && !q('#hs-mc-tour')?.hidden,
            cardIn: !!card && card.left >= 0 && card.top >= 0 && card.right <= vw && card.bottom <= vh,
            coversComposer: !!card && !!bar && hit(card, bar),
            arrow: arrow ? { in: arrow.left >= 0 && arrow.top >= 0 && arrow.right <= vw && arrow.bottom <= vh, onCard: !!card && hit(arrow, card) } : null,
            hideBtn: !!box('#hs-mc-collapse-btn'),
            rows: document.querySelectorAll('#hs-mc-messages .hs-mc-msg').length,
          }
        })
      if (!(await until(p, async () => (await geo()).shown, 30_000))) fail(`${plat.name}: the tour card never appeared on a fresh profile`)
      const first = await geo()
      if (first.n !== '1/3') fail(`${plat.name}: the first card reads "${first.n}", want 1/3`)
      if (!first.cardIn) fail(`${plat.name}: the tour card is not fully on screen`)
      if (first.coversComposer) fail(`${plat.name}: the tour card covers the composer`)
      ok(`${plat.name}: the tour opens on card 1/3, on screen and clear of the composer`)

      await p.click('#hs-mc-tour .hs-mc-tour-next')
      const menu = await until(p, async () => {
        const g = await geo()
        // no chat row in this fixture = nothing for the menu card to point at, and then no arrow either
        return g.n === '2/3' && (g.rows === 0 ? !g.arrow : !!g.arrow)
      }, 6000)
      const m = await geo()
      if (!menu) fail(`${plat.name}: the menu card (${m.n}) has ${m.rows} rows and ${m.arrow ? 'an' : 'no'} arrow`)
      if (m.arrow && (!m.arrow.in || m.arrow.onCard)) fail(`${plat.name}: the menu card's arrow is off screen or on the card`)

      await p.click('#hs-mc-tour .hs-mc-tour-next')
      if (!(await until(p, async () => (await geo()).n === '3/3' && !!(await geo()).arrow, 6000))) {
        const g = await geo()
        fail(`${plat.name}: the hide card (${g.n}) draws no arrow${g.hideBtn ? '' : ' (and the hide button is not on screen)'}`)
      }
      const g = await geo()
      if (!g.hideBtn) fail(`${plat.name}: the hide card points at a hide button that is not on screen`)
      if (!g.arrow?.in || g.arrow.onCard) fail(`${plat.name}: the hide card's arrow is off screen or on the card`)
      if (g.coversComposer) fail(`${plat.name}: the hide card covers the composer`)
      ok(`${plat.name}: the hide card points an arrow at the real hide button, on screen and off the card`)
    } finally {
      await closeContext(c, `tour-${plat.name}`, prof)
      rmSync(prof, { recursive: true, force: true })
    }
  }
}
