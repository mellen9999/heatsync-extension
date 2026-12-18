import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, closeContext, errors, fail, fixtureHtml, ok, until } from './lib'

const MAP = JSON.parse(readFileSync(join(import.meta.dir, '..', '..', 'shared', 'menu-actions.vectors.json'), 'utf8'))
const CH = 'menuinks'
const SLOTS: string[] = MAP.slots
const KINDS: Record<string, string> = MAP.kinds

/**
 * The row menu wears the action colours (shared/menu-actions.vectors.json, the map every heatsync app holds).
 * A mod's menu on a real page, on the default theme and on the lightest one: every row that can be used is
 * bold in its kind's colour, a name inside a row is dim and not bold, all seven kinds are on the one menu, and
 * the lit row is the usual plate. Unit tests prove each row names an action of the map; this proves what is seen.
 * SHOTS=<dir> keeps a picture of each theme.
 */
export async function menuColoursCheck() {
  console.log('\n── the row menu wears the action colours ──')
  const irc = startMockIrc()
  if (!irc) {
    console.log('  ! SKIPPED — openssl not available; the menu colours are going UNVERIFIED in this run.')
    return
  }
  const { frames, push } = irc
  const prof = mkTmp('hs-ext-menuinks-')
  const c = await launchWithExtension(prof, [
    '--window-size=1500,900',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ])
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route('https://kick.com/**', (r: any) => r.abort())
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' }
    await c.route('https://gql.twitch.tv/**', (r: any) => {
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors })
      r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ data: { user: { self: { isModerator: true } } } }) })
    })
    await c.route(PLATFORMS[0].glob, (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }))
    await c.addCookies([
      { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
    ])
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the menu colours check')
    const ep = await c.newPage()
    await ep.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await ep.evaluate(async (ch: string) => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({ heatsync_multichat: { channels: [{ id: ch, twitch: ch }] }, user_info: { username: 'probeuser' }, hs_tour_seen: true })
    }, CH)

    for (const theme of ['heatsync', 'nord']) {
      await ep.evaluate(async (code: string) => {
        // @ts-ignore — extension page
        const cur = (await chrome.storage.sync.get('ui_settings')).ui_settings || {}
        // @ts-ignore
        await chrome.storage.sync.set({ ui_settings: { ...cur, theme: code } })
      }, theme)
      const p = await c.newPage()
      p.on('pageerror', (e: unknown) => errors.push(`menu-colours: ${String(e).slice(0, 300)}`))
      const joins = frames.length
      await p.goto(`https://www.twitch.tv/${CH}`, { waitUntil: 'domcontentloaded' })
      await p.waitForSelector('#hs-mc-messages', { timeout: 25_000 })
      if (!(await until(p, () => frames.slice(joins).some((f) => f === `JOIN #${CH}`)))) fail(`${theme}: the channel was never joined`)
      push(`@badges=moderator/1;color=#FF8700;display-name=probeuser;user-id=1 :tmi.twitch.tv USERSTATE #${CH}\r\n`)
      push(`@display-name=chatterbox;color=#00FFFF;user-id=900;id=mi-${theme} :chatterbox!s@s.tmi.twitch.tv PRIVMSG #${CH} :hello from a viewer\r\n`)
      const row = p.locator(`#hs-mc-messages .hs-mc-msg[data-msg-id="mi-${theme}"]`)
      await row.waitFor({ timeout: 15_000 })

      // the mod rows arrive once the mod answer does: open the menu until one is there
      const read = () =>
        p.evaluate((slots: string[]) => {
          const menu = document.querySelector('.hs-mc-ctx')
          if (!menu) return null
          const paint: Record<string, string> = {}
          for (const slot of slots) {
            const probe = document.createElement('i')
            probe.style.color = `var(--hs-${slot})`
            menu.append(probe)
            paint[slot] = getComputedStyle(probe).color
            probe.remove()
          }
          const rows = [...menu.querySelectorAll<HTMLElement>('.hs-mc-em-item')].map((r) => {
            const cs = getComputedStyle(r)
            return {
              words: r.querySelector('.hs-mc-em-label')?.textContent || '',
              kind: [...r.classList].find((k) => k.startsWith('hs-mc-em-k-'))?.slice('hs-mc-em-k-'.length) || '',
              off: r.classList.contains('hs-mc-em-disabled'),
              lit: r.matches(':hover, :focus'),
              color: cs.color,
              back: cs.backgroundColor,
              weight: Number(cs.fontWeight),
              names: [...r.querySelectorAll('.hs-mc-em-extra')].map((s) => ({ color: getComputedStyle(s).color, weight: Number(getComputedStyle(s).fontWeight) })),
            }
          })
          return { paint, rows, bg: getComputedStyle(menu).backgroundColor }
        }, SLOTS)
      const open = async () => {
        await p.keyboard.press('Escape')
        const rb = (await row.boundingBox())!
        await p.mouse.click(rb.x + rb.width - 60, rb.y + 3, { button: 'right' })
        await p.waitForSelector('.hs-mc-ctx', { timeout: 5000 })
        // off the menu: no row is under the pointer while its colours are read
        await p.mouse.move(5, 5)
        return read()
      }
      let drawn = await open()
      await until(p, async () => {
        if (drawn?.rows.some((r) => r.kind === 'mod')) return true
        drawn = await open()
        return false
      }, 20_000)
      if (!drawn) fail(`${theme}: the row menu never opened`)

      const usable = drawn.rows.filter((r) => !r.off)
      if (new Set(Object.values(drawn.paint)).size !== SLOTS.length) fail(`${theme}: two colour slots paint the same: ${JSON.stringify(drawn.paint)}`)
      for (const r of usable) {
        if (!r.kind) fail(`${theme}: the row "${r.words}" has no action kind, so it is drawn plain`)
        if (r.weight < 700) fail(`${theme}: "${r.words}" (${r.kind}) should be bold, its weight is ${r.weight}`)
        if (!r.lit && r.color !== drawn.paint[KINDS[r.kind]])
          fail(`${theme}: "${r.words}" (${r.kind}) should be ${KINDS[r.kind]} ${drawn.paint[KINDS[r.kind]]}, it is ${r.color}`)
        for (const n of r.names) {
          if (!r.lit && n.color !== drawn.paint[MAP.extra]) fail(`${theme}: the name in "${r.words}" should be dim, it is ${n.color}`)
          if (n.weight >= 600) fail(`${theme}: the name in "${r.words}" should not be bold`)
        }
      }
      const kinds = new Set(usable.map((r) => r.kind))
      const missing = Object.keys(KINDS).filter((k) => !kinds.has(k))
      if (missing.length) fail(`${theme}: a mod's menu should show every kind, missing: ${missing.join(' ')} (rows: ${usable.map((r) => `${r.words}=${r.kind}`).join(', ')})`)
      if (!usable.some((r) => r.names.length)) fail(`${theme}: no row marks the name inside it`)
      ok(`${theme}: ${usable.length} rows, each bold in its kind's colour (${[...kinds].join(' ')}), the name inside a row dim`)
      if (process.env.SHOTS) {
        mkdirSync(process.env.SHOTS, { recursive: true })
        await p.screenshot({ path: join(process.env.SHOTS, `extension-menu-${theme}.png`) })
      }

      // the row under the pointer is the plate: fg behind, bg words, the name too
      const named = p.locator('.hs-mc-ctx .hs-mc-em-item:has(.hs-mc-em-extra)').first()
      await named.hover()
      const lit = await named.evaluate((r: HTMLElement) => ({
        color: getComputedStyle(r).color,
        back: getComputedStyle(r).backgroundColor,
        name: getComputedStyle(r.querySelector('.hs-mc-em-extra')!).color,
      }))
      if (lit.back !== drawn.paint.fg || lit.color !== drawn.bg || lit.name !== drawn.bg)
        fail(`${theme}: the lit row should be the fg plate with bg words, name included: ${JSON.stringify(lit)} against fg ${drawn.paint.fg} bg ${drawn.bg}`)
      ok(`${theme}: the lit row is the plate, its name included`)
      await p.keyboard.press('Escape')

      // the host page's own chat has a small row menu of ours too (content.js): the same colours
      await p.evaluate(() => {
        const line = document.createElement('div')
        line.className = 'chat-line__message'
        line.id = 'host-line'
        line.innerHTML = '<span class="chat-line__username">hostviewer</span>: a line of the host page'
        document.getElementById('host-content')?.prepend(line)
      })
      await p.locator('#host-line').click({ button: 'right', position: { x: 150, y: 6 } })
      await p.waitForSelector('#hs-msg-menu', { timeout: 5000 })
      await p.mouse.move(600, 600)
      // its fade-in is over: the colours are read, and the picture taken, on the menu as it stays
      await until(p, () => p.evaluate(() => (document.getElementById('hs-msg-menu')?.getAnimations() ?? []).every((a) => a.playState === 'finished')), 5000)
      const host = await p.evaluate(() => {
        const menu = document.getElementById('hs-msg-menu')!
        const paint: Record<string, string> = {}
        for (const slot of ['fg', 'green', 'cyan']) {
          const probe = document.createElement('i')
          probe.style.color = `var(--hs-${slot})`
          menu.append(probe)
          paint[slot] = getComputedStyle(probe).color
          probe.remove()
        }
        const rows = [...menu.querySelectorAll<HTMLElement>('.hs-em-item')].map((r) => ({
          words: r.querySelector('.hs-em-label')?.textContent || '',
          kind: [...r.classList].find((k) => k.startsWith('hs-em-k-'))?.slice('hs-em-k-'.length) || '',
          color: getComputedStyle(r).color,
          weight: Number(getComputedStyle(r).fontWeight),
        }))
        const cs = getComputedStyle(menu)
        return { paint, rows, opacity: cs.opacity }
      })
      if (host.opacity !== '1') fail(`${theme}: the host menu should be solid once its fade-in is over, its opacity is ${host.opacity}`)
      if (host.rows.length < 4) fail(`${theme}: the host chat's row menu should have its four rows: ${JSON.stringify(host.rows)}`)
      for (const r of host.rows) {
        if (!KINDS[r.kind]) fail(`${theme}: host menu row "${r.words}" has no kind of the map (${r.kind})`)
        if (r.weight < 700) fail(`${theme}: host menu row "${r.words}" should be bold`)
        if (r.color !== host.paint[KINDS[r.kind]]) fail(`${theme}: host menu row "${r.words}" (${r.kind}) should be ${host.paint[KINDS[r.kind]]}, it is ${r.color}`)
      }
      if (new Set(host.rows.map((r) => r.kind)).size < 3) fail(`${theme}: the host menu should show copy, plain and open rows: ${JSON.stringify(host.rows)}`)
      if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `extension-host-menu-${theme}.png`) })
      const first = p.locator('#hs-msg-menu .hs-em-item').first()
      await first.hover()
      const hostLit = await first.evaluate((r: HTMLElement) => ({ color: getComputedStyle(r).color, back: getComputedStyle(r).backgroundColor }))
      if (hostLit.back !== host.paint.fg || hostLit.color === host.paint[KINDS[host.rows[0].kind]]) fail(`${theme}: the host menu's lit row should be the plate: ${JSON.stringify(hostLit)}`)
      ok(`${theme}: the host chat's row menu wears the same colours (${host.rows.map((r) => `${r.words}=${r.kind}`).join(', ')})`)
      await p.keyboard.press('Escape')
      await p.close()
    }
  } finally {
    irc.stop()
    await closeContext(c, 'menu-colours', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}
