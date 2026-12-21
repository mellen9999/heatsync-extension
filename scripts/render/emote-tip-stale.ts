import { deflateSync } from 'node:zlib'
import { launchWithExtension } from '../lib/chromium'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, closeContext, errors, fail, fixtureHtml, ok } from './lib'

/**
 * The emote hover tooltip never shows one emote's picture under another's name. Hovering B right after A
 * used to keep A's picture in the tooltip until B's own picture arrived (the one <img> was reused, and a
 * browser keeps painting the old picture while the new one loads), and A's hi-res upgrade could land late.
 *
 * Each emote here has its own picture SIZE, so the picture the browser is really painting (naturalWidth)
 * says whose it is. Every animation frame the tooltip is up, its name and its picture must agree:
 * the picture is blank or the named emote's, never another's.
 *
 * TIP_STALE_SHOT=<path.png> writes a picture of the tooltip mid-race (the stale frame, or the fixed one).
 */
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (b: Buffer) => {
  let c = 0xffffffff
  for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
/** A solid w x h png. */
function png(w: number, h: number, [r, g, b]: [number, number, number]) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())])
  const raw = Buffer.concat(Array.from({ length: h }, () => row))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

type Emote = { name: string; id: string; w: number; ms: number; color: [number, number, number]; hw?: number; hms?: number }
/** The widths a picture of this emote may have: its own rungs, never another emote's. */
const widthsOf = (e: Emote) => [e.w, e.hw ?? e.w]
const emoteUrl = (e: Emote) => `https://cdn.7tv.app/emote/${e.id}/2x.webp`

export async function emoteTipStaleCheck() {
  console.log('\n── emote hover tooltip never wears the last emote ──')
  const shot = process.env.TIP_STALE_SHOT
  const prof = mkTmp('hs-ext-tipstale-')
  const c = await launchWithExtension(prof, ['--window-size=1500,900'])
  try {
    await c.route('https://kick.com/**', (r: any) => r.abort())
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route(PLATFORMS[0].glob, (r: any) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }),
    )
    // every picture the tooltip asks for (any rung) comes from here: its size says whose it is, its delay is the race
    const byId = new Map<string, Emote>()
    await c.route('https://cdn.7tv.app/**', async (r: any) => {
      const e = byId.get(r.request().url().split('/emote/')[1]?.split('/')[0] || '')
      if (!e) return r.abort()
      const hi = r.request().url().includes('/4x')
      const ms = hi ? (e.hms ?? e.ms) : e.ms
      const w = hi ? (e.hw ?? e.w) : e.w
      if (ms) await new Promise((res) => setTimeout(res, ms))
      await r
        .fulfill({
          status: 200,
          contentType: 'image/png',
          body: png(w, w, e.color),
          headers: { 'access-control-allow-origin': '*' },
        })
        .catch(() => {})
    })
    if (!c.serviceWorkers()[0]) await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const p = await c.newPage()
    await p.bringToFront()
    p.on('pageerror', (e: unknown) => errors.push(`emote-tip-stale: ${String(e).slice(0, 300)}`))
    await p.goto(PLATFORMS[0].url, { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-messages', { state: 'attached', timeout: 25_000 })

    let n = 0
    const mk = (
      name: string,
      w: number,
      ms: number,
      color: [number, number, number],
      hi?: { w: number; ms: number },
    ): Emote => {
      const e = { name, id: `STALE${++n}${name}`, w, ms, color, hw: hi?.w, hms: hi?.ms }
      byId.set(e.id, e)
      return e
    }
    // a row of emotes, side by side, each its own picture size; the chat copy is a data url (no network)
    const draw = (list: Emote[]) =>
      p.evaluate((rows: Array<Emote & { url: string }>) => {
        document.getElementById('tip-stale-row')?.remove()
        const c = document.createElement('canvas')
        c.width = c.height = 28
        c.getContext('2d')!.fillRect(0, 0, 28, 28)
        const chat = c.toDataURL()
        const row = document.createElement('div')
        row.id = 'tip-stale-row'
        row.style.cssText = 'position:fixed;left:200px;top:300px;z-index:2147483000;display:flex;gap:0;padding:40px 12px'
        rows.forEach((e) => {
          const w = document.createElement('span')
          w.className = 'hs-mc-emote-wrapper'
          w.dataset.emoteName = e.name
          w.dataset.emoteUrl = e.url
          w.dataset.state = 'global'
          w.dataset.source = '7tv'
          w.dataset.scope = 'channel'
          const img = document.createElement('img')
          img.className = 'hs-mc-emote'
          img.id = `ts-${e.name}`
          img.alt = e.name
          img.src = chat
          img.width = img.height = 28
          img.dataset.source = '7tv'
          w.appendChild(img)
          row.appendChild(w)
        })
        document.body.appendChild(row)
      }, list.map((e) => ({ ...e, url: emoteUrl(e) })))
    const centre = async (name: string) => {
      const b = await p.locator(`#ts-${name}`).boundingBox()
      if (!b) fail(`emote-tip-stale: no box for ${name}`)
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
    }
    const goTo = async (name: string) => {
      const { x, y } = await centre(name)
      await p.mouse.move(x, y)
    }
    // rAF sampler: every frame the tooltip is up, the name and the picture the browser is painting
    const startSampler = () =>
      p.evaluate(() => {
        const w = window as any
        w.__tipFrames = []
        w.__tipRun = true
        const tick = () => {
          if (!w.__tipRun) return
          const tip = document.getElementById('hs-emote-tooltip')
          if (tip?.classList.contains('visible')) {
            const img = tip.querySelector('img') as HTMLImageElement
            const shown = img && getComputedStyle(img).display !== 'none'
            w.__tipFrames.push({
              name: (tip.querySelector('.tooltip-name')?.textContent || '').trim(),
              nw: shown ? img.naturalWidth : 0,
            })
          }
        }
        // a timer, not rAF: a headless page makes frames only when something repaints, and the race is in between
        const id = setInterval(() => (w.__tipRun ? tick() : clearInterval(id)), 8)
        requestAnimationFrame(function f() {
          if (!w.__tipRun) return
          tick()
          requestAnimationFrame(f)
        })
      })
    const stopSampler = () =>
      p.evaluate(() => {
        const w = window as any
        w.__tipRun = false
        return w.__tipFrames as Array<{ name: string; nw: number }>
      })
    const wrongFrames = (frames: Array<{ name: string; nw: number }>, list: Emote[]) => {
      const by = new Map(list.map((e) => [e.name, e]))
      return frames.filter((f) => f.nw > 0 && by.get(f.name) && !widthsOf(by.get(f.name)!).includes(f.nw))
    }
    const nap = (ms: number) => p.waitForTimeout(ms)
    const snap = async (tag: string) => {
      if (shot && tag === (process.env.TIP_STALE_TAG || 'native')) await p.screenshot({ path: shot, clip: { x: 150, y: 150, width: 420, height: 260 } })
    }
    const verdict = (what: string, frames: Array<{ name: string; nw: number }>, list: Emote[]) => {
      const bad = wrongFrames(frames, list)
      if (!frames.length) fail(`${what}: the tooltip never showed`)
      if (bad.length) {
        const f = bad[0]
        const whose = list.find((e) => widthsOf(e).includes(f.nw))?.name
        fail(`${what}: ${bad.length} of ${frames.length} frames wore ${whose ?? `a ${f.nw}px picture`} under the name ${f.name}`)
      }
      ok(`${what}: ${frames.length} frames, the name and the picture always agree`)
    }

    // 1. A is loaded and hovered, then B (slow picture): A's picture must not sit under B's name while B loads
    {
      const A = mk('Aone', 28, 0, [255, 0, 255])
      const B = mk('Bone', 56, 1200, [0, 255, 255])
      await draw([A, B])
      await goTo('Aone')
      await p.waitForFunction(
        (w: number) => (document.querySelector('#hs-emote-tooltip img') as HTMLImageElement | null)?.naturalWidth === w,
        A.w,
        { timeout: 8000 },
      )
      await startSampler()
      await goTo('Bone')
      await nap(500)
      await snap('stale')
      await nap(1700)
      const frames = await stopSampler()
      verdict('A then a slow B', frames, [A, B])
      const last = frames[frames.length - 1]
      if (last.name !== B.name || last.nw !== B.w) fail(`A then a slow B: ended on ${last.name} / ${last.nw}px, wanted ${B.name} / ${B.w}px`)
      ok('A then a slow B: ends on B, drawn')
      await p.mouse.move(2, 2)
      await nap(100)
    }

    // 2. A is slow and still loading when B (fast) is hovered: A's late picture must not land on B
    {
      const A = mk('Atwo', 28, 900, [255, 0, 255])
      const B = mk('Btwo', 56, 0, [0, 255, 255])
      await draw([A, B])
      await startSampler()
      await goTo('Atwo')
      await nap(120)
      await goTo('Btwo')
      await nap(2200)
      const frames = await stopSampler()
      verdict('a slow A, then B inside its load', frames, [A, B])
      const last = frames[frames.length - 1]
      if (last.name !== B.name || last.nw !== B.w) fail(`a slow A then B: ended on ${last.name} / ${last.nw}px, wanted ${B.name} / ${B.w}px`)
      ok('a slow A then B: ends on B, drawn')
      await p.mouse.move(2, 2)
      await nap(100)
    }

    // 3. a fast A -> B -> A sweep over two slow pictures ends on the right emote
    {
      const A = mk('Athree', 28, 700, [255, 0, 255])
      const B = mk('Bthree', 56, 1100, [0, 255, 255])
      await draw([A, B])
      await startSampler()
      await goTo('Athree')
      await nap(60)
      await goTo('Bthree')
      await nap(60)
      await goTo('Athree')
      await nap(2400)
      const frames = await stopSampler()
      verdict('an A, B, A sweep', frames, [A, B])
      const last = frames[frames.length - 1]
      if (last.name !== A.name || last.nw !== A.w) fail(`an A, B, A sweep: ended on ${last.name} / ${last.nw}px, wanted ${A.name} / ${A.w}px`)
      ok('an A, B, A sweep: ends on A, drawn')
    }

    // 4. the native chat's own preview (content.js, a twitch page with the overlay off): A's hi-res upgrade, still on
    //    its way when B is hovered, must not repaint B's tooltip, nor move it to A
    {
      await p.mouse.move(2, 2)
      await p.evaluate(() => document.getElementById('tip-stale-row')?.remove())
      await nap(200)
      const A = mk('Afour', 28, 0, [255, 0, 255], { w: 112, ms: 2500 })
      const B = mk('Bfour', 56, 0, [0, 255, 255], { w: 224, ms: 9000 })
      await p.evaluate((rows: Array<{ name: string; url: string }>) => {
        const row = document.createElement('div')
        row.id = 'tip-stale-row'
        row.style.cssText = 'position:fixed;left:200px;top:300px;z-index:2147483000;display:flex;gap:40px;padding:40px 12px'
        for (const e of rows) {
          const w = document.createElement('span')
          w.className = 'heatsync-emote-wrapper'
          w.dataset.emoteName = e.name
          const img = document.createElement('img')
          img.className = 'heatsync-emote'
          img.id = `ts-${e.name}`
          img.alt = e.name
          img.src = e.url
          img.width = img.height = 28
          w.appendChild(img)
          row.appendChild(w)
        }
        document.body.appendChild(row)
      }, [A, B].map((e) => ({ name: e.name, url: emoteUrl(e) })))
      await p.waitForFunction(() => [...document.querySelectorAll('#tip-stale-row img')].every((i) => (i as HTMLImageElement).complete), null, { timeout: 8000 })
      await p.evaluate(() => {
        const w = window as any
        w.__tipFrames = []
        w.__tipRun = true
        const tick = () => {
          const tip = document.getElementById('heatsync-emote-preview-singleton')
          if (tip && getComputedStyle(tip).display !== 'none') {
            const img = tip.querySelector('img') as HTMLImageElement | null
            const r = tip.getBoundingClientRect()
            w.__tipFrames.push({
              name: (tip.querySelector('.heatsync-emote-preview-name')?.textContent || '').trim(),
              nw: img?.naturalWidth || 0,
              cx: Math.round(r.left + r.width / 2),
            })
          }
        }
        const id = setInterval(() => (w.__tipRun ? tick() : clearInterval(id)), 8)
      })
      await goTo('Afour')
      await nap(120)
      await goTo('Bfour')
      await nap(3200)
      await snap('native')
      const frames = (await p.evaluate(() => {
        const w = window as any
        w.__tipRun = false
        return w.__tipFrames
      })) as Array<{ name: string; nw: number; cx: number }>
      verdict('the native preview, A then B inside A\'s hi-res load', frames, [A, B])
      const bx = (await centre('Bfour')).x
      const off = frames.filter((f) => f.name === B.name && Math.abs(f.cx - bx) > 8)
      if (off.length) fail(`the native preview: ${off.length} frames of B sat ${Math.abs(off[0].cx - bx)}px from B (A's late picture moved it)`)
      ok('the native preview: B stays over B')
    }
  } finally {
    await closeContext(c, 'emote-tip-stale', prof)
  }
}

if (import.meta.main) {
  try {
    await emoteTipStaleCheck()
  } catch (e) {
    console.error(`✗ ${(e as Error).message}`)
    process.exit(1)
  }
  if (errors.length) {
    console.error(errors.join('\n'))
    process.exit(1)
  }
  process.exit(0)
}
