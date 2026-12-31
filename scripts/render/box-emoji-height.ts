/**
 * An emoji in the box is as tall as the emote beside it, sits on the same centre, moves nothing in the line, and a
 * bare one put in the box becomes that chip, in all three engines.
 *
 *   bun scripts/render/box-emoji-height.ts [multichat-dir]
 *
 * The panel's own style sheets and composer-emoji.js on a bare page (no extension, no network): a chat row and the
 * box at emote sizes 1x, 2x and 4x, empty, with text, an emote, an emoji chip, both; then a real keystroke batch of
 * emoji put in a focused box (the picker tile's glyph and space, the keyboard's glyph alone). Exit 1 on a miss.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, firefox, webkit } from 'playwright-core'

const dir = process.argv[2] || join(import.meta.dir, '..', '..', 'src', 'multichat')
const sheets = ['08-message-rows.css', '10-emotes.css', '11-input-composer.css'].map((f) => readFileSync(join(dir, 'styles', f), 'utf8')).join('\n')
const code = readFileSync(join(dir, 'composer-emoji.js'), 'utf8')
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const chip = `<img class="hs-input-emote" src="${PNG}" alt="Kappa">`
const emoji = '<span class="hs-mc-emoji" contenteditable="false">😀</span>'
const html = `<!doctype html><style>*{box-sizing:border-box}body{margin:0;width:340px;background:#000;color:#fff;font:15px sans-serif}
:root{--hs-bg:#000;--hs-fg:#fff;--hs-muted:#808080;--hs-dim:#808080}${sheets}</style>
<div id="hs-mc-messages"><div class="hs-mc-msg">name: hi <span class="hs-mc-emote-wrapper"><img class="hs-mc-emote" src="${PNG}"></span> <span class="hs-mc-emoji">😀</span></div></div>
<div id="hs-mc-inputbar"><div id="hs-mc-input" contenteditable="true" data-placeholder="send a message"></div></div>
<script>const UNICODE_EMOJI_RE = /^[\\p{Extended_Pictographic}\\p{Emoji_Presentation}\\uFE0F\\u200D]+$/u
${code}
document.getElementById('hs-mc-input').addEventListener('input', (e) => hsChipRawEmoji(e))</script>`

let bad = 0
for (const [name, engine] of Object.entries({ chromium, firefox, webkit })) {
  const browser = await engine.launch({ headless: true })
  const page = await browser.newPage()
  await page.setContent(html)
  for (const size of [1, 2, 4]) {
    const m = await page.evaluate(
      async ({ size, chip, emoji }) => {
        document.documentElement.style.setProperty('--hs-emote-size', `${32 * size}px`)
        const box = document.getElementById('hs-mc-input') as HTMLElement
        const put = async (h: string) => {
          box.innerHTML = h
          await Promise.all([...document.images].map((i) => i.decode().catch(() => {})))
          const b = box.getBoundingClientRect()
          const img = box.querySelector('img')?.getBoundingClientRect()
          const em = box.querySelector('.hs-mc-emoji')?.getBoundingClientRect()
          const tn = [...box.childNodes].filter((n) => n.nodeType === 3 && /\S/.test(n.textContent || '')).pop()
          let text = 0
          if (tn) {
            const r = document.createRange()
            const i = tn.textContent!.search(/\S/)
            r.setStart(tn, i)
            r.setEnd(tn, i + 1)
            const t = r.getBoundingClientRect()
            text = t.top + t.height / 2 - b.top
          }
          return { box: b.height, img: img?.height || 0, em: em?.height || 0, imgC: img ? img.top + img.height / 2 - b.top : 0, emC: em ? em.top + em.height / 2 - b.top : 0, text }
        }
        const chatImg = document.querySelector('.hs-mc-emote')!.getBoundingClientRect().height - 4 // its padding, as box-emote-height reads it
        const chatEm = document.querySelector('.hs-mc-msg .hs-mc-emoji')!.getBoundingClientRect().height
        return { chatImg, chatEm, text: await put('hello'), emote: await put(`${chip} hello`), emoji: await put(`${emoji} hello`), both: await put(`${chip} ${emoji} hello`) }
      },
      { size, chip, emoji },
    )
    console.log(
      name,
      `${size}x`,
      `chat emote ${m.chatImg} emoji ${m.chatEm} | box emote ${m.emote.img} emoji ${m.emoji.em} | box: text ${m.text.box} emote ${m.emote.box} emoji ${m.emoji.box} both ${m.both.box} | text centre ${m.text.text} -> ${m.emoji.text} | centres emote ${m.both.imgC} emoji ${m.both.emC}`,
    )
    const wrong = [
      m.chatEm !== m.chatImg && 'chat row: emoji height differs from the emote',
      m.emoji.em !== m.emote.img && 'box: emoji height differs from the emote',
      m.emoji.box !== m.text.box && 'box moves when an emoji lands',
      m.both.box !== m.text.box && 'box moves when an emote and an emoji sit together',
      Math.abs(m.emoji.text - m.text.text) > 1.5 && 'the text jumps beside an emoji',
      Math.abs(m.both.emC - m.both.imgC) > 2 && 'the emoji and the emote do not share a centre',
    ].filter(Boolean)
    if (wrong.length) {
      bad++
      console.log('  FAIL', wrong.join(', '))
    }
  }
  // a bare emoji put in a focused box: the picker tile's glyph and its space, the keyboard's glyph alone
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--hs-emote-size', '32px')
    const box = document.getElementById('hs-mc-input')!
    box.innerHTML = ''
    box.focus()
  })
  await page.keyboard.insertText('hi 😀 ')
  await page.keyboard.insertText('🔥')
  await page.keyboard.type('x')
  const typed = await page.evaluate(() => {
    const box = document.getElementById('hs-mc-input')!
    const chips = [...box.querySelectorAll('.hs-mc-emoji')].map((c) => c.getBoundingClientRect().height)
    return { chips, text: box.textContent }
  })
  console.log(name, 'bare emoji put in the box:', JSON.stringify(typed))
  if (typed.chips.length !== 2 || typed.chips.some((h) => h !== 32) || typed.text !== 'hi 😀 🔥 x') {
    bad++
    console.log('  FAIL a bare emoji did not become a 32px chip, or the line changed')
  }
  await browser.close()
}
process.exit(bad ? 1 : 0)
