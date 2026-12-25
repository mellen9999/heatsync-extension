/**
 * Tab onto an emote whose picture is still downloading, in real Firefox (the MV2 add-on): the chip shows the emote's
 * name until the picture lands, then the picture replaces it. Twice: a plain profile (the name is drawn on a canvas and
 * stands behind the chip) and one with resistFingerprinting on (librewolf, tor: canvas readback is spoofed, so the card
 * would be a white rectangle on the dark box; there the chip draws NO card and only holds its room).
 * The fixture's picture hosts answer after 2s. The chromium twin is render-tab-slow.ts.
 *
 *   bun run build.js firefox --minify && bun scripts/render-tab-slow-firefox.ts
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { scopeSiteModule } from '../scripts/lib/scope-site-module.mjs'
import { KEY, startSession } from './e2e/s30-driver'
import { sleep } from './e2e/lib'
import { haveCertTools, startFixtureWeb } from './lib/ff-web'
import { assertFirefoxBuilt, FF_EXT_DIR } from './lib/firefox'

const CH = 'probechan'
const failures: string[] = []
const check = (cond: unknown, msg: string, detail?: unknown) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) failures.push(`${msg} ${JSON.stringify(detail ?? '').slice(0, 300)}`)
}

if (!process.env.FF_EXT_DIR) assertFirefoxBuilt()
const EXT = process.env.FF_EXT_DIR || FF_EXT_DIR
if (!haveCertTools()) {
  console.log("! SKIPPED: openssl and certutil (nss-tools) are needed for the fixture web's certificate")
  process.exit(0)
}
const deadline = setTimeout(() => {
  console.error('✗ firefox slow-tab run exceeded 6 min: killed')
  process.exit(124)
}, 6 * 60_000)
deadline.unref()

async function until<T>(f: () => Promise<T> | T, ms = 20_000, every = 250): Promise<T | undefined> {
  const t0 = Date.now()
  for (;;) {
    const v = await Promise.resolve(f()).catch(() => undefined)
    if (v) return v
    if (Date.now() - t0 > ms) return undefined
    await sleep(every)
  }
}

async function leg(label: string, spoofed: boolean) {
  console.log(`\n── firefox ${label} ──`)
  const web = startFixtureWeb({ imageDelayMs: 2000 })
  for (let i = 1; i <= 4; i++) web.ffz.push({ id: 7000 + i, name: `SlowFrog${i}` })
  const s = await startSession(EXT, {
    profile: web.profile,
    prefs: { ...web.prefs, ...(spoofed ? { 'privacy.resistFingerprinting': true } : {}) },
  })
  try {
    await s.store({ heatsync_multichat: { channels: [{ id: CH, twitch: CH, kick: '', youtube: '' }] }, user_info: { username: 'probeuser' } })
    await s.main.goto('https://www.twitch.tv/__prime')
    await s.main.goto(`https://www.twitch.tv/${CH}`)
    const up = await until(() => s.main.evaluate(() => !!document.getElementById('hs-mc-input')), 60_000, 500)
    check(up, `${label}: the panel mounted`)
    if (!up) return
    // does this profile really spoof a canvas readback? (the guard is only proven where it does)
    const readback = await s.main.evaluate(() => {
      const c = document.createElement('canvas')
      c.width = c.height = 4
      const g = c.getContext('2d')
      if (!g) return 'no-ctx'
      try { return g.getImageData(0, 0, 1, 1).data[3] } catch (e) { return `throws` }
    })
    console.log(`  · canvas corner alpha on this profile (page context): ${readback}`)
    if (spoofed) {
      // the guard against a spoofed readback, in the page itself (where this browser really spoofs it): the site's module
      // as the build wraps it, asked for a card. Readback lies there, so it must draw none and still hold the room.
      const src = scopeSiteModule(readFileSync(join(import.meta.dir, '..', 'src', 'lib', 'picture-ready.js'), 'utf8'), 'hsPictureReady')
      const page = await s.main.evaluate(async (code: string) => {
        const ready = new Function(`${code}\nreturn hsPictureReady`)()
        const img = document.createElement('img')
        img.alt = 'SlowFrog9'
        document.body.appendChild(img)
        ready.pictureWhenReady(img, 'https://cdn.7tv.app/emote/never-arrives/1x.webp')
        // past the stand-in's wait (STAND_IN_AFTER_MS): the name's room is held by then
        await new Promise((r) => setTimeout(r, ready.STAND_IN_AFTER_MS + 50))
        const out = { pending: img.dataset.pending !== undefined, bg: img.style.backgroundImage, minW: Number.parseInt(img.style.minWidth, 10) || 0, card: ready.nameCard('SlowFrog9') }
        img.remove()
        return out
      }, src)
      check(page.pending && page.bg === '' && page.card === '' && page.minW > 40 && Number(readback) !== 0, `${label}: where readback is spoofed the module draws no card (no white box) and still holds the room`, { page, readback })
    }
    await s.main.click('#hs-mc-input')
    await s.main.type('SlowFr')
    const look = () =>
      s.main.evaluate(() => {
        const img = document.querySelector('#hs-mc-input img.hs-cycling-emote') as HTMLImageElement | null
        if (!img) return null
        return {
          name: img.dataset.emoteName || '',
          broken: img.complete && img.naturalWidth === 0,
          painted: img.complete && img.naturalWidth > 0,
          pending: img.dataset.pending !== undefined,
          card: img.style.backgroundImage.startsWith('url("data:image/png'),
          bg: img.style.backgroundImage.slice(0, 20),
          minW: Number.parseInt(img.style.minWidth, 10) || 0,
          width: Math.round(img.getBoundingClientRect().width),
        }
      })
    const seen: string[] = []
    let held = true
    for (let i = 0; i < 3; i++) {
      await s.main.keys('#hs-mc-input', KEY.tab)
      await sleep(300)
      const v = await look()
      seen.push(`${v?.name}:${v?.painted ? 'pic' : v?.pending ? 'name' : 'EMPTY'}`)
      console.log(`  · step ${i}: ${JSON.stringify(v)}`)
      if (i === 0 && process.env.E2E_OUT) await s.main.shot(`tab-slow-${spoofed ? 'rfp' : 'plain'}`)
      if (!v || v.broken || v.width <= 8 || !(v.painted || (v.pending && v.minW > 40))) held = false
      if (!spoofed && v && v.pending && !v.card) held = false // the card is the name, drawn
    }
    check(held, `${label}: every Tab shows a name or a picture, never a zero-width gap or a broken box${spoofed ? '' : ', the name drawn on a card'} (${seen.join(' | ')})`, seen)
    check(seen.some((x) => x.endsWith(':name')), `${label}: a name stood in at least once (${seen.join(' | ')})`)
    const done = await until(async () => {
      const v = await look()
      return v && v.painted && !v.pending && !v.card ? v : undefined
    }, 20_000)
    check(!!done, `${label}: the picture replaces the name when it lands`, await look())
  } finally {
    await s.close()
    web.stop()
  }
}

await leg('plain profile', false)
await leg('resistFingerprinting', true)
if (failures.length) {
  console.log(`\n${failures.length} failed`)
  for (const f of failures) console.log(`  ${f}`)
  process.exit(1)
}
console.log('\nall held')
process.exit(0)
