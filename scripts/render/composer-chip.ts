import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { PLATFORMS, closeContext, errors, fail, fixtureHtml, ok, until, within } from './lib'

/** A solid w x h picture: the box lays an emote out by its own shape, so the shape is the fixture. */
const solidPng = (w: number, h: number) => {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    let crc = 0xffffffff
    for (const x of body) crc = table[(crc ^ x) & 0xff] ^ (crc >>> 8)
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE((crc ^ 0xffffffff) >>> 0)
    return Buffer.concat([len, body, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head[8] = 8
  head[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x9a)])
  const raw = Buffer.concat(Array.from({ length: h }, () => row))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Every modifier word a person can type after a chip, and a few chains. */
const WORDS = [
  'w!', 'h!', 'v!', 'z!', 'c!', 'p!', 'l!', 'r!', 's!', 'x!', 'y!',
  'ffzWide', 'ffzTall', 'ffzX', 'ffzY', 'ffzCursed', 'ffzSpin', 'ffzBounce',
  'w!h!', 'w!w!', 'w!w!w!', 'l!w!', 'r!ffzTall', 'ffzTallffzTall', 'w! w!', 'v!w!l!',
]

/**
 * What a modified chip does to the composer, in a real browser against the BUILT extension.
 *
 *   bun run build.js chrome --minify && bun -e "import {composerChipCheck} from './scripts/render/composer-chip'; await composerChipCheck(); process.exit(0)"
 *
 * A modifier changes a chip with a transform, and a transform moves nothing in the line: `LICK w!` painted the
 * picture twice as wide over a box that still held it at its old size. The part that grew drew past the composer's
 * own edge and over the text after it, and the caret sat underneath. The box has to hold what the chip paints:
 *
 *  1. THE REPORTED LINE. `LICK w!` typed by hand: the chip's painted box is inside the composer's box, and the caret
 *     is after it, not under it.
 *  2. EVERY MODIFIER WORD, at the start of the line, in the middle and at the end, on a wide picture, a square one
 *     and a narrow one: same two facts.
 *  3. A PICTURE TOO WIDE TO BE TWICE AS WIDE (the cap is 192px, the box about 240): it is shrunk to fit, still
 *     wider than it was drawn, never past the box.
 *  4. THE PANEL NARROWED UNDER A WIDE CHIP: the chip is fitted again, with no keystroke.
 *  5. The word is still the chip's on the wire (`w!` in its words), the fit only moved margins and the scale.
 */
export async function composerChipCheck() {
  console.log('\n── a modified chip stays inside the composer ──')
  const irc = startMockIrc()
  if (!irc) {
    console.log('  ! SKIPPED — openssl not available, so there is no live composer to type into.')
    console.log('    where a modified chip paints is going UNVERIFIED in this run.')
    return
  }
  const prof = mkdtempSync(join(tmpdir(), 'hs-ext-chip-'))
  const c = await launchWithExtension(prof, [
    '--window-size=1500,900',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ])
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route('https://api.frankerfacez.com/**', (r: any) => r.abort())
    await c.route('https://7tv.io/**', (r: any) => r.abort())
    await c.route('https://api.betterttv.net/**', (r: any) => r.abort())
    // the names are the pictures' shapes: LICK is three times as wide as tall, GIANT is past the chip's 192px cap
    const PICS: Record<string, Buffer> = {
      LICK: solidPng(96, 32),
      SQUARE: solidPng(32, 32),
      SLIM: solidPng(16, 32),
      GIANT: solidPng(400, 32),
    }
    await c.route('https://cdn.heatsync.org/**', (r: any) => {
      const n = r.request().url().split('/').pop()?.replace('.png', '') || ''
      r.fulfill({ status: 200, contentType: 'image/png', body: PICS[n] || PICS.SQUARE })
    })
    await c.route(PLATFORMS[0].glob, (r: any) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }),
    )
    // Signed in to heatsync.org too. Without that cookie the background's once-a-minute inventory poll finds no
    // account twice running, clears the owned set and tells every tab, and the seeded names stop turning into
    // chips: the sweep below outlasts two polls on a loaded runner, which is the whole of the CI wedge. With it,
    // the poll's request is aborted by the route above and the warm set is kept, as it is for a real signed-in user.
    await c.addCookies([
      { name: 'auth', value: 'harnesstoken0000', domain: 'heatsync.org', path: '/', secure: true },
      { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
    ])
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the composer chip check')

    // owned emotes turn into chips the moment their name is typed with a space after it
    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(async (names: string[]) => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
        user_info: { username: 'probeuser' },
        emote_inventory: names.map((name) => ({
          name,
          url: `https://cdn.heatsync.org/emote/${name}.png`,
          source: 'heatsync',
        })),
      })
    }, Object.keys(PICS))
    await seed.close()

    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`composer chip: ${String(e).slice(0, 300)}`))
    // the effects that move (spin, slide, shake) are content in motion; the box is asked about the chip at rest
    const open = async () => {
      await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
      await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
      await p.addStyleTag({ content: '#hs-mc-input img, #hs-mc-input .hs-input-stack { animation: none !important }' })
    }
    await open()

    const clear = async () => {
      await p.evaluate(() => {
        const i = document.getElementById('hs-mc-input')
        if (i) i.innerHTML = ''
      })
      await p.click('#hs-mc-input')
    }
    const type = async (s: string) => p.keyboard.type(s, { delay: 12 })
    // chips are drawn from a name followed by a space; wait until the picture has a size, then let the fit settle
    const settle = async (chips: number, ms = 8000) => {
      const got = await until(
        p,
        () =>
          p.evaluate(
            (n: number) => {
              const imgs = [...document.querySelectorAll('#hs-mc-input img.hs-input-emote')] as HTMLImageElement[]
              return imgs.length === n && imgs.every((i) => i.complete && i.naturalWidth && i.offsetWidth)
            },
            chips,
          ),
        ms,
      )
      await p.waitForTimeout(250)
      return got
    }
    // a name typed at machine speed is sometimes still a word when its space lands (the box turns it into a chip
    // on a later input): type the line again from nothing until its chip is there
    const tryLine = async (head: string) => {
      for (let i = 0; i < 4; i++) {
        await clear()
        await type(head)
        if (await settle(1, 2500)) return true
      }
      return false
    }
    const typeLine = async (head: string) => {
      if (!(await tryLine(head))) fail(`${JSON.stringify(head)} never made a chip in four tries`)
    }
    interface Look {
      box: { left: number; right: number; top: number; bottom: number }
      chips: { left: number; right: number; top: number; bottom: number; mods: string; words: string; style: string }[]
      caret: { left: number; right: number; top: number; bottom: number } | null
    }
    const look = (): Promise<Look> =>
      p.evaluate(() => {
        const box = document.getElementById('hs-mc-input') as HTMLElement
        const r = (e: Element | Range) => {
          const x = e.getBoundingClientRect()
          return { left: x.left, right: x.right, top: x.top, bottom: x.bottom }
        }
        const chips = [...box.querySelectorAll('img.hs-input-emote')].map((i) => ({
          ...r(i),
          mods: (i as HTMLElement).dataset.hsMods || '',
          words: (i as HTMLElement).dataset.hsWords || '',
          style: i.getAttribute('style') || '',
        }))
        const sel = getSelection()
        let caret: ReturnType<typeof r> | null = null
        if (sel?.rangeCount) {
          const range = sel.getRangeAt(0).cloneRange()
          range.collapse(true)
          const rects = range.getClientRects()
          if (rects.length) caret = r(range)
          if (rects.length) {
            const q = rects[0]
            caret = { left: q.left, right: q.right, top: q.top, bottom: q.bottom }
          } else {
            // a caret between two nodes has no rect of its own: ask where a zero-width marker would stand
            const mark = document.createElement('span')
            mark.textContent = '​'
            range.insertNode(mark)
            const q = mark.getBoundingClientRect()
            caret = { left: q.left, right: q.right, top: q.top, bottom: q.bottom }
            mark.remove()
          }
        }
        return { box: r(box), chips, caret }
      })
    const EPS = 0.5
    /** every fact the box owes: each chip inside it, the caret inside it and not under a chip */
    const verdict = (l: Look): string[] => {
      const bad: string[] = []
      const B = l.box
      l.chips.forEach((k, i) => {
        if (k.left < B.left - EPS) bad.push(`chip ${i} draws ${(B.left - k.left).toFixed(1)}px past the box's left edge`)
        if (k.right > B.right + EPS) bad.push(`chip ${i} draws ${(k.right - B.right).toFixed(1)}px past the box's right edge`)
        if (k.top < B.top - EPS) bad.push(`chip ${i} draws ${(B.top - k.top).toFixed(1)}px past the box's top edge`)
        if (k.bottom > B.bottom + EPS) bad.push(`chip ${i} draws ${(k.bottom - B.bottom).toFixed(1)}px past the box's bottom edge`)
      })
      const K = l.caret
      if (!K) bad.push('no caret rect: the caret is nowhere')
      else {
        if (K.left < B.left - EPS || K.right > B.right + EPS || K.top < B.top - EPS || K.bottom > B.bottom + EPS) {
          bad.push('the caret is outside the box')
        }
        l.chips.forEach((k, i) => {
          const under = K.left < k.right - EPS && K.right > k.left + EPS && K.top < k.bottom - EPS && K.bottom > k.top + EPS
          if (under) bad.push(`the caret is under chip ${i} (caret x ${K.left.toFixed(1)}, chip ${k.left.toFixed(1)}..${k.right.toFixed(1)})`)
        })
      }
      return bad
    }

    // the fit lands a frame or more after the keystroke (it is asked by the box, not run inside the key handler), and
    // on a loaded machine that is later than a fixed sleep: wait for the verdict to be clean, up to a bound, and
    // let the caller judge what is left. A real overflow stays overflowing for the whole bound.
    const fitted = async () => {
      let last = await look()
      await until(
        p,
        async () => {
          last = await look()
          return verdict(last).length === 0
        },
        5000,
      )
      return last
    }

    await p.waitForTimeout(2500)

    // ── 1. the reported line ────────────────────────────────────────────────
    await typeLine('LICK w! ')
    let l = await fitted()
    if (!l.chips[0]?.mods.split(',').includes('wide')) {
      fail(`"LICK w! " never widened the chip (mods ${JSON.stringify(l.chips[0]?.mods)}, ${JSON.stringify(l.chips[0]?.words)})`)
    }
    let bad = verdict(l)
    if (bad.length) fail(`LICK w! — ${bad.join('; ')} [${l.chips[0].style}] box ${l.box.right - l.box.left}`)
    ok('LICK w! — the chip is wider and inside the composer, and the caret is after it')

    // the word went to the chip, and the box is still the line: the wire carries it
    if (!/w!/.test(l.chips[0].words)) fail(`the chip lost its word: ${JSON.stringify(l.chips[0].words)}`)

    // ── 2. every word, three places in the line, three shapes of picture ─────
    const places: [string, (pic: string, w: string) => [string, string]][] = [
      ['start', (pic, w) => [`${pic} ${w} `, 'tail']],
      ['middle', (pic, w) => [`hi ${pic} ${w} `, 'tail']],
      ['end', (pic, w) => [`hi ${pic} ${w} `, '']],
    ]
    let swept = 0
    const unsettled: string[] = []
    let streak = 0
    // what the page looked like when a line would not draw: a run of misses is a page that stopped chipping, and
    // it fails at once with this in hand instead of spending four tries a line on a hundred lines
    const pageState = async () => {
      const st = await within(
        'chip check: reading the page after a miss',
        p.evaluate(() => {
          const input = document.getElementById('hs-mc-input')
          return {
            url: location.href,
            html: (input?.innerHTML || '').slice(0, 500),
            imgs: [...document.querySelectorAll('#hs-mc-input img')].map((i) => {
              const m = i as HTMLImageElement
              return [m.complete, m.naturalWidth, m.offsetWidth, m.src.slice(-24)]
            }),
          }
        }),
        5000,
      ).catch((e: Error) => ({ unreadable: e.message }))
      // the owned set the box turns names into chips from lives in storage: is it still there
      const inv = await within(
        'chip check: reading the stored inventory',
        (async () => {
          const q = await c.newPage()
          try {
            await q.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
            // @ts-ignore — extension page
            return await q.evaluate(async () => ((await chrome.storage.local.get('emote_inventory')).emote_inventory || []).map((e: any) => e.name))
          } finally {
            await q.close()
          }
        })(),
        10_000,
      ).catch((e: Error) => `unreadable: ${e.message}`)
      return JSON.stringify({ ...st, inventory: inv })
    }
    for (const pic of ['LICK', 'SQUARE', 'SLIM']) {
      for (const [where, line] of places) {
        for (const w of pic === 'LICK' ? WORDS : WORDS.slice(0, 4)) {
          const [head, tail] = line(pic, w)
          if (!(await tryLine(head))) {
            streak++
            if (streak >= 4) fail(`${streak} lines in a row never drew a chip, the last ${JSON.stringify(head)}: ${await pageState()} errors=${JSON.stringify(errors)}`)
            unsettled.push(head) // the page never drew this chip: not a verdict on the box, counted and capped below
            continue
          }
          streak = 0
          if (tail) await type(tail)
          await p.waitForTimeout(120)
          l = await fitted()
          const k = l.chips[0]
          if (!k || !k.words) {
            const html = await p.evaluate(() => document.getElementById('hs-mc-input')?.innerHTML.slice(0, 700))
            fail(`${pic} ${w} at the ${where}: the word was not taken by the chip (${JSON.stringify(k)}) ${html} errors=${JSON.stringify(errors)}`)
          }
          bad = verdict(l)
          if (bad.length) fail(`${pic} ${w} at the ${where} — ${bad.join('; ')}`)
          swept++
        }
      }
    }
    if (unsettled.length > swept / 10) fail(`${unsettled.length} lines never drew a chip: ${JSON.stringify(unsettled.slice(0, 8))}`)
    ok(`${swept} lines (every word on LICK, four on SQUARE and SLIM, x start, middle, end): every chip inside the box, the caret after it`)

    // ── 3. a picture too wide to be twice as wide ───────────────────────────
    for (const w of ['w!', 'w!w!', 'l!']) {
      await typeLine(`GIANT ${w} `)
      l = await fitted()
      bad = verdict(l)
      if (bad.length) fail(`GIANT ${w} — ${bad.join('; ')}`)
    }
    await typeLine('GIANT ')
    const plain = (await look()).chips[0]
    await type('w! ')
    await settle(1)
    const wide = (await look()).chips[0]
    if (!(wide.right - wide.left > plain.right - plain.left)) {
      fail(`GIANT w! is no wider than GIANT (${(wide.right - wide.left).toFixed(1)}px vs ${(plain.right - plain.left).toFixed(1)}px): the fit shrank it away`)
    }
    ok('a picture too wide to double is wider than it was and still inside the box')

    // ── 4. the panel narrowed under a wide chip ────────────────────────────
    await typeLine('LICK w!w! ')
    const w0 = (await look()).box
    await p.evaluate(() => {
      const box = document.getElementById('hs-mc-inputbar') as HTMLElement
      box.style.setProperty('width', '170px', 'important')
      box.style.setProperty('flex', '0 0 170px', 'important')
    })
    const narrowed = await until(
      p,
      async () => {
        const n = await look()
        return n.box.right - n.box.left < w0.right - w0.left - 20
      },
      8000,
    )
    if (!narrowed) fail('LICK w!w! — the box never narrowed')
    // the refit is a resize callback and then a frame: a loaded runner paints it late, so wait for the
    // chip to fit (fitted polls) rather than read once after a fixed sleep; a refit that never comes still fails
    l = await fitted()
    bad = verdict(l)
    if (bad.length) fail(`LICK w!w! after the box narrowed to ${(l.box.right - l.box.left).toFixed(0)}px — ${bad.join('; ')}`)
    ok('the box narrowed under a wide chip: the chip fitted again with no keystroke')
  } finally {
    // the mock's listener keeps the process alive: without this the run printed its verdict and never exited
    irc.stop()
    await closeContext(c, 'composer chip', prof)
  }
}
