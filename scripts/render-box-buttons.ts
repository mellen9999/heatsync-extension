/**
 * The + and the heatsync button fill the message box's height: square (as wide as the box is tall), the plus and the
 * logo big against it, and hover/active white with black text. Real chromium against the BUILT extension (twitch is
 * never contacted: the page is a local fixture, the chat a local wss mock), on the overlay and on the popout, at
 * the 32px emote size and a smaller one.
 *
 *   bun run build.js chrome --minify --no-test && bun scripts/render-box-buttons.ts
 *
 * HS_BOX_BEFORE=1 prints the numbers and skips the checks (to compare a build from before the change).
 */
import { rmSync } from 'node:fs'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'
import { FILL, PLUS, readInk, ratios } from './render/box-button-ink'

const html =
  '<!doctype html><html><head><title>fixture</title></head><body style="margin:0"><div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div></body></html>'
const before = !!process.env.HS_BOX_BEFORE
const failures: string[] = []
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond && !before) failures.push(msg)
}

const irc = startMockIrc()
if (!irc) {
  console.log('SKIPPED — openssl missing, no cert for the mock irc server')
  process.exit(0)
}
const prof = mkTmp('hs-ext-boxbtn-')
const c = await launchWithExtension(prof, [
  '--window-size=1500,1100',
  `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
  '--ignore-certificate-errors',
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
])
const errors: string[] = []
try {
  await c.route('https://heatsync.org/**', (r: any) => r.abort())
  for (const h of ['https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**', 'https://cdn.7tv.app/**'])
    await c.route(h, (r: any) => r.abort())
  await c.route('https://www.twitch.tv/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: html }))
  await c.addCookies([
    { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
    { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
  ])
  let sw = c.serviceWorkers()[0]
  if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const store = await c.newPage()
  await store.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
  await store.evaluate(async () => {
    // @ts-ignore — extension page
    await chrome.storage.local.set({
      heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
      user_info: { username: 'probeuser' },
      global_emotes: [],
    })
  })

  const measure = (p: any, size: string) =>
    p.evaluate((size: string) => {
      const bar = document.getElementById('hs-mc-inputbar')!
      if (size) bar.style.setProperty('--hs-emote-size', size)
      void bar.offsetHeight
      const r = (el: Element | null) => {
        const b = el?.getBoundingClientRect()
        return b ? { w: b.width, h: b.height } : null
      }
      const att = document.getElementById('hs-mc-attach-btn')!
      const emo = document.getElementById('hs-mc-emote-btn')!
      return {
        box: r(document.getElementById('hs-mc-input')),
        plus: r(att),
        logo: r(emo),
        logoImg: r(emo.querySelector('img')),
        plusFont: getComputedStyle(att).fontSize,
        radius: [getComputedStyle(att).borderRadius, getComputedStyle(emo).borderRadius],
      }
    }, size)
  const colours = async (p: any, sel: string, how: 'hover' | 'active') => {
    const el = await p.$(sel)
    const bb = await el.boundingBox()
    await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2)
    if (how === 'active') await p.mouse.down()
    await p.waitForTimeout(100)
    const out = await p.evaluate((sel: string) => {
      const s = getComputedStyle(document.querySelector(sel)!)
      return { bg: s.backgroundColor, fg: s.color }
    }, sel)
    if (how === 'active') await p.mouse.up()
    await p.mouse.move(2, 2)
    return out
  }

  for (const [name, url] of [
    ['overlay', 'https://www.twitch.tv/probechan'],
    // the pop-out is the same page with body.hs-popout (its rules only move the bar: left/right/width), so it is that class on the same bar
    ['popout', 'https://www.twitch.tv/probechan'],
  ]) {
    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(String(e).slice(0, 300)))
    await p.goto(url, { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 30_000 })
    if (name === 'popout') await p.evaluate(() => document.body.classList.add('hs-popout'))
    await p.waitForTimeout(1500)
    const seen = await p.evaluate(() => {
      const bar = document.getElementById('hs-mc-inputbar')
      const r = bar?.getBoundingClientRect()
      return { body: document.body.className.slice(0, 200), display: bar && getComputedStyle(bar).display, bar: r && [r.x, r.y, r.width, r.height], input: !!document.getElementById('hs-mc-input') }
    })
    console.log(`  ${name} page: ${JSON.stringify(seen)}`)
    if (!seen.bar || !seen.bar[3]) {
      check(false, `${name}: the box is on screen`)
      await p.close()
      continue
    }
    for (const size of ['', '28px', '21px']) {
      const m = await measure(p, size)
      const ink = await p.evaluate(readInk)
      const r = ratios(ink)
      console.log(`  ${name} ${size || '32px'} ink: plus ${ink.plusInk.h.toFixed(1)}x${ink.plusInk.w.toFixed(1)} in ${ink.plusBtn.h}px (range box ${ink.plusRange.h.toFixed(1)}) = ${(r.plusH * 100).toFixed(0)}%, logo ${ink.logoInk.h.toFixed(1)} = ${(r.logoH * 100).toFixed(0)}%`)
      if (!before) {
        check(r.plusH >= PLUS.min && r.plusH <= PLUS.max, `${name} ${size || '32px'}: the plus inks ${(r.plusH * 100).toFixed(0)}% of its button`)
        check(r.logoH >= FILL.min && r.logoH <= FILL.max, `${name} ${size || '32px'}: the logo fills ${(r.logoH * 100).toFixed(0)}% of its button`)
      }
      console.log(`  ${name} ${size || '32px'}: ${JSON.stringify(m)}`)
      if (before) continue
      const row = m.box.h
      check(m.plus.h === row && m.logo.h === row, `${name} ${size || '32px'}: both buttons are the box's height (${m.plus.h}, ${m.logo.h} vs ${row})`)
      check(m.plus.w === row && m.logo.w === row, `${name} ${size || '32px'}: both are square (${m.plus.w}, ${m.logo.w})`)
      check(m.radius.every((r: string) => r === '0px'), `${name}: square corners`)
    }
    await p.evaluate(() => document.getElementById('hs-mc-inputbar')!.style.removeProperty('--hs-emote-size'))
    if (name === 'overlay') {
      // sizing aid: the plus's ink per em, so the font-size can be set from it
      const per = await p.evaluate(() => {
        const att = document.getElementById('hs-mc-attach-btn') as HTMLElement
        const cx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D
        cx.font = `${getComputedStyle(att).fontWeight} 100px ${getComputedStyle(att).fontFamily}`
        const m = cx.measureText('+')
        return { inkH: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent, inkW: m.actualBoundingBoxLeft + m.actualBoundingBoxRight, family: getComputedStyle(att).fontFamily }
      })
      console.log(`  plus ink per 100px of font: ${JSON.stringify(per)}`)
      // HS_BOX_SHOTS=dir keeps a picture of each button, to look at where the glyph sits in it
      if (process.env.HS_BOX_SHOTS)
        for (const id of ['hs-mc-attach-btn', 'hs-mc-emote-btn']) await (await p.$(`#${id}`)).screenshot({ path: `${process.env.HS_BOX_SHOTS}/${id}.png` })
    }
    for (const sel of ['#hs-mc-attach-btn', '#hs-mc-emote-btn']) {
      for (const how of ['hover', 'active'] as const) {
        const col = await colours(p, sel, how)
        console.log(`  ${name} ${sel} ${how}: ${JSON.stringify(col)}`)
        if (!before) check(col.bg === 'rgb(255, 255, 255)', `${name} ${sel} ${how}: white background (${col.bg})`)
        if (!before && sel === '#hs-mc-attach-btn') check(col.fg === 'rgb(0, 0, 0)', `${name} ${sel} ${how}: black text (${col.fg})`)
      }
    }
    await p.close()
  }
  check(errors.length === 0, `no page errors (${errors.join(' | ')})`)
} finally {
  try {
    await Promise.race([c.close(), new Promise((r) => setTimeout(r, 8000))])
  } catch (_) {}
  irc.stop()
  rmSync(prof, { recursive: true, force: true })
}
if (failures.length) {
  console.error(`\n✗ ${failures.length} box button check(s) failed`)
  process.exit(1)
}
console.log('\n✓ box button checks done')
process.exit(0)
