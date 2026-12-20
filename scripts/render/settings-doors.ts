import { rmSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, closeContext, errors, fail, fixtureHtml, ok } from './lib'

/**
 * The new rows of the settings panel, in a real browser against the BUILT extension (nothing is
 * contacted: heatsync.org is answered locally).
 *
 *  1. privacy › two plain lines that say where your data is: erase your chat lines (heatsync.org/erase,
 *     no account) and export or delete your account (heatsync.org/settings). Links, new tab, no opener,
 *     found by search, and present in the basic view too (no privacy switch needs to be showing)
 *  2. community mutes: off, found by search ("crowd"); its count row shows only while it is on
 *  3. images from links: three buttons, off / trusted hosts / all links, all links chosen to start,
 *     found by search ("strangers"); it hides with the inline media switch
 */
export async function settingsDoorsCheck() {
  console.log('\n── the privacy doors, community mutes and images-from-links rows ──')
  const prof = mkTmp('hs-ext-doors-')
  const c = await launchWithExtension(prof, ['--window-size=1900,1000'], { viewport: { width: 1700, height: 900 } })
  try {
    const asked: string[] = []
    await c.route('https://heatsync.org/**', (r: any) => {
      const u = new URL(r.request().url())
      if (u.pathname === '/erase' || u.pathname === '/settings') {
        asked.push(u.pathname)
        return r.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><title>${u.pathname}</title>x` })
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
    await seed.evaluate(async () => {
      // @ts-ignore extension page
      await chrome.storage.local.set({
        hs_chat_width: 700,
        hs_tour_seen: true,
        heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
      })
    })
    await seed.close()
    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`settings-doors: ${String(e).slice(0, 300)}`))
    await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('.hs-mc-tab[data-tab="settings"]', { timeout: 25_000 })
    await p.click('.hs-mc-tab[data-tab="settings"]')
    await p.waitForSelector('input.hs-mc-set-search', { timeout: 15_000 })
    const search = async (q: string) => {
      await p.evaluate(() => (document.querySelector('input.hs-mc-set-search') as HTMLInputElement).focus())
      await p.keyboard.press('Control+a')
      await p.keyboard.type(q)
      await p.waitForTimeout(500)
    }

    // ── 1. the doors, in the basic view of the filters pane ──────────────────
    await p.click('.hs-mc-set-subtab[data-set-subtab="filters"]')
    await p.waitForTimeout(600)
    const folds = await p.evaluate(() => ({
      active: document.querySelector('.hs-mc-set-subtab.active')?.getAttribute('data-set-subtab'),
      groups: [...document.querySelectorAll('.hs-mc-settings-group-title')].map((g) => g.textContent),
    }))
    if (!folds.groups.some((g) => /privacy/i.test(g || ''))) fail(`filters pane shows ${JSON.stringify(folds)}`)
    await p.waitForSelector('[data-set-row="door_erase"]', { timeout: 10_000 })
    const doors = await p.evaluate(() =>
      [...document.querySelectorAll('[data-set-row^="door_"] a')].map((a) => ({
        href: (a as HTMLAnchorElement).href,
        target: (a as HTMLAnchorElement).target,
        rel: (a as HTMLAnchorElement).rel,
        text: a.textContent || '',
        group: a.closest('.hs-mc-settings-group')?.querySelector('.hs-mc-settings-group-title')?.textContent || '',
        size: parseFloat(getComputedStyle(a).fontSize),
      })),
    )
    if (doors.length !== 2) fail(`two doors expected in the filters pane: ${JSON.stringify(doors)}`)
    const [erase, account] = doors
    if (erase.href !== 'https://heatsync.org/erase' || account.href !== 'https://heatsync.org/settings')
      fail(`the doors point at ${erase.href} and ${account.href}`)
    for (const d of doors) {
      if (d.target !== '_blank' || !/noopener/.test(d.rel)) fail(`a door opens ${d.target} with rel ${d.rel}`)
      if (!/privacy/i.test(d.group)) fail(`a door sits under ${JSON.stringify(d.group)}, not privacy`)
      if (d.size < 13) fail(`a door is ${d.size}px`)
    }
    if (!erase.text.startsWith('remove your chat lines from the public logs on heatsync.org')) fail(`erase says ${erase.text}`)
    if (!account.text.startsWith('export your data or delete your account on heatsync.org')) fail(`account says ${account.text}`)
    ok(`filters › privacy: two plain lines, ${JSON.stringify(erase.text.slice(0, 40))} and ${JSON.stringify(account.text.slice(0, 40))}`)

    // the full view: signed out the account's four switches give way to ONE line that says why, in the same group
    await p.click('.hs-mc-set-scope-btn')
    await p.waitForTimeout(500)
    const full = await p.evaluate(() => {
      const g = [...document.querySelectorAll('.hs-mc-settings-group')].find((x) =>
        /privacy/i.test(x.querySelector('.hs-mc-settings-group-title')?.textContent || ''),
      )
      return {
        notes: [...(g?.querySelectorAll('.hs-mc-set-note') || [])].map((n) => n.textContent),
        rows: [...(g?.querySelectorAll('[data-set-row]') || [])].map((n) => n.getAttribute('data-set-row')),
      }
    })
    if (full.notes.length !== 1 || !/heatsync account/.test(full.notes[0] || '') || full.rows.length !== 2)
      fail(`the full privacy group signed out is ${JSON.stringify(full)}`)
    ok('full view, signed out: the one "needs a heatsync account" line sits beside the two doors, no switch that looks saved')
    await p.click('.hs-mc-set-scope-btn')
    await p.waitForTimeout(300)

    const popup = c.waitForEvent('page', { timeout: 10_000 })
    await p.click('[data-set-row="door_erase"] a')
    const tab = await popup
    await tab.waitForLoadState('domcontentloaded')
    if (tab.url() !== 'https://heatsync.org/erase') fail(`the erase door opened ${tab.url()}`)
    await tab.close()
    await p.bringToFront()
    ok('a click on the erase line opened heatsync.org/erase in a new tab')

    await search('export my data')
    await p.waitForSelector('.hs-mc-set-search-hdr[data-set-jump^="filters|"]', { timeout: 10_000 })
    if (!(await p.locator('[data-set-row="door_account"]').count())) fail('a search for "export my data" did not find the account line')
    if (await p.locator('[data-set-row="door_erase"]').count()) fail('"export my data" showed the erase line')
    ok('search "export my data" finds the account line and jumps to privacy')
    await search('erase')
    if (!(await p.locator('[data-set-row="door_erase"]').count())) fail('a search for "erase" did not find the erase line')
    ok('search "erase" finds the erase line')
    await p.keyboard.press('Enter') // search box → first result row
    const popup2 = c.waitForEvent('page', { timeout: 10_000 })
    await p.keyboard.press('Enter')
    const tab2 = await popup2
    await tab2.waitForLoadState('domcontentloaded')
    if (tab2.url() !== 'https://heatsync.org/erase') fail(`Enter opened ${tab2.url()}`)
    await tab2.close()
    await p.bringToFront()
    ok('Enter on the found row opened the erase page')

    // ── 2. community mutes ───────────────────────────────────────────────────
    await search('crowd')
    await p.waitForSelector('[data-set-row="hs_community_mutes"]', { timeout: 10_000 })
    const mutesOn = await p.evaluate(() => !!document.querySelector('[data-set-row="hs_community_mutes"] .hs-mc-toggle-pill.active'))
    if (mutesOn) fail('community mutes must start off')
    ok('search "crowd" finds community mutes, off')
    await p.click('[data-set-row="hs_community_mutes"] .hs-mc-toggle-pill')
    await search('muted by at least')
    await p.waitForSelector('[data-set-row="hs_community_mute_threshold"]', { timeout: 10_000 })
    const range = await p.evaluate(() => {
      const r = document.querySelector('[data-set-row="hs_community_mute_threshold"] input[type="range"]') as HTMLInputElement
      return { min: r.min, max: r.max, value: r.value }
    })
    if (range.min !== '2' || range.max !== '500' || range.value !== '25') fail(`the count slider is ${JSON.stringify(range)}`)
    ok('with community mutes on, the count row shows: 2 to 500, 25 to start')

    // ── 3. images from links ─────────────────────────────────────────────────
    await search('strangers')
    await p.waitForSelector('[data-set-row="hs_ext_images"]', { timeout: 10_000 })
    const imgs = await p.evaluate(() =>
      [...document.querySelectorAll('[data-set-row="hs_ext_images"] .hs-mc-size-btn')].map((b) => ({
        text: b.textContent,
        active: b.classList.contains('active'),
      })),
    )
    if (JSON.stringify(imgs) !== JSON.stringify([{ text: 'off', active: false }, { text: 'trusted hosts', active: false }, { text: 'all links', active: true }]))
      fail(`images from links shows ${JSON.stringify(imgs)}`)
    ok('search "strangers" finds images from links: off / trusted hosts / all links, all links chosen')
    await p.click('[data-set-row="hs_ext_images"] .hs-mc-size-btn[data-set-value="trusted"]')
    await p.waitForTimeout(400)
    const stored = await p.evaluate(async () => {
      // @ts-ignore extension storage through the page's bridge is not exposed: read what the row shows
      return document.querySelector('[data-set-row="hs_ext_images"] .hs-mc-size-btn.active')?.textContent
    })
    if (stored !== 'trusted hosts') fail(`after a press the row shows ${stored}`)
    ok('pressing "trusted hosts" moves the choice')
    if (errors.length) fail(`page errors: ${JSON.stringify(errors)}`)
  } finally {
    await closeContext(c, 'settings-doors', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  await settingsDoorsCheck()
  process.exit(0)
}
