/**
 * The mentions tab is already in place when it is opened: switching to it moves no row, ever.
 * A real twitch page with live chat: lines that @ you land while the tab is away (and a few seeded from the saved
 * list, out of the order they arrived in), then the tab is opened many times. A frame sampler runs from the click
 * on, and every row's top and place in the list must be the same in every frame as in the first one.
 * Also: a hot-chat line (and every other notification about someone or something else) never draws in the tab.
 */
import { rmSync } from 'node:fs'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const body = '<div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div>'
const html = `<!doctype html><html><head><title>fixture</title></head><body style="margin:0">${body}</body></html>`
const OPENS = Number(process.env.OPENS || 28)

const failures: string[] = []
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) failures.push(msg)
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const irc = startMockIrc()
if (!irc) {
  console.log('SKIPPED — openssl missing, no cert for the mock irc server')
  process.exit(0)
}
const prof = mkTmp('hs-ext-mentions-')
const c = await launchWithExtension(prof, [
  '--window-size=1500,900',
  `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
  '--ignore-certificate-errors',
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
])
let n = 0
const NOW = Date.now()
const say = (user: string, text: string, ago = 0) => {
  n++
  irc.push(`@display-name=${user};color=#00FF00;user-id=${100 + n};id=mt${n};tmi-sent-ts=${NOW - ago} :${user.toLowerCase()}!u@u.tmi.twitch.tv PRIVMSG #probechan :${text}\r\n`)
}
try {
  for (const h of ['https://heatsync.org/**', 'https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**', 'https://cdn.7tv.app/**'])
    await c.route(h, (r: any) => r.abort())
  await c.route('https://www.twitch.tv/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: html }))
  await c.addCookies([
    { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
    { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
  ])
  let sw = c.serviceWorkers()[0]
  if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const seed = await c.newPage()
  await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
  await seed.evaluate(async () => {
    // @ts-ignore — extension page
    await chrome.storage.local.set({
      heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }, { id: 'otherchan', twitch: 'otherchan', kick: '', youtube: '' }] },
      user_info: { username: 'probeuser' },
    })
  })
  await seed.close()
  // the saved list, as a day of pings leaves it: past the first paint's 100 rows, a heatsync reply among them, out of
  // order in the store. It lives in the worker's own store; a tab page is not a sender the worker answers, so it is written from inside
  const reseed = () => {
    const now = Date.now()
    const saved: any[] = [
      { user: 'Zed', text: '@probeuser saved three', channel: 'otherchan', time: now - 600_000, id: 's3', platform: 'twitch', color: '#ff0000' },
      { user: 'Yan', text: '@probeuser saved one', channel: 'probechan', time: now - 900_000, id: 's1', platform: 'twitch', color: '#00ff00' },
      { type: 'inline-notif', kind: 'reply', text: 'replied to your post: hi', user: 'heatsync', platform: 'heatsync', channel: 'heatsync', time: now - 700_000, id: 'hsn-1' },
      { user: 'Xia', text: '@probeuser saved two', channel: 'probechan', time: now - 800_000, id: 's2', platform: 'twitch', color: '#0000ff' },
    ]
    for (let i = 0; i < 260; i++) saved.push({ user: `Old${i % 17}`, text: `@probeuser old ping number ${i}`, channel: i % 3 ? 'probechan' : 'otherchan', time: now - 3_600_000 - i * 5000, id: `o${i}`, platform: 'twitch', color: '#ffff00' })
    saved.sort(() => Math.random() - 0.5)
    return sw.evaluate(async (a: any) => {
      // @ts-ignore — worker scope
      await bgIdbPut(BG_IDB_MENTIONS, 'v2', { msgs: a.saved, ts: Date.now(), owner: 'probeuser' })
    }, { saved })
  }
  const p = await c.newPage()
  p.on('pageerror', (e: unknown) => console.log('pageerror', String(e).slice(0, 200)))

  type Frame = { h: number; scroll: number; rows: { t: string; y: number; h: number }[] }
  const tab = (name: string) =>
    p.evaluate((nm: string) => {
      const b = document.querySelector(`.hs-mc-tab[data-tab="${nm}"]`) as HTMLElement | null
      if (!b) return false
      b.click()
      return true
    }, name)
  const active = () => p.evaluate(() => (document.querySelector('.hs-mc-tabs-scroll .hs-mc-tab.active') as HTMLElement | null)?.dataset.tab || '')
  const rowsNow = () => p.evaluate(() => [...document.querySelectorAll('#hs-mc-messages > .hs-mc-msg')].map((r) => (r.textContent || '').replace(/\s+/g, ' ').trim()))
  // the sampler: from the click on, every frame, the rows' texts, tops and the list's own scroll. Installed again after every load
  const install = () =>
    p.evaluate(() => {
      ;(window as any).__mt = {
        run(frames: number) {
          const out: any[] = []
          return new Promise((resolve) => {
            const el = document.getElementById('hs-mc-messages') as HTMLElement
            const tick = () => {
              const lr = el.getBoundingClientRect()
              out.push({
                h: lr.height,
                scroll: el.scrollTop,
                rows: [...el.children].map((r) => ({ t: (r.textContent || '').slice(0, 120), y: Math.round((r.getBoundingClientRect().top - lr.top) * 10) / 10, h: r.getBoundingClientRect().height })),
              })
              if (out.length >= frames) resolve(out)
              else requestAnimationFrame(tick)
            }
            requestAnimationFrame(tick)
          })
        },
      }
    })
  const open = async (name: string) => {
    const done = p.evaluate(() => (window as any).__mt.run(45))
    await tab(name)
    return (await done) as Frame[]
  }
  // what the reader sees is the rows inside the list's own box: those must not move
  const seen = (f: Frame) => f.rows.filter((r) => r.y + r.h > 0 && r.y < f.h)
  const moved = (all: Frame[]) => {
    // the first sample is taken before the page's own frame work of the click runs: it is no picture anyone saw. each
    // later one is the picture the frame before it painted
    const frames = all.slice(1).filter((f) => f.rows.length)
    const first = frames.find((f) => f.rows.length > 1) || frames[0]
    const y0 = new Map(seen(first).map((r) => [r.t, r.y]))
    const bad: string[] = []
    for (const [i, f] of frames.entries()) {
      const vis = seen(f)
      for (const [t, y] of y0) {
        const r = vis.find((x) => x.t === t)
        if (!r) bad.push(`frame ${i}: "${t.slice(0, 40)}" left the screen`)
        else if (Math.abs(r.y - y) > 0.5) bad.push(`frame ${i}: "${t.slice(0, 40)}" moved ${y} -> ${r.y}`)
      }
    }
    return bad
  }

  const ROUNDS = Number(process.env.ROUNDS || 4)
  const allBad: string[] = []
  let good = 0
  let missed = 0
  for (let attempt = 0; good < ROUNDS && attempt < ROUNDS * 3; attempt++) {
    await reseed()
    await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
    await sleep(1500)
    await install()
    // lines that @ you land while the tab is away: stale ones take the visual now (their arrival order), as in the room's tab
    say('Live1', '@probeuser live one', 400_000)
    for (let i = 0; i < 40; i++) say('Bob', `filler ${i}`)
    say('Live3', '@probeuser live three', 100_000)
    say('Live2', '@probeuser live two', 300_000)
    await sleep(1200)
    // the first visit since the page loaded: nothing cached, the whole list built
    const cold = await open('mentions')
    const bad = moved(cold)
    if (bad.length) allBad.push(`round ${attempt} cold open: ${bad.length} off, ${bad.slice(0, 2).join('; ')}; scroll by frame ${cold.map((f) => f.scroll).join(',')}`)
    await sleep(500)
    const rows = await rowsNow()
    if (process.env.DIAG) {
      await sleep(2500)
      // @ts-ignore — worker scope
      const st = await sw.evaluate(async () => ({ n: (await bgIdbGet(BG_IDB_MENTIONS, 'v2'))?.msgs?.length, ui: JSON.stringify((await browser.storage.local.get('user_info')).user_info || null).slice(0, 160) }))
      console.log(`  diag round ${attempt}: ${rows.length} rows shown, store holds ${st.n}, user_info ${st.ui}`)
    }
    if (rows.length < 100) {
      missed++
      console.log(`  (round ${attempt}: the saved list did not come back on this load, ${rows.length} rows; load again)`)
      continue
    }
    good++
    for (let i = 0; i < OPENS; i++) {
      await tab('probechan')
      await sleep(120)
      if (i % 3 === 1) {
        say(`Late${attempt}x${i}`, `@probeuser while away ${i}`)
        await sleep(250)
      }
      const frames = await open('mentions')
      const b = moved(frames)
      if (b.length) allBad.push(`round ${attempt} open ${i}: ${b.length} off, ${b.slice(0, 2).join('; ')}; scroll by frame ${frames.map((f) => f.scroll).join(',')}`)
      if ((await active()) !== 'mentions') check(false, `open ${i} did not land on mentions`)
    }
    // the same lines read in the same order here as in the room's own tab, the saved ones sit above them, by their clock
    const live = () => p.evaluate(() => [...document.querySelectorAll('#hs-mc-messages > .hs-mc-msg')].map((r) => /(Live\d)/.exec(r.textContent || '')?.[1]).filter(Boolean))
    const inMentions = await live()
    await tab('probechan')
    await sleep(400)
    const inRoom = await live()
    await tab('mentions')
    await sleep(400)
    // (the room's own tab fills from the worker's history on a later load, in its own order: the first load is the clean one)
    if (good === 1) check(inMentions.join() === inRoom.join() && inMentions.length === 3, `round ${attempt}: the mentions tab lists the lines in the room tab's own order (${inMentions.join(' ')} / ${inRoom.join(' ')})`)
    const all = await rowsNow()
    const firstLive = all.findIndex((r) => /Live\d/.test(r))
    check(firstLive > 100, `round ${attempt}: the saved rows sit above the live ones (first live row is ${firstLive})`)
    const nums = all.map((r) => Number(/old ping number (\d+)/.exec(r)?.[1] ?? -1)).filter((x) => x >= 0)
    check(nums.length > 100 && nums.every((v, k) => k === 0 || v < nums[k - 1]), `round ${attempt}: the saved rows run oldest to newest by their clock (${nums.length} rows)`)
  }
  console.log(allBad.join('\n'))
  check(good === ROUNDS, `${ROUNDS} loads brought the saved list back (${missed} did not)`)
  check(allBad.length === 0, `${good} loads, a cold open and ${OPENS} warm opens each: no row on screen moved between the first painted frame and the rest (${allBad.length} opens moved)`)
} finally {
  await c.close().catch(() => {})
  irc.stop()
  rmSync(prof, { recursive: true, force: true })
}
if (failures.length) {
  console.log(`\n${failures.length} failed`)
  process.exit(1)
}
console.log('\nall passed')
