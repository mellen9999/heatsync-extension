import { launchWithExtension } from '../lib/chromium'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, closeContext, errors, fail, fixtureHtml, ok } from './lib'

/**
 * A finger never hovers, so on a touch screen a setting's explanation (the hover tooltip) is unreachable.
 * In the real settings panel, on a touch-enabled page: a tap on the dotted label opens the tip as plain text
 * inside its row (not a floating box), a second tap closes it, another label closes the first, the tap does
 * not flip the setting, Enter on the focused label opens it, and a mouse hover still floats the old tooltip.
 */
export async function settingsLabelTipCheck() {
  console.log('\n── setting label tip: a tap explains it, a mouse hovers ──')
  const prof = mkTmp('hs-ext-labeltip-')
  const c = await launchWithExtension(prof, ['--window-size=1500,900'], { hasTouch: true, viewport: { width: 1500, height: 900 } })
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route(PLATFORMS[0].glob, (r: any) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }),
    )
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the label-tip check')
    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    // @ts-ignore — extension page
    await seed.evaluate(() => chrome.storage.local.set({ hs_tour_seen: true, heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] }, user_info: { username: 'probeuser' } }))
    await seed.close()

    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`label-tip: ${String(e).slice(0, 300)}`))
    await p.goto(PLATFORMS[0].url, { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
    await p.evaluate(() => (document.querySelector('button.hs-mc-util-btn[title="settings"]') as HTMLElement).click())
    // a toggle row: its pill is the one control that flips, its label explains
    const LABEL = '.hs-mc-setting-row:has(.hs-mc-toggle-pill) .hs-mc-setting-label[data-tip]:visible'
    await p.waitForSelector(LABEL, { timeout: 15_000 })
    // the panel draws once more when the account and emotes land (a re-draw closes an open tip, as it does any), so let it finish
    await p.waitForTimeout(2500)
    const tap = async (n: number) => {
      // the tight settings page puts the first switch rows below the first screen: a person scrolls to a row before tapping it
      await p.locator(LABEL).nth(n).scrollIntoViewIfNeeded()
      const b = await p.locator(LABEL).nth(n).boundingBox()
      if (!b) fail(`label ${n} has no box`)
      await p.touchscreen.tap(b!.x + 4, b!.y + b!.height / 2)
      await p.waitForTimeout(150)
    }
    const state = (n: number) =>
      p.evaluate((i: number) => {
        const l = [...document.querySelectorAll('.hs-mc-setting-row:has(.hs-mc-toggle-pill) .hs-mc-setting-label[data-tip]')].filter((e) => (e as HTMLElement).getClientRects().length)[i] as HTMLElement
        const row = l.closest('.hs-mc-setting-row') as HTMLElement
        const tip = row.querySelector(':scope > .hs-label-tip') as HTMLElement | null
        const pill = row.querySelector('.hs-mc-toggle-pill') as HTMLElement
        const lb = l.getBoundingClientRect()
        const tb = tip?.getBoundingClientRect()
        return {
          tips: document.querySelectorAll('.hs-label-tip').length,
          text: tip?.textContent || '',
          want: l.dataset.tip || '',
          fixed: tip ? getComputedStyle(tip).position === 'fixed' : false,
          under: tb ? tb.top >= lb.bottom - 1 : false,
          width: tb ? Math.round(tb.width) : 0,
          rowWidth: Math.round(row.getBoundingClientRect().width),
          pill: pill.className,
          expanded: l.getAttribute('aria-expanded'),
          floating: !!document.querySelector('#hs-settings-tip.visible'),
        }
      }, n)

    // every tipped label in every settings page is plain words: none holds a control, so a button role around it nests nothing
    const subs: string[] = await p.evaluate(() => [...document.querySelectorAll('.hs-mc-set-subtab[data-set-subtab]')].map((e: any) => e.dataset.setSubtab))
    for (const sub of subs) {
      await p.evaluate((x: string) => (document.querySelector(`.hs-mc-set-subtab[data-set-subtab="${x}"]`) as HTMLElement).click(), sub)
      await p.waitForTimeout(400)
      const bad = await p.evaluate(() =>
        [...document.querySelectorAll('.hs-mc-setting-label[data-tip]')]
          .filter((l) => l.querySelector('input, select, textarea, button, a[href]') || l.getAttribute('role') !== 'button')
          .map((l) => (l.textContent || '').slice(0, 30)),
      )
      if (bad.length) fail(`settings › ${sub}: tipped labels that hold a control or are not armed: ${JSON.stringify(bad)}`)
    }
    ok(`no tipped label on ${subs.length} settings pages holds a control, all are reachable buttons`)
    await p.evaluate(() => (document.querySelector('.hs-mc-set-subtab[data-set-subtab]') as HTMLElement).click())
    await p.waitForTimeout(500)
    await p.waitForSelector(LABEL, { timeout: 15_000 })

    const before = await state(0)
    await tap(0)
    const open = await state(0)
    if (open.tips !== 1) fail(`a tap on the label should open one inline tip, there are ${open.tips}`)
    if (!open.text || open.text !== open.want) fail(`the tip should read the label's own text, got ${JSON.stringify(open.text)}`)
    if (open.fixed || !open.under) fail(`the tip should sit in the flow under the label (fixed=${open.fixed}, under=${open.under})`)
    if (open.floating) fail('a tap left the floating hover tooltip up')
    if (open.pill !== before.pill) fail(`a tap on the label flipped the setting (${before.pill} → ${open.pill})`)
    if (open.expanded !== 'true') fail(`aria-expanded should be true, got ${open.expanded}`)
    ok(`a tap opens the tip in the row (${open.width}px wide, under the label), nothing floats, the setting stays`)

    await tap(0)
    if ((await state(0)).tips !== 0) fail('a second tap should close the tip')
    ok('a second tap closes it')

    await tap(0)
    await tap(1)
    const second = await state(1)
    if (second.tips !== 1 || second.text !== second.want) fail('opening another label should leave exactly its own tip')
    if ((await state(0)).expanded !== 'false') fail('the first label should read collapsed once another opens')
    ok('another label closes the first')
    await tap(1)

    await p.locator(LABEL).nth(2).focus()
    await p.keyboard.press('Enter')
    if ((await state(2)).tips !== 1) fail('Enter on the focused label should open its tip')
    await p.keyboard.press('Enter')
    if ((await state(2)).tips !== 0) fail('Enter again should close it')
    ok('Enter on the focused label opens and closes it')

    // a mouse still gets the floating tooltip, and a mouse click makes no inline tip
    await p.mouse.click(2, 2) // the mouse's own press: hover is gated on the last press being a finger's
    await p.waitForTimeout(80)
    await p.locator(LABEL).nth(3).hover()
    await p.waitForSelector('#hs-settings-tip.visible', { timeout: 5000 }).catch(() => fail('a mouse hover on the label should still float the tooltip'))
    await p.mouse.move(2, 2)
    ok('a mouse hover still floats the old tooltip')
  } finally {
    await closeContext(c, 'label-tip', prof)
  }
}

if (import.meta.main) {
  await settingsLabelTipCheck()
  console.log(errors.length ? `✗ ${errors.length} page errors` : '✓ settings label tip')
  process.exit(errors.length ? 1 : 0)
}
