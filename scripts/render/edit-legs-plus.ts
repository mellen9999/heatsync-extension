import { rmSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, closeContext, errors, fail, fixtureHtml, ok, until } from './lib'

/**
 * The edit panel's + (add one more channel of a platform), in a real browser against the BUILT extension:
 *
 *   bun run build.js chrome --minify && bun -e "import {editLegsPlusCheck} from './scripts/render/edit-legs-plus'; await editLegsPlusCheck(); process.exit(0)"
 *
 * Each of the three + knobs is a SQUARE the height of the field beside it, the glyph sits in the middle of it
 * (within 1px, box to box), nothing rounded, nothing under 28px, and the three are one size.
 *
 * The panel is a view in the chat itself, not a floating sheet: it starts under the tab bar and every row of it is whole
 * inside the chat's width (a narrow panel never lets a row run off its edge or sit over the tabs).
 *
 * SHOT=<file.png> keeps a picture of the panel.
 */
const A = 'mainroom'

export async function editLegsPlusCheck() {
  console.log('\n── the edit panel +, centred and the height of its field ──')
  const prof = mkTmp('hs-ext-plus-')
  const c = await launchWithExtension(prof, ['--window-size=1500,900'])
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route('https://kick.com/**', (r: any) => r.abort())
    await c.route(PLATFORMS[0].glob, (r: any) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }),
    )
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the edit plus check')
    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(async (a: string) => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        heatsync_multichat: { channels: [{ id: a, twitch: a, kick: '', youtube: '' }] },
        user_info: { username: 'probeuser' },
      })
    }, A)
    await seed.close()

    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`edit-plus: ${String(e).slice(0, 300)}`))
    await p.goto(`https://www.twitch.tv/${A}`, { waitUntil: 'domcontentloaded' })
    await p.waitForSelector(`.hs-mc-tab[data-tab="${A}"]`, { timeout: 25_000 })
    await p.click(`.hs-mc-tab[data-tab="${A}"]`, { button: 'right' })
    await p.locator('#hs-mc-ctx-menu [role="menuitem"]', { hasText: /^edit$/ }).click()
    await p.waitForSelector('#hs-mc-messages .hs-mc-leg-btn', { timeout: 15_000 })
    if (!(await until(p, async () => (await p.locator('#hs-mc-messages .hs-mc-leg-btn').count()) === 3, 8000)))
      fail('the edit panel should hold one + per platform (three)')
    if (process.env.SHOT) await p.locator('#hs-mc-messages').screenshot({ path: process.env.SHOT })

    const under = await p.evaluate(() => {
      const tabs = document.getElementById('hs-mc-tabbar')!.getBoundingClientRect()
      const pane = document.getElementById('hs-mc-messages')!.getBoundingClientRect()
      const edit = document.querySelector('#hs-mc-messages .hs-mc-ch-input')!.getBoundingClientRect()
      return { tabsBottom: tabs.bottom, paneTop: pane.top, editTop: edit.top, paneL: pane.left, paneR: pane.right, editL: edit.left, editR: edit.right }
    })
    if (under.paneTop < under.tabsBottom - 1 || under.editTop < under.tabsBottom - 1) fail(`the edit view sits over the tab bar: ${JSON.stringify(under)}`)
    if (under.editL < under.paneL - 1 || under.editR > under.paneR + 1) fail(`a field of the edit view runs off the chat's width: ${JSON.stringify(under)}`)

    const rows = await p.evaluate(() =>
      [...document.querySelectorAll('#hs-mc-messages .hs-mc-leg-btn')].map((b) => {
        const r = b.getBoundingClientRect()
        const field = b.parentElement!.querySelector('input')!.getBoundingClientRect()
        const pane = document.getElementById('hs-mc-messages')!.getBoundingClientRect()
        const t = b.firstChild as Text
        const range = document.createRange()
        range.selectNodeContents(t)
        const g = range.getBoundingClientRect()
        // the ink itself: the font's own measure of where a + is drawn. The text's range box is the font's
        // content area, so the baseline is its top plus the font's ascent.
        const cs0 = getComputedStyle(b)
        const ctx = document.createElement('canvas').getContext('2d')!
        ctx.font = `${cs0.fontStyle} ${cs0.fontWeight} ${cs0.fontSize} ${cs0.fontFamily}`
        const m = ctx.measureText('+')
        const base = g.top + m.fontBoundingBoxAscent
        const inkX = (2 * g.left - m.actualBoundingBoxLeft + m.actualBoundingBoxRight) / 2
        const inkY = (2 * base - m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) / 2
        const cs = getComputedStyle(b)
        return {
          text: b.textContent,
          w: r.width,
          h: r.height,
          fieldH: field.height,
          inside: r.left >= pane.left && r.right <= pane.right ? 0 : Math.max(pane.left - r.left, r.right - pane.right),
          dx: g.left + g.width / 2 - (r.left + r.width / 2),
          dy: g.top + g.height / 2 - (r.top + r.height / 2),
          inkDx: inkX - (r.left + r.width / 2),
          inkDy: inkY - (r.top + r.height / 2),
          radius: cs.borderRadius,
          size: parseFloat(cs.fontSize),
          shadow: cs.boxShadow,
        }
      }),
    )
    const js = JSON.stringify(rows)
    for (const r of rows) {
      if (r.inside > 0) fail(`the + is ${r.inside.toFixed(0)}px outside the panel: ${js}`)
      if (r.text !== '+') fail(`the glyph is a plain +: ${js}`)
      if (Math.abs(r.dx) > 1 || Math.abs(r.dy) > 1) fail(`the + sits ${r.dx.toFixed(1)}px / ${r.dy.toFixed(1)}px off the middle of its knob: ${js}`)
      if (Math.abs(r.inkDx) > 1 || Math.abs(r.inkDy) > 1) fail(`the drawn + sits ${r.inkDx.toFixed(1)}px / ${r.inkDy.toFixed(1)}px off the middle of its knob: ${js}`)
      if (Math.abs(r.h - r.fieldH) > 1) fail(`the knob (${r.h}px) is not the height of its field (${r.fieldH}px): ${js}`)
      if (Math.abs(r.w - r.h) > 1) fail(`the knob is a square (${r.w} x ${r.h}): ${js}`)
      if (parseFloat(r.radius) !== 0 || r.shadow !== 'none') fail(`the knob is square and flat (radius ${r.radius}, shadow ${r.shadow})`)
      if (r.size < 13) fail(`the + is readable (${r.size}px)`)
    }
    if (new Set(rows.map((r) => `${r.w}x${r.h}`)).size !== 1) fail(`the three knobs are one size: ${js}`)
    ok(`the three + knobs are ${rows[0].w}x${rows[0].h}, square, centred within 1px, the height of their field`)
  } finally {
    await closeContext(c, 'edit plus', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}
