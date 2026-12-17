/**
 * `Base0` + Tab where Base is only in the catalog (the fixture's ffz search holds it, no room or set does), in real
 * Firefox (the MV2 add-on): the overlay shorthand completes on the first Tab as the base's overlay and Tab stays in
 * the box. A real emote named `zed0` still completes as itself. (It said "no match" and did nothing.)
 * So does one the catalog marks zero-width (`Wob0`, no `Wob` anywhere): it is its own pick, the cycle goes on to the
 * next hit, and behind a chip it stacks. (Taken for a made-up overlay it was never pinned: the box drew it back as
 * text and Tab did nothing more.)
 * The chromium twin is the end of render-tab-cycle.ts.
 *
 *   bun run build.js firefox --minify && bun scripts/render-tab-zero-firefox.ts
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
  console.error('✗ firefox tab-zero run exceeded 6 min: killed')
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

async function leg() {
  const web = startFixtureWeb({})
  for (const [i, n] of ['Mog', 'Zed', 'Zed0'].entries()) web.ffz.push({ id: 7000 + i, name: n })
  web.ffz.push({ id: 7010, name: 'Wob0', zeroWidth: true }, { id: 7011, name: 'Wob0x' })
  const s = await startSession(EXT, { profile: web.profile, prefs: { ...web.prefs } })
  try {
    await s.store({ heatsync_multichat: { channels: [{ id: CH, twitch: CH, kick: '', youtube: '' }] }, user_info: { username: 'probeuser' } })
    await s.main.goto('https://www.twitch.tv/__prime')
    await s.main.goto(`https://www.twitch.tv/${CH}`)
    const up = await until(() => s.main.evaluate(() => !!document.getElementById('hs-mc-input')), 60_000, 500)
    check(up, 'the panel mounted')
    if (!up) return
    await sleep(3000)
    const chips = () => s.main.evaluate(() => [...document.querySelectorAll('#hs-mc-input img')].map((i) => (i as HTMLImageElement).dataset.emoteName))
    const inBox = () => s.main.evaluate(() => document.activeElement?.id === 'hs-mc-input')
    const clear = () => s.main.evaluate(() => { const b = document.getElementById('hs-mc-input') as HTMLElement; b.textContent = ''; b.dispatchEvent(new Event('input', { bubbles: true })) })
    for (const [typed, want] of [['Mog0', 'Mog0'], ['Zed0', 'Zed0']] as const) {
      await clear()
      await s.main.click('#hs-mc-input')
      await s.main.type(typed)
      await sleep(800)
      await s.main.keys('#hs-mc-input', KEY.tab)
      const done = await until(async () => (await chips()).join(',') === want, 10_000)
      check(!!done, `${typed} + Tab completes as ${want} (got ${(await chips()).join(',')})`)
      for (let i = 0; i < 3; i++) { await s.main.keys('#hs-mc-input', KEY.tab); await sleep(300) }
      check(await inBox(), `${typed}: later Tabs stay in the box`)
    }
    await clear()
    await s.main.click('#hs-mc-input')
    await s.main.type('Wob0')
    await sleep(800)
    await s.main.keys('#hs-mc-input', KEY.tab)
    const own = await until(async () => (await chips()).join(',') === 'Wob0', 10_000)
    check(!!own, `a zero-width emote really named Wob0 completes as itself (got ${(await chips()).join(',')})`)
    await s.main.keys('#hs-mc-input', KEY.tab)
    const on = await until(async () => (await chips()).join(',') === 'Wob0x', 5000)
    check(!!on, `the next Tab goes on to the next hit (got ${(await chips()).join(',')})`)
    check(await inBox(), 'Wob0: Tab stays in the box')
    await s.main.type('Mog')
    await sleep(800)
    await s.main.keys('#hs-mc-input', KEY.tab)
    await until(async () => (await chips()).join(',') === 'Mog', 10_000)
    await s.main.keys('#hs-mc-input', 'Wob0')
    await sleep(800)
    await s.main.keys('#hs-mc-input', KEY.tab)
    const stack = () => s.main.evaluate(() => [...document.querySelectorAll('#hs-mc-input .hs-input-stack img')].map((i) => (i as HTMLImageElement).dataset.emoteName))
    const stacked = await until(async () => (await stack()).join(',') === 'Mog,Wob0', 10_000)
    check(!!stacked, `behind a chip it stacks on it (got ${(await stack()).join(',')})`)
  } finally {
    await s.close()
    web.stop()
  }
}

await leg()
if (failures.length) {
  console.log(`\n${failures.length} failed`)
  for (const f of failures) console.log(`  ${f}`)
  process.exit(1)
}
console.log('\nall held')
process.exit(0)
