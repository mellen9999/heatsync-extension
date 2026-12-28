import { rmSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { mkTmp } from '../lib/tmp'
import { closeContext, errors, fail, ok, until } from './lib'

/**
 * Twitch takes the chat column away for a moment (a stream that drops and comes back, a channel page that
 * remounts) and puts a new one, or the same one, back. One panel must come out of it: in the column, with
 * the newest lines and the heatsync button where it always is. The bug: the watcher built a second panel
 * on <body> in the page's flow (its button mid-page), the old one came back with the column frozen on the
 * lines it had, and a new column left the panel on <body> for good.
 *
 *   bun run build.js chrome --minify && bun -e "import {twitchColumnLostCheck} from './scripts/render/twitch-column-lost'; await twitchColumnLostCheck(); process.exit(0)"
 */
const CHAN = '#probechan'
let n = 0
const raw = (text: string) =>
  `@badge-info=;badges=;display-name=viewer${n % 9};color=#00FF7F;user-id=${2000 + (n % 9)};id=col-${++n};tmi-sent-ts=${Date.now()} :viewer${n % 9}!v@v.tmi.twitch.tv PRIVMSG ${CHAN} :${text}\r\n`

const COLUMN =
  '<div class="chat-shell" style="height:100%"><div class="stream-chat"><div data-a-target="chat-room-component" class="chat-room__content"></div></div></div>'
const BODY =
  '<div id="root"><div class="channel-root channel-root--live"><div class="channel-root__player" style="height:400px;width:900px"><div class="persistent-player"><video></video></div></div>' +
  `<div class="right-column right-column--beside" id="rcol" style="position:fixed;right:0;top:0;bottom:0;width:340px">${COLUMN}</div></div></div>`
const HTML = `<!doctype html><html><head><title>fixture</title></head><body style="margin:0">${BODY}</body></html>`

type Panel = { parent: string; attached: boolean; btn: number[] | null; last: string }
const panels = (p: any): Promise<Panel[]> =>
  p.evaluate(() =>
    [...document.querySelectorAll('#hs-mc-container')].map((c) => {
      const b = c.querySelector('#hs-mc-emote-btn')?.getBoundingClientRect()
      const rows = [...c.querySelectorAll('#hs-mc-messages > *')]
      return {
        parent: c.parentElement === document.body ? 'body' : (c.parentElement?.className || '').split(' ')[0],
        attached: document.contains(c),
        btn: b ? [Math.round(b.x), Math.round(b.y)] : null,
        last: (rows.at(-1)?.textContent || '').trim(),
      }
    }),
  )

export async function twitchColumnLostCheck() {
  console.log('\n── twitch drops the chat column and puts it back: one panel, in the column, current ──')
  const irc = startMockIrc()
  if (!irc) {
    console.log('  ! SKIPPED — openssl not available, so the mock irc server has no cert.')
    return
  }
  const prof = mkTmp('hs-ext-col-lost-')
  const c = await launchWithExtension(prof, [
    '--window-size=1500,900',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ])
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route('https://www.twitch.tv/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: HTML }))
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(async () => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({ heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] } })
    })
    await seed.close()
    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`column lost: ${String(e).slice(0, 300)}`))
    await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
    await p.waitForTimeout(2500)

    const home = (await panels(p))[0]
    if (!home?.btn) fail('column lost: the panel never mounted')
    const settled = async (label: string, line: string) => {
      irc.push(raw(line))
      const good = await until(
        p,
        async () => {
          const all = await panels(p)
          const one = all.length === 1 ? all[0] : null
          return !!one && one.attached && one.parent !== 'body' && one.last.endsWith(line) && one.btn?.[0] === home.btn![0] && one.btn?.[1] === home.btn![1]
        },
        12_000,
      )
      if (!good) fail(`column lost, ${label}: wanted one panel in the column showing "${line}" with the button at ${home.btn}, got ${JSON.stringify(await panels(p))}`)
      ok(`column lost, ${label}: one panel, in the column, showing the newest line, button in place`)
    }
    const away = (ms: number, again: 'same' | 'new') =>
      p.evaluate(
        ([ms, again, html]: any) =>
          new Promise<void>((done) => {
            const col = document.getElementById('rcol')!
            const home = col.parentElement!
            col.remove()
            setTimeout(() => {
              if (again === 'same') home.appendChild(col)
              else {
                const fresh = col.cloneNode(false) as HTMLElement
                fresh.innerHTML = html
                home.appendChild(fresh)
              }
              done()
            }, ms)
          }),
        [ms, again, COLUMN],
      )

    // short gap: under the watcher's 500ms beat, nothing to do
    await away(200, 'same')
    await settled('gone 0.2s, the same column back', 'after-short-gap')
    // long gap, same column back: the old panel came back with it, beside a second one
    await away(1600, 'same')
    await settled('gone 1.6s, the same column back', 'after-same-column')
    // long gap, a new column: the panel stayed on <body> for good
    await away(1600, 'new')
    await settled('gone 1.6s, a new column', 'after-new-column')
    // and a gap longer than the nav's 4s wait
    await away(5000, 'new')
    await settled('gone 5s, a new column', 'after-long-gap')
    // while the column was away the panel was the overlay, not in the page's flow
    await p.evaluate(() => document.getElementById('rcol')!.remove())
    await p.waitForTimeout(1500)
    const mid = await panels(p)
    const r = await p.evaluate(() => {
      const b = document.getElementById('hs-mc-container')!.getBoundingClientRect()
      return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), vh: innerHeight }
    })
    if (mid.length !== 1 || r.h < r.vh - 60) fail(`column lost, while away: the panel should stand as a full-height overlay, got ${JSON.stringify({ mid, r })}`)
    ok('column lost, while away: the panel is the full-height overlay, not in the page flow')
  } finally {
    irc.stop()
    await closeContext(c, 'column lost', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}
