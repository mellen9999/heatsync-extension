import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchWithExtension } from '../lib/chromium'
import { ONE_PX_PNG, PLATFORMS, closeContext, errors, fail, fixtureHtml, ok } from './lib'

/**
 * Hovering a badge in a row shows the 4x tooltip: picture, name, and a source chip.
 * The chip was white text on a white plate (and an empty white bar for a badge from a
 * source we do not name), so mellen saw "a white bar with no text". Every badge kind a
 * row carries is hovered; any chip that is drawn must hold text you can read.
 */
const KINDS: Array<{ kind: string; src: string; cls: string; title: string; chip: string }> = [
  { kind: 'twitch global', src: 'https://static-cdn.jtvnw.net/badges/v1/g/1', cls: '', title: 'Verified', chip: 'Twitch' },
  { kind: 'twitch channel', src: 'https://static-cdn.jtvnw.net/badges/v1/c/1', cls: '', title: 'Moderator', chip: 'Twitch' },
  { kind: 'twitch sub', src: 'https://static-cdn.jtvnw.net/badges/v1/s/3', cls: '', title: '3-month subscriber', chip: 'Twitch' },
  { kind: 'kick', src: 'https://files.kick.com/badge/mod.png', cls: '', title: 'Moderator', chip: 'Kick' },
  { kind: 'youtube', src: 'https://yt3.ggpht.com/badge.png', cls: '', title: 'Member (1 month)', chip: 'YouTube' },
  { kind: '7tv', src: 'https://cdn.7tv.app/badge/x/2x.png', cls: 'hs-mc-7tv-badge', title: '7TV Subscriber', chip: '7TV' },
  { kind: 'bttv', src: 'https://cdn.betterttv.net/badge.png', cls: 'hs-mc-bttv-badge', title: 'BTTV Pro', chip: 'BTTV' },
  { kind: 'ffz', src: 'https://cdn.frankerfacez.com/badge.png', cls: 'hs-mc-ffz-badge', title: 'FFZ Supporter', chip: 'FFZ' },
  { kind: 'chatterino (no source name)', src: 'https://chatterino.com/img/badge.png', cls: 'hs-mc-chatterino-badge', title: 'Chatterino Supporter', chip: '' },
  { kind: 'heatsync (no source name)', src: 'https://heatsync.org/badges/flame.png', cls: '', title: 'heatsync flame', chip: '' },
]

export async function badgeTipCheck() {
  console.log('\n── badge hover tooltip ──')
  const prof = mkdtempSync(join(tmpdir(), 'hs-ext-badgetip-'))
  const c = await launchWithExtension(prof, ['--window-size=1500,900'])
  try {
    await c.route('https://kick.com/**', (r: any) => r.abort())
    await c.route(/^https:\/\/(static-cdn\.jtvnw\.net|files\.kick\.com|yt3\.ggpht\.com|cdn\.7tv\.app|cdn\.betterttv\.net|cdn\.frankerfacez\.com|chatterino\.com|heatsync\.org\/badges)\//, (r: any) =>
      r.fulfill({ status: 200, contentType: 'image/png', body: ONE_PX_PNG }),
    )
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route(PLATFORMS[0].glob, (r: any) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }),
    )
    if (!c.serviceWorkers()[0]) await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`badge-tip: ${String(e).slice(0, 300)}`))
    await p.goto(PLATFORMS[0].url, { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-messages', { state: 'attached', timeout: 25_000 })
    await p.evaluate((kinds: typeof KINDS) => {
      const row = document.createElement('div')
      row.id = 'badge-tip-row'
      row.style.cssText = 'position:fixed;left:200px;top:300px;z-index:2147483000;display:flex;gap:12px;padding:40px 12px'
      kinds.forEach((k, i) => {
        const img = document.createElement('img')
        img.className = `hs-mc-badge-img ${k.cls}`.trim()
        img.id = `bt-${i}`
        img.src = k.src
        img.alt = k.title
        img.title = k.title
        img.width = img.height = 18
        row.appendChild(img)
      })
      document.body.appendChild(row)
    }, KINDS)
    for (const [i, k] of KINDS.entries()) {
      await p.mouse.move(2, 2)
      await p.waitForTimeout(80)
      await p.hover(`#bt-${i}`)
      await p.waitForSelector('#hs-badge-tooltip.visible', { timeout: 5000 }).catch(() => fail(`${k.kind}: hovering the badge drew no tooltip`))
      const t = await p.evaluate(() => {
        const tip = document.getElementById('hs-badge-tooltip')!
        const parts = [...tip.children].map((el) => {
          const cs = getComputedStyle(el)
          const r = el.getBoundingClientRect()
          return {
            tag: el.tagName,
            cls: el.className,
            text: (el.textContent || '').trim(),
            shown: cs.display !== 'none' && r.width > 0 && r.height > 0,
            color: cs.color,
            bg: cs.backgroundColor,
          }
        })
        return { parts, tipBg: getComputedStyle(tip).backgroundColor }
      })
      const name = t.parts.find((x: any) => x.cls === 'tooltip-name')
      if (!name || name.text !== k.title) fail(`${k.kind}: tooltip name should be "${k.title}", got ${JSON.stringify(name?.text)}`)
      for (const part of t.parts) {
        if (part.tag === 'IMG' || !part.shown) continue
        if (!part.text) fail(`${k.kind}: tooltip draws an empty ${part.cls} box (${part.bg})`)
        // the chip is a plate: its text must differ from what is behind it
        const behind = part.bg === 'rgba(0, 0, 0, 0)' ? t.tipBg : part.bg
        if (part.color === behind) fail(`${k.kind}: tooltip ${part.cls} "${part.text}" is ${part.color} on ${behind} — unreadable`)
      }
      const chip = t.parts.find((x: any) => x.cls === 'tooltip-source')
      if (k.chip && chip?.text !== k.chip) fail(`${k.kind}: source chip should read "${k.chip}", got ${JSON.stringify(chip?.text)}`)
      if (!k.chip && chip?.shown) fail(`${k.kind}: a badge with no named source still draws a chip`)
      ok(`${k.kind}: tooltip reads "${k.title}"${k.chip ? ` + ${k.chip}` : ', no chip'}`)
    }
  } finally {
    await closeContext(c, 'badge-tip', prof)
  }
}
