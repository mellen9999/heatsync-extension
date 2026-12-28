/**
 * The firefox twin of render-box-buttons.ts: in real Firefox (the MV2 add-on, built to dist/firefox), the + and the
 * heatsync button are squares as tall as the box and their glyphs fill most of them (the ink of the plus and the logo
 * over the button's inner height, 70 to 82%).
 *
 *   bun run build.js firefox --minify --no-test && bun scripts/render-box-buttons-firefox.ts
 *
 * Opt-in like render-firefox.ts (firefox, geckodriver, openssl and certutil).
 */
import { startSession } from './e2e/s30-driver'
import { haveCertTools, startFixtureWeb } from './lib/ff-web'
import { assertFirefoxBuilt, FF_EXT_DIR } from './lib/firefox'
import { FILL, PLUS, readInk, ratios } from './render/box-button-ink'

const before = !!process.env.HS_BOX_BEFORE
const CH = 'probechan'
const failures: string[] = []
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond && !before) failures.push(msg)
}
if (!process.env.FF_EXT_DIR) assertFirefoxBuilt()
const EXT = process.env.FF_EXT_DIR || FF_EXT_DIR
if (!haveCertTools()) {
  console.log("! SKIPPED: openssl and certutil (nss-tools) are needed for the fixture web's certificate")
  process.exit(0)
}
const deadline = setTimeout(() => {
  console.error('✗ firefox box button run exceeded 6 min: killed')
  process.exit(124)
}, 6 * 60_000)
deadline.unref()

const web = startFixtureWeb()
const s = await startSession(EXT, { profile: web.profile, prefs: web.prefs })
try {
  await s.store({ heatsync_multichat: { channels: [{ id: CH, twitch: CH, kick: '', youtube: '' }] }, user_info: { username: 'probeuser' } })
  await s.main.goto('https://www.twitch.tv/__prime')
  await s.main.goto(`https://www.twitch.tv/${CH}`)
  for (let i = 0; i < 120 && !(await s.main.evaluate(() => !!document.getElementById('hs-mc-input')).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 500))
  for (const size of ['', '28px', '21px']) {
    await s.main.evaluate((size: string) => {
      const bar = document.getElementById('hs-mc-inputbar') as HTMLElement
      if (size) bar.style.setProperty('--hs-emote-size', size)
      else bar.style.removeProperty('--hs-emote-size')
    }, size)
    const ink = await s.main.evaluate(readInk)
    const r = ratios(ink)
    console.log(`  firefox ${size || '32px'}: box ${ink.box}px, buttons ${ink.plusBtn.w}x${ink.plusBtn.h} / ${ink.logoBtn.w}x${ink.logoBtn.h}; plus ink ${ink.plusInk.h.toFixed(1)}x${ink.plusInk.w.toFixed(1)} (range box ${ink.plusRange.h.toFixed(1)}) = ${(r.plusH * 100).toFixed(0)}% x ${(r.plusW * 100).toFixed(0)}%; logo ${ink.logoInk.h.toFixed(1)} = ${(r.logoH * 100).toFixed(0)}%`)
    if (before) continue
    check(ink.plusBtn.h === ink.box && ink.logoBtn.h === ink.box && ink.plusBtn.w === ink.box && ink.logoBtn.w === ink.box, `firefox ${size || '32px'}: both buttons are squares as tall as the box (${ink.box}px)`)
    check(r.plusH >= PLUS.min && r.plusH <= PLUS.max, `firefox ${size || '32px'}: the plus inks ${(r.plusH * 100).toFixed(0)}% of its button`)
    check(r.logoH >= FILL.min && r.logoH <= FILL.max, `firefox ${size || '32px'}: the logo fills ${(r.logoH * 100).toFixed(0)}% of its button`)
  }
  const errs = await s.ff.addonErrors()
  check(!errs.length, `firefox: the add-on logged no errors ${JSON.stringify(errs.slice(0, 2))}`)
} finally {
  await s.close()
  web.stop()
}
if (failures.length) {
  console.error(`\n✗ ${failures.length} firefox box button check(s) failed`)
  process.exit(1)
}
console.log('\n✓ firefox box button checks done')
process.exit(0)
