/**
 * A very wide emote is fitted inside its box, never stretched to the row's height, in all three engines.
 *
 *   bun scripts/render/thin-emote.ts [styles-dir]
 *
 * The panel's own style sheets on a bare page: a 96x1 line (7tv's alphabet-named emote), a 4:1, a 3:1, a
 * 1:1 and a 1:8 picture at emote sizes 1x, 2x and a big line. What each draws is the box's size and the
 * picture's size inside it (object-fit: contain). Exit 1 on a miss.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, firefox, webkit } from 'playwright-core'

const dir = process.argv[2] || join(import.meta.dir, '..', '..', 'src', 'multichat', 'styles')
const sheets = ['08-message-rows.css', '10-emotes.css'].map((f) => readFileSync(join(dir, f), 'utf8')).join('\n')
const html = `<!doctype html><style>*{box-sizing:border-box}body{margin:0;width:2000px;background:#000;color:#fff;font:15px sans-serif}
:root{--hs-bg:#000;--hs-fg:#fff;--hs-muted:#808080;--hs-dim:#808080}${sheets}</style>
<div id="hs-mc-messages"><div class="hs-mc-msg" id="row">name: </div></div>`

// [name, natural w, natural h, expected drawn w x h at a 32px row (the picture, inside its box)]
const CASES: [string, number, number, number, number][] = [
  ['96x1 line', 96, 1, 96, 1],
  ['4:1', 128, 32, 96, 24],
  ['3:1', 96, 32, 96, 32],
  ['41x32', 41, 32, 41, 32],
  ['square', 32, 32, 32, 32],
  ['1:8 tall', 4, 32, 4, 32],
]

let bad = 0
for (const [engine, type] of Object.entries({ chromium, firefox, webkit })) {
  const browser = await type.launch({ headless: true })
  const page = await browser.newPage()
  await page.setContent(html)
  for (const [scale, big] of [[1, 1], [2, 1], [1, 2]]) {
    for (const [name, w, h, ew, eh] of CASES) {
      const got = await page.evaluate(
        async ({ w, h, scale, big }) => {
          const c = document.createElement('canvas')
          c.width = w
          c.height = h
          const x = c.getContext('2d')!
          x.fillStyle = '#fff'
          x.fillRect(0, 0, w, h)
          const row = document.getElementById('row') as HTMLElement
          row.style.setProperty('--hs-emote-size', `${32 * scale}px`)
          row.style.setProperty('--hs-big', String(big))
          row.insertAdjacentHTML('beforeend', `<span class="hs-mc-emote-wrapper"><img class="hs-mc-emote" width="${w}" height="${h}" src="${c.toDataURL()}"></span>`)
          const img = row.querySelector('.hs-mc-emote-wrapper:last-child img') as HTMLImageElement
          await img.decode()
          const r = img.getBoundingClientRect()
          const cs = getComputedStyle(img)
          const content = { w: r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), h: r.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) }
          // object-fit: contain draws the picture inside the content box at its own shape
          const k = Math.min(content.w / w, content.h / h)
          row.querySelector('.hs-mc-emote-wrapper:last-child')!.remove()
          return { boxW: content.w, boxH: content.h, w: w * k, h: h * k }
        },
        { w, h, scale, big },
      )
      const k = scale * big
      const want = [ew * k, eh * k]
      const wrong = Math.abs(got.w - want[0]) > 1.01 || Math.abs(got.h - want[1]) > 1.01
      console.log(engine, `x${k}`, name.padEnd(9), `box ${got.boxW.toFixed(0)}x${got.boxH.toFixed(0)} picture ${got.w.toFixed(1)}x${got.h.toFixed(1)}`, wrong ? 'FAIL' : 'ok')
      if (wrong) bad++
    }
  }
  await browser.close()
}
process.exit(bad ? 1 : 0)
