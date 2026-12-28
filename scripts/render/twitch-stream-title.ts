import { rmSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { mkTmp } from '../lib/tmp'
import { closeContext, errors, fail, ok, until } from './lib'

/**
 * The stream title under twitch's player stays on screen with the panel up.
 *
 * The panel's page rules hide twitch clutter by selector and resize the player and info columns. None
 * of them may reach the channel-info title (h1[data-a-target="stream-title"]), its game and tag lines or
 * its buttons: drawn, a real box, inside the window, clear of the panel.
 *
 *   bun run build.js chrome --minify && bun -e "import {twitchStreamTitleCheck} from './scripts/render/twitch-stream-title'; await twitchStreamTitleCheck(); process.exit(0)"
 */
const COLUMN =
  '<div class="chat-shell" style="height:100%"><div class="stream-chat"><div data-a-target="chat-room-component" class="chat-room__content"></div></div></div>'
const INFO =
  '<div class="channel-root__info channel-root__info--with-chat"><div class="channel-info-content" style="width:900px">' +
  '<div data-test-selector="stream-info-card-component__title-container"><div class="Layout-sc-1xcs6mc-0 metadata-layout">' +
  '<h1 class="CoreText-sc-1txzju1-0 tw-title" data-a-target="stream-title" title="the stream title">the stream title</h1>' +
  '<a data-a-target="stream-game-link" href="/directory/category/x"><span data-a-target="stream-game-name">a game</span></a>' +
  '<div data-a-target="stream-viewers"><span>1,234 viewers</span></div>' +
  '<a class="tw-tag" data-a-target="tag" href="/directory/all/tags/en"><span>English</span></a>' +
  '</div></div></div></div>'
// twitch lays the page out as flex: the main column (player, then the info under it) and the right column beside it
const BODY =
  '<div id="root"><div class="channel-root channel-root--live" style="display:flex;height:100vh">' +
  '<div class="channel-root__main" style="flex:1 1 auto;min-width:0">' +
  '<div class="channel-root__player channel-root__player--with-chat" style="height:300px;width:900px"><div class="persistent-player"><video></video></div></div>' +
  `${INFO}</div>` +
  `<div class="right-column right-column--beside" id="rcol" style="flex:0 0 340px;width:340px">${COLUMN}</div></div></div>`
const HTML = `<!doctype html><html><head><title>fixture</title></head><body style="margin:0">${BODY}</body></html>`

const SEEN = [
  'h1[data-a-target="stream-title"]',
  '[data-a-target="stream-game-name"]',
  '[data-a-target="stream-viewers"]',
  '[data-a-target="tag"]',
]

export async function twitchStreamTitleCheck() {
  console.log('\n── the stream title under the player stays on screen ──')
  const prof = mkTmp('hs-ext-stream-title-')
  const c = await launchWithExtension(prof, ['--window-size=1500,900'])
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route('https://www.twitch.tv/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: HTML }))
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the stream title check')
    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(async () => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({ heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] } })
    })
    await seed.close()

    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`stream title: ${String(e).slice(0, 300)}`))
    await p.setViewportSize({ width: 1500, height: 900 })
    await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-container', { timeout: 25_000 })
    await p.waitForTimeout(1500) // the page rules settle after the panel mounts
    const read = () =>
      p.evaluate((sels: string[]) => {
        const panel = document.getElementById('hs-mc-container')!.getBoundingClientRect()
        return sels.map((s) => {
          const el = document.querySelector(s) as HTMLElement | null
          if (!el) return { s, gone: true }
          const r = el.getBoundingClientRect()
          let hiddenBy = ''
          for (let n: HTMLElement | null = el; n; n = n.parentElement) {
            const cs = getComputedStyle(n)
            if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') {
              hiddenBy = `${n.tagName.toLowerCase()}.${n.className}`
              break
            }
          }
          return {
            s,
            w: Math.round(r.width),
            h: Math.round(r.height),
            right: Math.round(r.right),
            panelLeft: Math.round(panel.left),
            hiddenBy,
            text: (el.textContent || '').trim(),
          }
        })
      }, SEEN)
    if (!(await until(p, async () => (await read()).every((r: any) => !r.gone && !r.hiddenBy && r.w > 0 && r.h > 0), 5000))) {
      fail(`the channel info is hidden or collapsed with the panel up: ${JSON.stringify(await read())}`)
    }
    for (const r of (await read()) as any[]) {
      if (!r.text) fail(`${r.s} lost its words`)
      if (r.right > r.panelLeft) fail(`${r.s} runs under the panel (${r.right} > ${r.panelLeft})`)
    }
    ok('the stream title, game, viewers and tags are drawn, with a box, clear of the panel')
  } finally {
    await closeContext(c, 'stream title', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}
