import { rmSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, closeContext, errors, fail, fixtureHtml, ok, until } from './lib'

/**
 * The [T] [K] [Y] send chips are level with the box they sit beside, on every page the panel draws them:
 *
 *   bun run build.js chrome --minify && bun -e "import {sendStripHeightCheck} from './scripts/render/send-strip-height'; await sendStripHeightCheck(); process.exit(0)"
 *
 * One channel on all three platforms is a tab with three legs, so the strip shows without a login. Measured as the
 * browser lays it out (getBoundingClientRect), not as the css reads: the strip's top, bottom and height must equal the
 * box's, to the pixel, on the twitch / kick / youtube docks and both popouts, at a desktop width and a phone width,
 * with the box empty and with a line long enough to wrap. The chips are also one width (the letters differ: T is
 * narrower than K and Y in the page's own font; the strip's equal columns make the widest set it). Nothing here asks what the height should be: the box
 * decides it, the chips follow (an emote chip or a second line grows the box, and a fixed height stops matching).
 *
 * OUT=/path keeps a screenshot of each page (default: nothing is written).
 */
const SIZES = [
  { name: 'desktop', w: 1500, h: 900 },
  { name: 'phone', w: 390, h: 800 },
]
const PAGES = [
  { name: 'twitch dock', plat: 0, url: 'https://www.twitch.tv/directory' },
  // twitch's popout has no channel page behind it: the panel mounts into the popout's chat shell
  { name: 'twitch popout', plat: 0, url: 'https://www.twitch.tv/popout/probechan/chat', body: '<div class="chat-shell" style="height:100vh"></div>' },
  { name: 'kick dock', plat: 1, url: 'https://kick.com/renderkick' },
  { name: 'kick popout', plat: 1, url: 'https://kick.com/popout/renderkick/chat' },
  { name: 'youtube popout', plat: 2, url: 'https://www.youtube.com/live_chat?is_popout=1&v=RENDERLIVEXX' },
  { name: 'youtube dock', plat: 2, url: 'https://www.youtube.com/watch?v=RENDERLIVEXX' },
]

export type Box = { top: number; bottom: number; height: number; width?: number }
export type Measure = { strip: Box; inner: Box; input: Box; chips: Box[]; panelW: number }

/**
 * The strip and the box wrap onto two rows when the panel cannot hold both (the box keeps 120px, the strip is ~75px,
 * the buttons and gutters ~80 more): then nothing sits beside the box to be level with. That is only fair under 280px.
 */
export const stacked = (m: Measure) => m.input.top >= m.strip.bottom - 0.5 && m.panelW < 280

/** what the strip must be, as numbers: its box equals the input's, and every chip fills the strip inside its 1px frame (the frame is the box's own colour) */
export function stripProblem(m: Measure): string | null {
  const same = (a: Box, b: Box) => Math.abs(a.top - b.top) <= 0.5 && Math.abs(a.bottom - b.bottom) <= 0.5
  if (!same(m.strip, m.input)) return `strip ${fmt(m.strip)} vs box ${fmt(m.input)}`
  const bad = m.chips.findIndex((c) => !same(c, m.inner))
  if (bad >= 0) return `chip ${bad + 1} ${fmt(m.chips[bad])} vs the strip's inside ${fmt(m.inner)}`
  const w = m.chips.map((c) => c.width ?? 0)
  if (w.some((x) => Math.abs(x - w[0]) > 0.5)) return `chips are not one width: ${w.join(', ')}`
  return null
}
const fmt = (b: Box) => `top ${b.top} bottom ${b.bottom} h ${b.height}`

const read = (p: any): Promise<Measure> =>
  p.evaluate(() => {
    const r = (el: Element) => {
      const b = el.getBoundingClientRect()
      return { top: Math.round(b.top * 100) / 100, bottom: Math.round(b.bottom * 100) / 100, height: Math.round(b.height * 100) / 100, width: Math.round(b.width * 100) / 100 }
    }
    const strip = document.getElementById('hs-mc-send-strip')!
    const chips = [...strip.querySelectorAll('.hs-mc-send-chip')].map(r)
    const sb = strip.getBoundingClientRect()
    const inner = { top: sb.top + strip.clientTop, bottom: sb.top + strip.clientTop + strip.clientHeight, height: strip.clientHeight }
    return { panelW: Math.round(document.getElementById('hs-mc-inputbar')!.getBoundingClientRect().width), strip: r(strip), inner, input: r(document.getElementById('hs-mc-input')!), chips }
  })

export async function sendStripHeightCheck() {
  console.log('\n── the send chips are the box\'s height ──')
  const OUT = process.env.OUT || ''
  const problems: string[] = []
  const prof = mkTmp('hs-ext-strip-h-')
  const c = await launchWithExtension(prof, ['--window-size=1500,900'])
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    for (const plat of PLATFORMS) {
      await c.route(plat.glob, (r: any) => {
        const own = PAGES.find((g) => g.body && r.request().url().startsWith(g.url))
        const u = r.request().url()
        if (u.includes('/api/v2/channels/')) {
          return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 111, chatroom: { id: 222 } }) })
        }
        if (u.includes('/api/')) return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
        r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(own?.body ?? plat.body) })
      })
    }
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the send strip height check')
    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(async () => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: 'renderkick', youtube: 'RENDERLIVEXX' }] },
        user_info: { username: 'probeuser' },
      })
    })
    await seed.close()

    for (const pg of PAGES) {
      for (const size of SIZES) {
        const label = `${pg.name}, ${size.name}`
        const p = await c.newPage()
        p.on('pageerror', (e: unknown) => errors.push(`strip-height ${label}: ${String(e).slice(0, 300)}`))
        try {
          await p.setViewportSize({ width: size.w, height: size.h })
          await p.goto(pg.url, { waitUntil: 'domcontentloaded' })
          // youtube opens on its own "watching" tab: the three-platform tab is the one saved, so open it
          await p.waitForSelector('#hs-mc-tabbar [data-tab="probechan"]', { timeout: 25_000 }).catch(() => fail(`${label}: the saved tab never drew`))
          await p.click('#hs-mc-tabbar [data-tab="probechan"]')
          await p.waitForSelector('#hs-mc-send-strip:not([hidden]) .hs-mc-send-chip', { timeout: 25_000 }).catch(() => fail(`${label}: the strip never showed on a three-platform tab`))
          // the bar starts hidden on some pages until someone clicks the box
          await p.click('#hs-mc-input').catch(() => {})
          if (!(await until(p, () => p.evaluate(() => (document.getElementById('hs-mc-input')?.getBoundingClientRect().height || 0) > 0)))) fail(`${label}: the box has no height`)
          await p.waitForTimeout(500)
          const empty = await read(p)
          if (empty.chips.length !== 3) fail(`${label}: expected three chips, got ${empty.chips.length}`)
          if (stacked(empty)) {
            console.log(`  · ${label}: the panel is ${empty.panelW}px, too narrow for the chips beside the box: they stack above it (not compared)`)
            continue
          }
          const why = stripProblem(empty)
          if (OUT) await p.screenshot({ path: `${OUT}/strip-${label.replace(/\W+/g, '-')}.png` }).catch(() => {})
          if (why) {
            console.log(`✗ ${label}: the chips are not the box's height: ${why}`)
            problems.push(`${label}: ${why}`)
            continue
          }
          // a line long enough to wrap grows the box; the chips follow it
          await p.evaluate(() => {
            const el = document.getElementById('hs-mc-input')!
            el.focus()
            const h0 = el.getBoundingClientRect().height
            for (let i = 0; i < 80 && el.getBoundingClientRect().height < h0 + 12; i++) {
              document.execCommand('insertText', false, 'a line that has to wrap onto a second row of the box ')
            }
          })
          await p.waitForTimeout(300)
          const wrapped = await read(p)
          if (wrapped.input.height <= empty.input.height + 2) fail(`${label}: the long line did not grow the box (${fmt(wrapped.input)})`)
          const why2 = stripProblem(wrapped)
          if (why2) {
            console.log(`✗ ${label}: with a wrapped line the chips are not the box's height: ${why2}`)
            problems.push(`${label}, wrapped: ${why2}`)
            continue
          }
          ok(`${label}: chips ${fmt(empty.strip)} = box ${fmt(empty.input)}; wrapped ${fmt(wrapped.strip)} = ${fmt(wrapped.input)}`)
        } finally {
          await p.close().catch(() => {})
        }
      }
    }
    // every page is measured before the run fails, so one red line names every surface that is off
    if (problems.length) fail(`the send chips are not the box's height on ${problems.length} page${problems.length === 1 ? '' : 's'}:\n  ${problems.join('\n  ')}`)
  } finally {
    await closeContext(c, 'send strip height', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}
