// theme islands: the slot colours (--hs-*) must exist in every document a content script paints in, not only the
// top frame early-layout.js reaches: the youtube live chat frame (all_frames) and heatsync.org. Loads the built
// ext, opens a youtube fixture (its live_chat iframe) and heatsync.org, and fails unless each document has the
// base palette and wears the theme in THEME (a preset id; default heatsync = #000000 background).
//
//   bun run build.js chrome --no-test && THEME=gruvbox bun scripts/render/theme-islands.ts
import { PRESETS } from '../../shared/theme.js'
import { launchWithExtension } from '../lib/chromium'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, fixtureHtml } from './lib'

const THEME = process.env.THEME || ''
const want = (THEME ? (PRESETS as any)[THEME]?.bg : '#000000') as string
if (!want) throw new Error(`unknown preset ${THEME}`)
const c = await launchWithExtension(mkTmp('hs-ext-islands-'), ['--window-size=1400,900'], { viewport: { width: 1300, height: 800 } })
let bad = 0
try {
  const yt = PLATFORMS[2]
  await c.route(yt.glob, (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(yt.body) }))
  await c.route('https://heatsync.org/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml('<div>site</div>') }))
  if (THEME) {
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    const s = await c.newPage()
    await s.goto(`chrome-extension://${id}/popup.html`)
    await s.evaluate(async (code: string) => {
      // @ts-ignore
      const cur = (await chrome.storage.sync.get('ui_settings')).ui_settings || {}
      // @ts-ignore
      await chrome.storage.sync.set({ ui_settings: { ...cur, theme: code } })
    }, THEME)
    await s.close()
  }
  const read = (f: any) =>
    f.evaluate(() => ({
      url: location.href.slice(0, 48),
      bg: getComputedStyle(document.documentElement).getPropertyValue('--hs-bg').trim(),
      base: !!document.getElementById('hs-theme-base'),
    }))
  const p = await c.newPage()
  await p.goto(yt.url, { waitUntil: 'load' })
  await p.waitForTimeout(3000)
  const h = await c.newPage()
  await h.goto('https://heatsync.org/', { waitUntil: 'load' })
  await h.waitForTimeout(2500)
  const docs = [...p.frames().filter((f: any) => f.url().startsWith('https://')), h.mainFrame()]
  for (const f of docs) {
    const r = await read(f)
    const ok = r.base && r.bg === want
    if (!ok) bad++
    console.log(ok ? 'ok  ' : 'FAIL', JSON.stringify(r), `want ${want}`)
  }
} finally {
  await c.close().catch(() => {})
  process.exit(bad ? 1 : 0)
}
