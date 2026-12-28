/**
 * A painted name's last letter stays on screen when the chat font changes. Real chromium, the built extension,
 * the mock twitch IRC and a real heatsync paint spec (the scene + breathing fill a saved paint becomes).
 *
 *   2026-12-28, "ennortix": the x of his name was missing. A composited fill is cut to the width its mask was
 *   measured at, and that measure came from a box read once, off the first painted name, in the font the chat
 *   had THEN. The font setting landing afterwards (or changed in settings) left every later name's fill as
 *   wide as the old face, so a name drawn larger lost its last letters to a transparent strip.
 *
 *   bun run build.js chrome --no-test && bun scripts/render-name-paint-font.ts
 */
import { bootStage } from './render/store-stage'

const failures: string[] = []
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) failures.push(msg)
}
// his saved paint, as /api/paints serves it: amber fill that breathes, a graveyard scene, three effects
const spec = {
  v: 2,
  base: { type: 'linear', angle: 45, stops: [{ pos: 0, color: '#ffb000' }] },
  fill: { hue: null, angle: 45, layers: [{ kind: 'linear', tilt: 0, stops: [{ pos: 0, color: '#ffb000' }], motion: null }], breathe: { depth: 0.5, speed: 1 } },
  glow: null,
  scene: { weather: { id: 'embers', tint: '#ff000a', speed: 1, density: 1 }, backdrop: { id: 'graveyard', tint: '#808080', speed: 1 } },
  effects: [{ id: 'glitch', speed: 1 }, { id: 'swing', speed: 0.85 }, { id: 'pulse', speed: 1 }],
}
const s = await bootStage({ channels: [{ id: 'a', twitch: 'harnessroom' }], room: [], viewer: 'viewer', size: { w: 520, h: 420 }, settings: { fontFamily: 'monospace', fontSize: 13 } })
let n = 0
try {
  await s.c.route('https://heatsync.org/api/paints**', (r: any) => {
    const ids = (new URL(r.request().url()).searchParams.get('ids') || '').split(',').filter(Boolean)
    const paints: Record<string, unknown> = {}
    for (const id of ids) paints[id] = id === '37005319' ? spec : null
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ paints, colors: {}, plus: {}, badges: {} }) })
  })
  const say = (text: string, who = 'ennortix', uid = 37005319) => {
    n++
    s.irc.push(`@badges=;color=#FFB000;display-name=${who};id=x${n};room-id=1;tmi-sent-ts=${Date.now() - 5000 + n};user-id=${uid} :${who}!${who}@${who}.tmi.twitch.tv PRIVMSG #harnessroom :${text}\r\n`)
  }
  // the first rows sit under the panel's loading line: his name is lowered out from beneath it
  for (const f of ['a', 'b', 'c']) say(`filler ${f}`, 'plainfriend', 4242)
  const names = () => s.p.evaluate(() => [...document.querySelectorAll('#hs-mc-messages [class*="hsp-"] .hs-name')].length)
  const lastGlyph = () =>
    s.p.evaluate(() => {
      const box = [...document.querySelectorAll('#hs-mc-messages [class*="hsp-"] .hs-name')].pop() as HTMLElement
      const tn = box.firstChild as Text
      const rg = document.createRange()
      rg.setStart(tn, tn.length - 1)
      rg.setEnd(tn, tn.length)
      const r = rg.getBoundingClientRect()
      const fill = box.querySelector('i.hs-fl0') as HTMLElement | null
      return { x: r.x, y: r.y, w: r.width, h: r.height, masked: box.classList.contains('hs-masked'), fillW: fill?.getBoundingClientRect().width ?? 0, textW: box.getBoundingClientRect().width }
    })
  // the share of the last letter's own rectangle that is amber, counted in the page (the screenshot is a PNG)
  const ink = async (g: { x: number; y: number; w: number; h: number }) => {
    const buf = await s.p.screenshot({ clip: { x: g.x, y: g.y, width: Math.max(1, g.w), height: Math.max(1, g.h) }, type: 'png' })
    if (process.env.OUT) await Bun.write(`${process.env.OUT}/glyph-${Date.now()}.png`, buf)
    const cnt = await s.p.evaluate(async (b64: string) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
      const cv = new OffscreenCanvas(bmp.width, bmp.height)
      const g = cv.getContext('2d') as OffscreenCanvasRenderingContext2D
      g.drawImage(bmp, 0, 0)
      const d = g.getImageData(0, 0, bmp.width, bmp.height).data
      let k = 0
      for (let i = 0; i < d.length; i += 4) if (d[i] > 80 && d[i + 1] > d[i] * 0.4 && d[i] - d[i + 2] > 50) k++
      return k / (bmp.width * bmp.height)
    }, buf.toString('base64'))
    return cnt
  }

  // the name swings, pulses and breathes, so the brightest of a few frames is the one that says whether the letter is there
  const brightestInk = async () => {
    let best = 0
    let g = await lastGlyph()
    for (let k = 0; k < 8; k++) {
      g = await lastGlyph()
      best = Math.max(best, await ink(g))
      await s.p.waitForTimeout(260)
    }
    return { g, best }
  }

  say('first')
  await s.p.waitForTimeout(3000)
  check((await names()) === 1, 'his name is painted')
  const { g: before, best: inkBefore } = await brightestInk()
  check(before.masked, 'the fill is composited')
  check(inkBefore >= 0.08, `the x is drawn at the starting font (${inkBefore.toFixed(2)} of its box amber)`)

  // the chat font goes up: a bigger face, the page's own sans
  await s.ep.evaluate(async () => {
    // @ts-ignore — extension page
    const cur = (await chrome.storage.sync.get('ui_settings')).ui_settings || {}
    // @ts-ignore
    await chrome.storage.sync.set({ ui_settings: { ...cur, fontFamily: 'twitch', fontSize: 20 } })
  })
  await s.p.waitForTimeout(1500)
  say('second')
  await s.p.waitForTimeout(3000)
  const { g: after, best: inkAfter } = await brightestInk()
  check(after.masked, 'the new line is composited too')
  check(after.fillW >= after.textW - 1, `the fill is as wide as the name (${after.fillW.toFixed(1)} of ${after.textW.toFixed(1)}px)`)
  check(inkAfter >= 0.08, `the x is drawn after the font change (${inkAfter.toFixed(2)} of its box amber)`)
  // and the line drawn BEFORE the change follows it too
  const rows: { w: number; fillW: number }[] = await s.p.evaluate(() =>
    [...document.querySelectorAll('#hs-mc-messages [class*="hsp-"] .hs-name')].map((b) => ({ w: b.getBoundingClientRect().width, fillW: (b.querySelector('i.hs-fl0') as HTMLElement)?.getBoundingClientRect().width ?? 0 })),
  )
  check(rows.length === 2 && rows.every((r) => r.fillW >= r.w - 1), `both lines' fills span their names (${JSON.stringify(rows.map((r) => [Math.round(r.fillW), Math.round(r.w)]))})`)
} finally {
  await s.stop()
}
if (failures.length) {
  console.log(`\n${failures.length} failed`)
  process.exit(1)
}
console.log('\nall passed')
