/**
 * The caret of an empty box stands where the caret after a typed character stands, in all three engines.
 *
 *   bun scripts/render/box-caret.ts [styles-dir]
 *
 * The panel's own style sheets on a bare page (no extension, no network). The caret is painted red and read off
 * screenshots: empty, empty with the stray <br> a blur leaves, one character, text deleted again, and an empty
 * reply. Exit 1 on a miss. Headless firefox paints no caret into a screenshot: it is named as unread, not passed.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, firefox, webkit, type Page } from 'playwright-core'

const dir = process.argv[2] || join(import.meta.dir, '..', '..', 'src', 'multichat', 'styles')
const sheets = ['08-message-rows.css', '10-emotes.css', '11-input-composer.css'].map((f) => readFileSync(join(dir, f), 'utf8')).join('\n')
const html = `<!doctype html><style>*{box-sizing:border-box}body{margin:0;width:340px;background:#000;color:#fff;font:15px sans-serif}
:root{--hs-bg:#000;--hs-fg:#fff;--hs-muted:#808080;--hs-dim:#808080}${sheets}
#hs-mc-input{caret-color:#f00}#hs-mc-input::before{visibility:hidden}</style>
<div id="hs-mc-inputbar"><div id="hs-mc-input" contenteditable="true" spellcheck="false" data-placeholder="send a message"></div></div>`

// the red run of the caret, top and bottom, in css px. it blinks: shots until one has it
async function caret(page: Page, reader: Page): Promise<[number, number] | null> {
  for (let i = 0; i < 40; i++) {
    const png = (await page.screenshot({ caret: 'initial', clip: { x: 0, y: 0, width: 340, height: 100 } })).toString('base64')
    const run = await reader.evaluate(async (png) => {
      const img = new Image()
      img.src = `data:image/png;base64,${png}`
      await img.decode()
      const c = document.createElement('canvas')
      ;[c.width, c.height] = [img.width, img.height]
      const g = c.getContext('2d')!
      g.drawImage(img, 0, 0)
      const d = g.getImageData(0, 0, img.width, img.height).data
      const ys: number[] = []
      for (let p = 0; p < d.length; p += 4) if (d[p] > 180 && d[p + 1] < 80 && d[p + 2] < 80) ys.push(Math.floor(p / 4 / img.width))
      return ys.length ? ([Math.min(...ys), Math.max(...ys) + 1] as [number, number]) : null
    }, png)
    if (run) return run
    await page.waitForTimeout(90)
  }
  return null
}

let bad = 0
for (const [name, engine] of Object.entries({ chromium, firefox, webkit })) {
  const browser = await engine.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 340, height: 100 } })
  const reader = await browser.newPage()
  const seen: Record<string, [number, number] | null> = {}
  await page.setContent(html)
  await page.click('#hs-mc-input')
  seen.empty = await caret(page, reader)
  await page.keyboard.type('a')
  seen.one = await caret(page, reader)
  await page.keyboard.press('Backspace')
  seen.deleted = await caret(page, reader)
  await page.evaluate(() => {
    const box = document.getElementById('hs-mc-input')!
    box.innerHTML = '<br>'
    getSelection()!.collapse(box, 0)
  })
  seen.br = await caret(page, reader)
  // a reply to someone: the dim prefix is the line, before and after the first character
  await page.evaluate(() => {
    const box = document.getElementById('hs-mc-input')!
    box.innerHTML = ''
    box.setAttribute('data-reply', '\u21aa@name ')
    box.focus()
  })
  seen.reply = await caret(page, reader)
  const box = await page.evaluate(() => document.getElementById('hs-mc-input')!.getBoundingClientRect().height)
  console.log(name, `box ${box}`, JSON.stringify(seen))
  if (name === 'firefox' && Object.values(seen).every((r) => !r)) {
    console.log('  unread: no caret in this engine screenshots')
    await browser.close()
    continue
  }
  const off = Object.entries(seen).filter(([, r]) => !r || !seen.one || Math.abs(r[0] - seen.one[0]) > 1)
  if (off.length) {
    bad++
    console.log('  FAIL caret not where it is after a character:', off.map(([k]) => k).join(', '))
  }
  await browser.close()
}
process.exit(bad ? 1 : 0)
