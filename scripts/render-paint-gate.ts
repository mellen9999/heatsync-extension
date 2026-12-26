/**
 * A painted name keeps moving, in a real browser, through everything a chat does to it.
 *
 *   bun scripts/render-paint-gate.ts
 *
 * No built extension and no network: the shipping paints.js, the paint compiler and the phase code are
 * bundled into a bare page, and a real heatsync paint spec (a flowing composited fill, the kind a saved
 * paint becomes) is painted onto rows the way the overlay builds them. After each action the name's own
 * animations are sampled twice, 400ms apart: every one of them must be running AND have advanced.
 *
 *   2026-12-26, "ennortix": the name stopped animating on its own. The mask cache (256 whole names) had
 *   pushed its mask out after a few hundred other painted names mounted, which takes the `hs-masked`
 *   gate and the moving fill with it, and nothing ever mounted it again.
 */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { CHROME_BIN, loadChromium } from './lib/chromium'
import { mkTmp } from './lib/tmp'

const ROOT = join(import.meta.dir, '..', 'src')
const tmp = mkTmp('hs-paint-gate-')
const entry = join(tmp, 'entry.js')
await Bun.write(
  entry,
  `import * as core from '${ROOT}/lib/paint-core.js'
import * as scene from '${ROOT}/lib/scene-spec.js'
import * as spec from '${ROOT}/lib/paint-spec.js'
import * as phase from '${ROOT}/lib/animation-phase.js'
import * as fill from '${ROOT}/lib/fill-layers.js'
import * as gm from '${ROOT}/lib/glyph-mask.js'
import * as P from '${ROOT}/multichat/paints.js'
Object.assign(globalThis, core, scene, spec, phase, fill, { maskFor: gm.maskFor, maskForText: gm.maskForText, supported: gm.supported, setOnReady: gm.setOnReady })
globalThis.P = P
`,
)
const built = await Bun.build({ entrypoints: [entry], target: 'browser' })
if (!built.success) {
  console.error(built.logs.join('\n'))
  process.exit(1)
}
const bundle = await built.outputs[0].text()

const failures: string[] = []
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) failures.push(msg)
}

const chromium = await loadChromium()
const browser = await chromium.launch({ executablePath: CHROME_BIN, args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 500, height: 400 } })
page.on('pageerror', (e: Error) => failures.push(`page error: ${e.message}`))
await page.setContent(
  '<!doctype html><html><body style="background:#000;color:#fff;margin:0">' +
    '<div id="list" style="height:300px;overflow:auto;display:flex;flex-direction:column-reverse"><div id="inner"></div></div></body></html>',
)
await page.addScriptTag({ content: bundle, type: 'module' })
await page.waitForFunction(() => (globalThis as any).P)

await page.evaluate(() => {
  const g = globalThis as any
  g.P.setHsPaintEntry('1', {
    v: 1,
    base: { type: 'linear', angle: 90, stops: [{ color: '#ff8700', pos: 0 }, { color: '#d70000', pos: 100 }] },
    effects: [{ id: 'pan', speed: 1 }],
    glow: null,
  })
  g.row = (name: string) => {
    const r = g.P.hsPaintRender('1', name)
    return `<div class="row" style="height:20px"><a class="hs-mc-user ${r.cls}" data-username="${name}" style="--hsp-t:${g.paintPhaseNow()}">${r.html}</a></div>`
  }
  g.inner = document.getElementById('inner')
  g.list = document.getElementById('list')
  g.sweep = () => document.dispatchEvent(new Event('scroll'))
  g.painted = () => document.querySelector('[data-username=ennortix]') as HTMLElement
  /** every animation under the name ran forward and none is paused */
  g.moving = async () => {
    const el = g.painted()
    const a0 = el.getAnimations({ subtree: true }).map((a: Animation) => Number(a.currentTime))
    await new Promise((r) => setTimeout(r, 400))
    const an: Animation[] = el.getAnimations({ subtree: true })
    const moved = an.map((a, i) => Number(a.currentTime) - a0[i])
    return an.length > 0 && an.every((a) => a.playState === 'running') && moved.every((d) => d > 200)
  }
  g.inner.innerHTML = g.row('ennortix')
})

const settle = (ms = 500) => page.waitForTimeout(ms)
const sweep = async () => {
  await page.evaluate(() => (globalThis as any).sweep())
  await settle()
}
const moving = (label: string) =>
  page.evaluate(() => (globalThis as any).moving()).then((ok) => check(ok as boolean, `${label}: the name is still moving`))

await sweep()
await moving('on first mount')

// a busy chat: more distinct painted names than the whole-name mask cache holds
for (let k = 0; k < 6; k++) {
  await page.evaluate((k) => {
    const g = globalThis as any
    for (let i = 0; i < 60; i++) g.inner.insertAdjacentHTML('afterbegin', g.row(`chatter${k}x${i}`))
  }, k)
  await sweep()
}
await moving('after 360 other painted names mounted')

// scroll away past the viewport gate's margin, and back
await page.evaluate(() => {
  const g = globalThis as any
  g.inner.insertAdjacentHTML('afterbegin', Array.from({ length: 200 }, (_, i) => `<div style="height:20px">${i}</div>`).join(''))
  g.list.scrollTop = -g.list.scrollHeight
})
await sweep()
const idle = await page.evaluate(() => (globalThis as any).painted().classList.contains('hs-mc-idle'))
check(idle as boolean, 'scrolled far away: the gate parks it')
await page.evaluate(() => {
  ;(globalThis as any).list.scrollTop = 0
})
await sweep()
await moving('scrolled away and back')

// the tab cache: rows leave the page and come back
await page.evaluate(() => {
  const g = globalThis as any
  g.frag = document.createDocumentFragment()
  while (g.inner.firstChild) g.frag.appendChild(g.inner.firstChild)
})
await settle(300)
await sweep()
await page.evaluate(() => {
  const g = globalThis as any
  g.inner.appendChild(g.frag)
})
await settle(600)
await moving('rows detached and put back (tab switch)')

// the pane hidden and shown
await page.evaluate(() => ((globalThis as any).list.style.display = 'none'))
await settle(400)
await page.evaluate(() => ((globalThis as any).list.style.display = 'flex'))
await settle(500)
await moving('pane hidden and shown')

// window blur, a pointer resting on the name and leaving, and the crowd dial's tiers
await page.evaluate(() => window.dispatchEvent(new Event('blur')))
await settle(300)
await moving('window blur')
const box = await page.evaluate(() => {
  const r = (globalThis as any).painted().getBoundingClientRect()
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
})
await page.mouse.move(box.x, box.y)
await settle(300)
await page.mouse.move(box.x + 250, box.y)
await settle(300)
await moving('hover on and off')
for (const tier of ['hs-paint-chunky', 'hs-paint-chunkier']) {
  await page.evaluate((t) => document.body.classList.add(t), tier)
  await settle(300)
  await moving(`crowd tier ${tier}`)
  await page.evaluate((t) => document.body.classList.remove(t), tier)
}

// paint motion off, then on again
await page.evaluate(() => {
  document.documentElement.dataset.hsPaintAnim = 'never'
  ;(globalThis as any).P.unmountAllHsFillLayers()
})
await settle(300)
await page.evaluate(() => {
  document.documentElement.dataset.hsPaintAnim = 'always'
  ;(globalThis as any).P.remountAllHsFillLayers()
})
await settle(500)
await moving('paint motion switched off and on')

await browser.close()
rmSync(tmp, { recursive: true, force: true })
if (failures.length) {
  console.error(`\n${failures.length} failed`)
  process.exit(1)
}
console.log('\npaint gate: all moving')
