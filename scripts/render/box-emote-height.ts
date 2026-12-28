/**
 * An emote in the box is as tall as the one the chat draws, and nothing of it is cut, in all three engines.
 *
 *   bun scripts/render/box-emote-height.ts [styles-dir]
 *
 * The panel's own style sheets on a bare page (no extension, no network): a chat row and the box, at emote sizes
 * 1x, 2x and 4x, empty, with one emote, with text and with three lines. Exit 1 on a miss.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, firefox, webkit } from 'playwright-core'

const dir = process.argv[2] || join(import.meta.dir, '..', '..', 'src', 'multichat', 'styles')
const sheets = ['08-message-rows.css', '10-emotes.css', '11-input-composer.css'].map((f) => readFileSync(join(dir, f), 'utf8')).join('\n')
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const chip = `<img class="hs-input-emote" src="${PNG}" alt="Kappa">`
const html = `<!doctype html><style>*{box-sizing:border-box}body{margin:0;width:340px;background:#000;color:#fff;font:15px sans-serif}
:root{--hs-bg:#000;--hs-fg:#fff;--hs-muted:#808080;--hs-dim:#808080}${sheets}</style>
<div id="hs-mc-messages"><div class="hs-mc-msg">name: hi <span class="hs-mc-emote-wrapper"><img class="hs-mc-emote" src="${PNG}"></span></div></div>
<div id="hs-mc-inputbar"><div id="hs-mc-input" contenteditable="true" data-placeholder="send a message"></div></div>`

let bad = 0
for (const [name, engine] of Object.entries({ chromium, firefox, webkit })) {
  const browser = await engine.launch({ headless: true })
  const page = await browser.newPage()
  await page.setContent(html)
  for (const size of [1, 2, 4]) {
    const m = await page.evaluate(
      async ({ size, chip }) => {
        document.documentElement.style.setProperty('--hs-emote-size', `${32 * size}px`)
        const box = document.getElementById('hs-mc-input') as HTMLElement
        const put = async (h: string) => {
          box.innerHTML = h
          await Promise.all([...document.images].map((i) => i.decode().catch(() => {})))
          const b = box.getBoundingClientRect()
          const pics = [...box.querySelectorAll('img')].map((i) => i.getBoundingClientRect())
          return {
            box: b.height,
            pic: pics[0]?.height || 0,
            cut: pics.some((r) => r.top < b.top - 0.5 || r.bottom > b.bottom + 0.5) && box.scrollHeight <= box.clientHeight + 1,
          }
        }
        const chat = document.querySelector('.hs-mc-emote')!.getBoundingClientRect().height - 4
        return { chat, empty: await put(''), text: await put('hello'), one: await put(`${chip} `), mixed: await put(`hi ${chip} there`), lines: await put('a<br>b<br>c<br>d') }
      },
      { size, chip },
    )
    console.log(name, `${size}x`, `chat ${m.chat} box-emote ${m.one.pic} | box: empty ${m.empty.box} text ${m.text.box} emote ${m.one.box} mixed ${m.mixed.box} 4 lines ${m.lines.box}`)
    const wrong = [
      Math.abs(m.one.pic - m.chat) > 0.5 && 'height differs from chat',
      m.empty.box < m.chat && 'empty box shorter than an emote',
      m.one.box - m.empty.box > 1 && 'box jumps when an emote lands',
      (m.one.cut || m.mixed.cut) && 'emote cut off',
    ].filter(Boolean)
    if (wrong.length) {
      bad++
      console.log('  FAIL', wrong.join(', '))
    }
  }
  await browser.close()
}
process.exit(bad ? 1 : 0)
