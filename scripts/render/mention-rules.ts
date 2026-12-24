import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { launchWithExtension } from '../lib/chromium'
import { PLATFORMS, closeContext, errors, fail, fixtureHtml, observe, ok, until } from './lib'
import { mkTmp } from '../lib/tmp'

/**
 * A word alert shows what it would have caught in the last 24h before you save it.
 *
 * The site does this (settings > alerts > preview, POST /api/mention-rules/preview) and the
 * extension's rule editor armed blind. What a source test cannot say, and this does in the real
 * settings page against a mocked endpoint:
 *
 *  1. typing a word fires NO request; the preview button does, once, with just the rule's
 *     query (type, pattern, channels, platforms, case) and the count and sample lines show in
 *     the site's words
 *  2. enter in the pattern box previews too, and a changed rule drops the old answer
 *  3. the endpoint failing is one plain line, and the rule still saves
 */
export async function mentionRulesPreviewCheck() {
  console.log('\n── a word alert previews its last 24h before it is armed ──')
  const prof = mkTmp('hs-ext-mrprev-')
  const c = await launchWithExtension(prof, ['--window-size=1500,900'])
  try {
    const previews: any[] = []
    const posts: any[] = []
    let previewStatus = 200
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
    }
    const json = (r: any, status: number, body: unknown) =>
      r.fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) })
    // routes match last-registered-first: the blanket abort goes down first
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route('https://heatsync.org/api/mention-rules**', (r: any) => {
      const req = r.request()
      const path = new URL(req.url()).pathname
      if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors })
      if (path === '/api/mention-rules/preview') {
        previews.push(req.postDataJSON())
        if (previewStatus !== 200) return json(r, previewStatus, { error: 'preview failed' })
        return json(r, 200, {
          hits: 3,
          hours: 24,
          exact: true,
          samples: [
            { platform: 'twitch', channel: 'probechan', username: 'u1', display_name: 'Probe1', message: 'pog that was a <b>pog</b>' },
            { platform: 'kick', channel: 'other', username: 'u2', display_name: null, message: 'pog' },
          ],
        })
      }
      if (path === '/api/mention-rules/hits') return json(r, 200, { hits: [] })
      if (path === '/api/mention-rules/test') return json(r, 200, { matched: false })
      if (req.method() === 'POST') {
        posts.push(req.postDataJSON())
        return json(r, 200, { rule: { id: 1 } })
      }
      return json(r, 200, { rules: [], limit: 5, plus: false, plus_limit: 50 })
    })
    await c.route(PLATFORMS[0].glob, (r: any) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }),
    )
    await c.addCookies([{ name: 'auth', value: 'harnesstoken0000', domain: 'heatsync.org', path: '/', secure: true }])

    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the word alert preview check')

    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(async () => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        auth_token: 'harnesstoken0000',
        heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
      })
    })
    await seed.close()

    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`mention rules preview: ${String(e).slice(0, 300)}`))
    await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('.hs-mc-tab[data-tab="settings"]', { timeout: 25_000 })
    await p.click('.hs-mc-tab[data-tab="settings"]')
    await p.click('.hs-mc-set-subtab[data-set-subtab="notifs"]')
    await p.waitForSelector('.hs-mc-mr-form [data-mr-field="pattern"]', { timeout: 15_000 })
    // loading redraws the tab once; type only into a form that has held still
    const quiet = async () => {
      await p.evaluate(() => document.querySelector('.hs-mc-mr-form')?.setAttribute('data-probe', '1'))
      await observe(p, 1500, 'this IS the quiet-stretch detector: a redraw inside it drops the probe')
      return p.evaluate(() => document.querySelector('.hs-mc-mr-form')?.getAttribute('data-probe') === '1')
    }
    if (!(await until(p, quiet, 15_000))) fail('the rule form kept redrawing; it never held still')
    const text = () => p.evaluate(() => document.querySelector('.hs-mc-mr-preview')?.textContent || '')

    // ── typing fires nothing; the button fires one ─────────────────────────
    await p.fill('.hs-mc-mr-form [data-mr-field="pattern"]', 'pog')
    await p.type('.hs-mc-mr-form [data-mr-field="pattern"]', 'gers', { delay: 40 })
    await p.fill('.hs-mc-mr-form [data-mr-field="pattern"]', 'pog')
    await observe(p, 800, 'a request fired by typing would land inside this stretch')
    if (previews.length) fail(`typing a word sent ${previews.length} preview request(s); only the button may`)
    ok('typing a word fires no request')

    await p.click('.hs-mc-mr-form [data-mr-action="preview"]')
    if (!(await until(p, async () => (await text()).includes('3 hits in the last 24h'), 10_000))) {
      fail(`the preview never showed its count in the site's words, got ${JSON.stringify(await text())}`)
    }
    if (previews.length !== 1) fail(`one click sent ${previews.length} preview requests`)
    const want = { rule_type: 'word', pattern: 'pog', channels: null, platforms: null, case_sensitive: false }
    if (JSON.stringify(previews[0]) !== JSON.stringify(want)) {
      fail(`the preview asked ${JSON.stringify(previews[0])}, expected exactly ${JSON.stringify(want)}`)
    }
    const shown = await text()
    if (!shown.includes('[T] #probechan Probe1: pog that was a <b>pog</b>')) fail(`the first sample line is wrong: ${JSON.stringify(shown)}`)
    if (!shown.includes('[K] #other u2: pog')) fail(`the second sample line is wrong: ${JSON.stringify(shown)}`)
    const injected = await p.evaluate(() => document.querySelectorAll('.hs-mc-mr-preview b').length)
    if (injected) fail('a chat line in the preview rendered as markup')
    ok('the button asks once with just the rule, and the count and sample lines show, escaped')

    // ── enter previews; changing the rule drops the old answer ─────────────
    await p.fill('.hs-mc-mr-form [data-mr-field="pattern"]', 'kappa')
    await p.press('.hs-mc-mr-form [data-mr-field="pattern"]', 'Enter')
    if (!(await until(p, () => previews.length === 2, 10_000))) fail('enter in the pattern box did not preview')
    if (previews[1].pattern !== 'kappa') fail(`enter previewed ${JSON.stringify(previews[1])}, not the typed word`)
    // the request leaving is not the answer landing: on a slow box the busy line is still up
    if (!(await until(p, async () => (await text()).includes('3 hits in the last 24h'), 10_000))) {
      fail(`the "kappa" preview never landed, got ${JSON.stringify(await text())}`)
    }
    ok('enter in the pattern box previews the typed word')

    await p.fill('.hs-mc-mr-form [data-mr-field="pattern"]', 'lul')
    await p.click('.hs-mc-mr-form [data-mr-action="test"]')
    await observe(p, 400, 'the form redraws from state after the click')
    if (await text()) fail('a preview of "kappa" still showed after the rule became "lul"')
    ok('a changed rule drops the answer that was for the old one')

    // ── the endpoint failing is one plain line, and the rule still saves ────
    previewStatus = 500
    await p.click('.hs-mc-mr-form [data-mr-action="preview"]')
    if (!(await until(p, async () => (await text()).includes('preview failed'), 10_000))) {
      fail(`a failing endpoint showed ${JSON.stringify(await text())}, not a plain failure line`)
    }
    await p.click('.hs-mc-mr-form [data-mr-action="save"]')
    if (!(await until(p, () => posts.length === 1, 10_000))) fail('a failed preview blocked saving the rule')
    if (posts[0].pattern !== 'lul') fail(`the save sent ${JSON.stringify(posts[0])}`)
    ok('a failing endpoint is one plain line, and the rule still saves')
  } finally {
    await closeContext(c, 'mention rules preview', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}
