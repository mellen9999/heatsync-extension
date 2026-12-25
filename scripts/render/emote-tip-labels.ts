import { join } from 'node:path'
import { launchWithExtension } from '../lib/chromium'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, closeContext, errors, fail, fixtureHtml, ok } from './lib'

/**
 * Hovering an emote shows the 4x tooltip with a provider label under the name ("Heatsync", "7TV",
 * "Twitch"...). The label is a SOLID plate in the provider's colour with black text, square, and the
 * same box for every provider so the tooltip never changes size from one emote to the next.
 * Every provider is hovered; the plate must be filled and its text must read (4.5:1).
 *
 * TIP_LABELS_SHOT=<path.png> also writes one picture of every tooltip side by side.
 * TIP_LABELS_NOCHECK=1 only draws (the picture of a build that is not meant to pass).
 */
/** "heatsync" is only for a file heatsync hosts (shared/emote-source-label.ts), so its rows draw from an upload address */
const HS_UPLOAD = 'https://cdn.heatsync.org/uploads/tip-label-check'
const PROVIDERS: Array<{ source: string; scope?: string; inv?: boolean; hosted?: boolean; label: string }> = [
  { source: 'heatsync', hosted: true, label: 'heatsync' },
  { source: 'heatsync', inv: true, hosted: true, label: 'heatsync' },
  { source: '7tv', inv: true, label: '7tv' },
  { source: 'twitch', scope: 'global', label: 'twitch global' },
  { source: 'twitch', label: 'twitch' },
  { source: '7tv', scope: 'global', label: '7tv global' },
  { source: '7tv', scope: 'channel', label: '7tv channel' },
  { source: 'bttv', scope: 'global', label: 'bttv global' },
  { source: 'bttv', scope: 'channel', label: 'bttv channel' },
  { source: 'ffz', scope: 'global', label: 'ffz global' },
  { source: 'ffz', scope: 'channel', label: 'ffz channel' },
  { source: 'kick', scope: 'global', label: 'kick global' },
  { source: 'kick', scope: 'channel', label: 'kick channel' },
  { source: 'youtube', label: 'youtube' },
  { source: 'emoji', label: 'emoji' },
]

export async function emoteTipLabelsCheck() {
  console.log('\n── emote hover tooltip provider labels ──')
  const shot = process.env.TIP_LABELS_SHOT
  const check = !process.env.TIP_LABELS_NOCHECK
  const bad = (msg: string) => {
    if (check) fail(msg)
  }
  const prof = mkTmp('hs-ext-tiplabels-')
  const c = await launchWithExtension(prof, ['--window-size=1500,900'])
  try {
    await c.route('https://kick.com/**', (r: any) => r.abort())
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route(PLATFORMS[0].glob, (r: any) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }),
    )
    if (!c.serviceWorkers()[0]) await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`emote-tip-labels: ${String(e).slice(0, 300)}`))
    await p.goto(PLATFORMS[0].url, { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-messages', { state: 'attached', timeout: 25_000 })
    const png = await p.evaluate(({ list, hsUpload }: { list: typeof PROVIDERS; hsUpload: string }) => {
      const c = document.createElement('canvas')
      c.width = c.height = 28
      const g = c.getContext('2d')!
      g.fillStyle = '#ff00ff'
      g.fillRect(0, 0, 28, 28)
      g.fillStyle = '#00ffff'
      g.fillRect(7, 7, 14, 14)
      const url = c.toDataURL()
      const row = document.createElement('div')
      row.id = 'tip-label-row'
      row.style.cssText = 'position:fixed;left:200px;top:300px;z-index:2147483000;display:flex;gap:12px;padding:40px 12px'
      list.forEach((k, i) => {
        const w = document.createElement('span')
        w.className = 'hs-mc-emote-wrapper'
        w.dataset.emoteName = `emote${i}`
        w.dataset.emoteUrl = k.hosted ? `${hsUpload}-${i}-1x.png` : url
        w.dataset.state = 'global'
        w.dataset.source = k.source
        if (k.scope) w.dataset.scope = k.scope
        if (k.inv) w.dataset.inv = '1'
        const img = document.createElement('img')
        img.className = 'hs-mc-emote'
        img.id = `tl-${i}`
        img.alt = `emote${i}`
        img.src = url
        img.width = img.height = 28
        img.dataset.source = k.source
        if (k.scope) img.dataset.scope = k.scope
        if (k.inv) img.dataset.inv = '1'
        w.appendChild(img)
        row.appendChild(w)
      })
      document.body.appendChild(row)
      return url.slice(url.indexOf(',') + 1)
    }, { list: PROVIDERS, hsUpload: HS_UPLOAD })
    await c.route(`${HS_UPLOAD}-*`, (r: any) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(png, 'base64') }))
    const shots: Buffer[] = []
    const boxes: string[] = []
    for (const [i, k] of PROVIDERS.entries()) {
      await p.mouse.move(2, 2)
      await p.waitForTimeout(80)
      await p.hover(`#tl-${i}`)
      await p.waitForSelector('#hs-emote-tooltip.visible', { timeout: 5000 }).catch(() => fail(`${k.source}: hovering the emote drew no tooltip`))
      await p.waitForTimeout(150)
      const t = await p.evaluate(() => {
        const tip = document.getElementById('hs-emote-tooltip')!
        const el = tip.querySelector('.tooltip-source') as HTMLElement
        const cs = getComputedStyle(el)
        const r = el.getBoundingClientRect()
        const lum = (rgb: string) => {
          const m = rgb.match(/\d+(\.\d+)?/g)!.map(Number)
          const f = (v: number) => {
            const s = v / 255
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
          }
          return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2])
        }
        const a = lum(cs.backgroundColor)
        const b = lum(cs.color)
        return {
          text: (el.textContent || '').trim(),
          bg: cs.backgroundColor,
          fg: cs.color,
          borderW: cs.borderTopWidth,
          borderColor: cs.borderTopColor,
          radius: cs.borderTopLeftRadius,
          contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
          w: Math.round(r.width),
          h: Math.round(r.height),
        }
      })
      if (t.text !== k.label) bad(`${k.source}: label should read "${k.label}", got ${JSON.stringify(t.text)}`)
      if (t.bg === 'rgba(0, 0, 0, 0)' || t.bg === 'rgb(0, 0, 0)') bad(`${k.source}: label "${t.text}" is not a filled plate (${t.bg})`)
      if (t.borderW !== '0px' && t.borderColor !== t.bg) bad(`${k.source}: label "${t.text}" still has an outline (${t.borderColor} on ${t.bg})`)
      if (t.radius !== '0px') bad(`${k.source}: label "${t.text}" has rounded corners (${t.radius})`)
      if (t.contrast < 4.5) bad(`${k.source}: label "${t.text}" reads ${t.contrast.toFixed(2)}:1 (${t.fg} on ${t.bg}), needs 4.5:1`)
      boxes.push(`${t.w}x${t.h}`)
      ok(`${k.source}${k.scope ? ` ${k.scope}` : ''}${k.inv ? ' (inventory)' : ''}: "${t.text}" ${t.fg} on ${t.bg} ${t.contrast.toFixed(2)}:1, box ${t.w}x${t.h}`)
      if (shot) shots.push(await p.locator('#hs-emote-tooltip').screenshot())
    }
    if (shot && shots.length) {
      const sheet = await c.newPage()
      await sheet.setViewportSize({ width: 1140, height: 700 })
      await sheet.setContent(
        `<body style="margin:0;background:#222;display:flex;flex-wrap:wrap;gap:14px;padding:14px;align-items:flex-start;width:1100px">${shots
          .map((b) => `<img src="data:image/png;base64,${b.toString('base64')}">`)
          .join('')}</body>`,
      )
      await sheet.waitForTimeout(300)
      await sheet.screenshot({ path: shot, fullPage: true })
      await sheet.close()
      console.log(`  picture: ${shot}`)
    }
    // the box is the same for every provider: a label that changes the tooltip's size would reflow it
    if (new Set(boxes).size !== 1) bad(`provider labels are not one size: ${boxes.join(' ')}`)
    ok('every provider label is the same size')
  } finally {
    await closeContext(c, 'emote-tip-labels', prof)
  }
}

if (import.meta.main) {
  await emoteTipLabelsCheck()
  if (errors.length) {
    console.error(errors.join('\n'))
    process.exit(1)
  }
  process.exit(0)
}
