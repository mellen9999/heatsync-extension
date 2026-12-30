/**
 * One emote draws at one height, whichever way the server names it (parity with the site's mobile fix, 12-30).
 *
 * nl_kripp, 12-30 17:59Z: ennortix's line carried `ouhh` as an `hs` ref (`{p:'hs', id:<hash>, url:<7tv 1x file>}`) and
 * mellen's line, right after, as a `7tv` ref (`{p:'7tv', id}`). Same picture (a 31x32 static webp), and the first drew
 * at about half size on a phone. Here both lines come over /api/recent-messages exactly as the server sent them
 * (tests/fixtures/emote-size-ouhh-1230.json) in a real browser against the BUILT extension, at the picture's own
 * pixel density, at 2x, and at 2x / 2.625x with the 2x-4x files failing (the site drew the 1x fallback at half size there):
 * every ouhh must draw at the row's emote height, equal across the two lines.
 *
 *   bun run build.js chrome --minify && bun scripts/render-emote-history-size.ts
 */
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const FIX = JSON.parse(readFileSync(join(import.meta.dir, '..', 'tests', 'fixtures', 'emote-size-ouhh-1230.json'), 'utf8'))
const file = (rung: string) => readFileSync(join(import.meta.dir, '..', 'tests', 'fixtures', 'ouhh', `${rung}.webp`))
const CORS = { 'access-control-allow-origin': '*' }
const html =
  '<!doctype html><html><head><title>fixture</title></head><body style="margin:0"><div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div></body></html>'
const CH: string = FIX.channel
const [HS_ID, TV_ID] = Object.keys(FIX.emote_refs)

const failures: string[] = []
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) failures.push(msg)
}

const irc = startMockIrc()
if (!irc) {
  console.log('SKIPPED — openssl missing, no cert for the mock irc server')
  process.exit(0)
}
// the second pair has the 2x/3x/4x files answer 404 (a rung that fails at the phone's density, nl_kripp 12-30: the site
// then drew the 1x file at half size); the picture must still come at the row's height, from the 1x or from heatsync's copy
for (const [dsf, rungsFail] of [[1, false], [2, false], [2, true], [2.625, true]] as [number, boolean][]) {
  const prof = mkTmp('hs-ext-histsize-')
  const c = await launchWithExtension(
    prof,
    [
      '--window-size=1500,1100',
      `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
      '--ignore-certificate-errors',
      '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
    ],
    { viewport: { width: 1500, height: 1000 }, deviceScaleFactor: dsf },
  )
  try {
    await c.route('https://heatsync.org/api/recent-messages/**', (r: any) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({ messages: FIX.messages, emote_refs: FIX.emote_refs }),
      }),
    )
    await c.route('https://heatsync.org/**', (r: any) => (r.request().url().includes('/api/recent-messages/') ? r.fallback() : r.abort()))
    for (const h of ['https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**'])
      await c.route(h, (r: any) => r.abort())
    // the picture is the real file at the rung asked for
    await c.route('https://cdn.7tv.app/**', (r: any) => {
      const rung = r.request().url().match(/\/(\dx)\.webp/)?.[1] ?? '1x'
      if (rungsFail && rung !== '1x') return r.fulfill({ status: 404, body: '', headers: CORS })
      return r.fulfill({ status: 200, contentType: 'image/webp', body: file(rung), headers: CORS })
    })
    // heatsync's copy of a picture the provider's cdn failed (the page-wide fallback): the 1x file
    await c.route('https://heatsync.org/api/emotes/cdn**', (r: any) =>
      r.fulfill({ status: 200, contentType: 'image/webp', body: file('1x'), headers: CORS }),
    )
    await c.route(`https://www.twitch.tv/${CH}`, (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: html }))
    await c.addCookies([
      { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
    ])
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    const store = await c.newPage()
    await store.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await store.evaluate(async (ch: string) => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        heatsync_multichat: { channels: [{ id: ch, twitch: ch, kick: '', youtube: '' }] },
        user_info: { username: 'probeuser' },
        global_emotes: [],
      })
    }, CH)
    const seen: string[] = []
    c.on('request', (rq: any) => rq.url().includes('cdn.7tv.app') && seen.push(`${rq.url().slice(-26)}`))
    const p = await c.newPage()
    await p.goto(`https://www.twitch.tv/${CH}`, { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-messages', { timeout: 30_000 })
    const rowOf = (mid: string) => `#hs-mc-messages .hs-mc-msg[data-msg-id="${mid}"]`
    for (let w = 0; w < 30_000 && !((await p.$(rowOf(HS_ID))) && (await p.$(rowOf(TV_ID)))); w += 400) await p.waitForTimeout(400)
    await p.waitForTimeout(6000)
    const read = (mid: string) =>
      p.evaluate(async (sel: string) => {
        const img = document.querySelector(`${sel} .hs-mc-text img.hs-mc-emote`) as HTMLImageElement | null
        if (!img) return null
        // a lazy picture below the fold has not been asked for: ask now, and read it decoded
        img.loading = 'eager'
        img.scrollIntoView()
        await Promise.race([img.decode().catch(() => {}), new Promise((r) => setTimeout(r, 8000))])
        await new Promise((r) => setTimeout(r, 600))
        const cs = getComputedStyle(img)
        const r = img.getBoundingClientRect()
        const row = document.querySelector(sel) as HTMLElement
        const name = row.querySelector('.hs-mc-user')!
        const rg = document.createRange()
        rg.selectNodeContents(name)
        const t = rg.getBoundingClientRect()
        return {
          h: parseFloat(cs.height),
          w: parseFloat(cs.width),
          box: r.height,
          nat: [img.naturalWidth, img.naturalHeight],
          d: r.top + r.height / 2 - (t.top + t.height / 2),
          src: img.currentSrc.slice(-20),
          html: img.outerHTML.slice(0, 260),
          wrap: img.closest('.hs-mc-emote-wrapper')?.getAttribute('style') || '',
        }
      }, rowOf(mid))
    const a = await read(HS_ID)
    const b = await read(TV_ID)
    console.log(`  @${dsf}x${rungsFail ? ' rungs 404' : ''} 7tv requests: ${seen.join(' ')}`)
    console.log(`  @${dsf}x${rungsFail ? ' rungs 404' : ''} hs ref  :`, JSON.stringify(a))
    console.log(`  @${dsf}x${rungsFail ? ' rungs 404' : ''} 7tv ref :`, JSON.stringify(b))
    check(!!a && !!b, `@${dsf}x${rungsFail ? ' rungs 404' : ''} both lines draw the emote`)
    if (a && b) {
      check(Math.abs(a.h - b.h) <= 0.5 && Math.abs(a.w - b.w) <= 0.5, `@${dsf}x${rungsFail ? ' rungs 404' : ''} the hs ref draws the size of the 7tv ref (${a.w}x${a.h} vs ${b.w}x${b.h})`)
      check(Math.abs(a.h - 32) <= 0.5, `@${dsf}x${rungsFail ? ' rungs 404' : ''} the hs ref is the row's emote height (${a.h}px, want 32)`)
      check(a.nat[0] > 0 && b.nat[0] > 0, `@${dsf}x${rungsFail ? ' rungs 404' : ''} both pictures decoded (${a.nat} / ${b.nat})`)
      check(Math.abs(a.w - 31) <= 1, `@${dsf}x${rungsFail ? ' rungs 404' : ''} a 31x32 picture draws 31 wide at 32 high (${a.w}x${a.h})`)
    }
  } finally {
    try {
      await Promise.race([c.close(), new Promise((r) => setTimeout(r, 8000))])
    } catch (_) {}
    rmSync(prof, { recursive: true, force: true })
  }
}
irc.stop()
if (failures.length) {
  console.error(`\n✗ ${failures.length} history emote size check(s) failed`)
  process.exit(1)
}
console.log('\n✓ history emote size checks passed')
process.exit(0)
