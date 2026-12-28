import { rmSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, closeContext, errors, fail, fixtureHtml, ok, until } from './lib'

/**
 * Kick takes the chat column away for a moment and puts it back, same node or a new one. The panel sits beside
 * #channel-chatroom, so it goes with whatever holds the two. One panel must come out of it, beside the chatroom,
 * the very panel that went (its list and tabs kept: a marker on its message list survives), the heatsync
 * button where it was. The twitch twin is twitch-column-lost.ts.
 *
 *   bun run build.js chrome --minify && bun -e "import {kickChatroomLostCheck} from './scripts/render/kick-chatroom-lost'; await kickChatroomLostCheck(); process.exit(0)"
 */
type Panel = { parent: string; beside: boolean; btn: number[] | null; marked: boolean }
const panels = (p: any): Promise<Panel[]> =>
  p.evaluate(() =>
    [...document.querySelectorAll('#hs-mc-container')].map((c) => {
      const b = c.querySelector('#hs-mc-emote-btn')?.getBoundingClientRect()
      const room = document.getElementById('channel-chatroom')
      return {
        parent: c.parentElement === document.body ? 'body' : c.parentElement === room?.parentElement ? 'chatroom-parent' : 'elsewhere',
        beside: !!room && c.previousElementSibling === room,
        btn: b ? [Math.round(b.x), Math.round(b.y)] : null,
        marked: (c.querySelector('#hs-mc-messages') as HTMLElement | null)?.dataset.probe === 'kept',
      }
    }),
  )

export async function kickChatroomLostCheck() {
  console.log('\n── kick drops the chat column and puts it back: one panel, beside the chatroom, the same one ──')
  const plat = PLATFORMS[1]
  const prof = mkTmp('hs-ext-kick-lost-')
  const c = await launchWithExtension(prof, ['--window-size=1600,900'])
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route(plat.glob, (r: any) => {
      const u = r.request().url()
      if (u.includes('/api/v2/channels/')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 111, chatroom: { id: 222 } }) })
      if (u.includes('/api/')) return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
      r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(plat.body) })
    })
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(async () => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({ heatsync_multichat: { channels: [{ id: 'kchan', twitch: '', kick: 'kchan', youtube: '' }] } })
    })
    await seed.close()
    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`kick column lost: ${String(e).slice(0, 300)}`))
    await p.goto('https://kick.com/kchan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 }).catch(() => fail('kick column lost: the panel never mounted'))
    await p.waitForTimeout(2500)
    await p.evaluate(() => {
      ;(document.getElementById('hs-mc-messages') as HTMLElement).dataset.probe = 'kept'
    })
    const home = (await panels(p))[0]
    if (!home?.btn || !home.beside) fail(`kick column lost: the panel did not start beside the chatroom: ${JSON.stringify(home)}`)

    const settled = async (label: string) => {
      const good = await until(
        p,
        async () => {
          const all = await panels(p)
          const one = all.length === 1 ? all[0] : null
          return !!one && one.beside && one.marked && one.btn?.[0] === home.btn![0] && one.btn?.[1] === home.btn![1]
        },
        12_000,
      )
      if (!good) fail(`kick column lost, ${label}: wanted one panel beside the chatroom, kept, button at ${home.btn}, got ${JSON.stringify(await panels(p))}`)
      ok(`kick column lost, ${label}: one panel, beside the chatroom, the one that was, button in place`)
    }
    // what kick drops: the chatroom's parent holds the chatroom and our panel
    const away = (ms: number, again: 'same' | 'new') =>
      p.evaluate(
        ([ms, again]: any) =>
          new Promise<void>((done) => {
            const room = document.getElementById('channel-chatroom')!
            const holder = room.parentElement!
            const home = holder.parentElement!
            const next = holder.nextSibling
            holder.remove()
            setTimeout(() => {
              if (again === 'same') home.insertBefore(holder, next)
              else {
                const fresh = holder.cloneNode(true) as HTMLElement
                fresh.querySelector('#hs-mc-container')?.remove()
                home.insertBefore(fresh, next)
              }
              done()
            }, ms)
          }),
        [ms, again],
      )
    await away(200, 'same')
    await settled('gone 0.2s, the same node back')
    await away(1600, 'same')
    await settled('gone 1.6s, the same node back')
    await away(1600, 'new')
    await settled('gone 1.6s, a new node')
    await away(5000, 'new')
    await settled('gone 5s, a new node')
  } finally {
    await closeContext(c, 'kick column lost', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}
