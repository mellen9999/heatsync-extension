/**
 * Come back to a chat you had scrolled up in: the list must follow the live tail again, not stay on the moment you
 * left. The reader scrolls to the top (older rows load, the window is pinned to the newest row they had), lands back
 * at the list's end while the page is not drawing frames (a background tab runs no rAF, so the scroll handler that
 * lets go of the pin never ran), the page comes back and a render sees a list sitting at its tail: it resumed
 * following but kept the pin, so every line after that moment was cut from the pane. Chat looked rolled back to
 * the moment the reader paused, with 1500 rows to scroll through, until a reload. ("when im on other tabs and
 * switch back, chat is rolled back to something from the past and i have to refresh".)
 */
import { rmSync } from 'node:fs'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const body = '<div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div>'
const html = `<!doctype html><html><head><title>fixture</title></head><body style="margin:0">${body}</body></html>`

const failures: string[] = []
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) failures.push(msg)
}

const irc = startMockIrc()
if (!irc) {
  console.log('SKIPPED — openssl missing, no cert for the mock irc server')
  process.exit(0)
}
const prof = mkTmp('hs-ext-returntail-')
const c = await launchWithExtension(prof, [
  '--window-size=1500,900',
  `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
  '--ignore-certificate-errors',
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
])
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let n = 0
const T0 = Date.now() - 4000 * 50
const line = () => {
  n++
  return `@display-name=chatter${n % 9};color=#00FF00;user-id=${100 + (n % 9)};id=m${n};tmi-sent-ts=${T0 + n * 50} :chatter${n % 9}!c@c.tmi.twitch.tv PRIVMSG #probechan :line number ${n}\r\n`
}
const feed = async (count: number) => {
  for (let i = 0; i < count; i += 25) {
    for (let j = 0; j < 25 && i + j < count; j++) irc.push(line())
    await sleep(40)
  }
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
      heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
      user_info: { username: 'probeuser' },
    })
  })
  await seed.close()
  const p = await c.newPage()
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
  await sleep(2500)

  const reader = () =>
    p.evaluate(() => {
      delete document.documentElement.dataset.hsDbg
      document.dispatchEvent(new CustomEvent('hs-dbg-probe'))
      const raw = document.documentElement.dataset.hsDbg
      const r = raw ? JSON.parse(raw).reader : null
      const el = document.getElementById('hs-mc-messages') as HTMLElement
      const rows = [...el.querySelectorAll('.hs-mc-msg')]
      const last = rows.at(-1)?.textContent?.match(/line number (\d+)/)?.[1]
      const first = rows[0]?.textContent?.match(/line number (\d+)/)?.[1]
      const nums = rows.map((x) => Number(x.textContent?.match(/line number (\d+)/)?.[1] || 0))
      const holes = nums.filter((v, i) => i > 0 && v !== nums[i - 1] + 1).length
      return { reader: r, holes, rows: rows.length, first: first ? Number(first) : 0, newest: last ? Number(last) : 0, gap: el.scrollHeight - el.scrollTop - el.clientHeight, hidden: document.hidden }
    })

  await feed(900)
  await sleep(800)
  const s0 = await reader()
  console.log('after first feed', JSON.stringify(s0))
  check(s0.newest === n, `the pane shows the newest line before the scroll (${s0.newest} of ${n})`)

  // a real wheel to the top: older rows load and the window is pinned to the newest row the reader had
  const box = await p.locator('#hs-mc-messages').boundingBox()
  await p.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  for (let i = 0; i < 12; i++) {
    await p.mouse.wheel(0, -3000)
    await sleep(250)
  }
  await sleep(500)
  const s1 = await reader()
  console.log('scrolled up', JSON.stringify(s1))
  check(s1.rows > s0.rows && s1.first === 1, 'scrolled to the top: older rows loaded above')
  // the reader's state comes from the dev build's probe; a packaged build has none and the rows are the proof
  if (s1.reader) check(s1.reader.paused === true && s1.reader.older > 0, 'scrolled to the top: paused, window pinned')

  // the page stops drawing frames (a tab behind another): its scroll events and rAF never run, and the list lands at
  // its end. Chromium's headless tabs never report hidden, so the extension's own world is told it is (its document
  // reads hidden, no focus, rAF held, scroll and scrollend swallowed), exactly what a background tab gives it
  const cdp = await c.newCDPSession(p)
  const ctxs: any[] = []
  cdp.on('Runtime.executionContextCreated', (e: any) => ctxs.push(e.context))
  await cdp.send('Runtime.enable')
  const ext = ctxs.find((x) => String(x.origin).startsWith('chrome-extension://'))
  if (!ext) throw new Error('no extension world on the page')
  const inExt = async (expression: string) => {
    const r: any = await cdp.send('Runtime.evaluate', { contextId: ext.id, expression, returnByValue: true })
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails))
    return r.result?.value
  }
  await inExt(`(() => {
    const d = document
    const h = (window.__hsHide = { raf: [], origRaf: window.requestAnimationFrame.bind(window) })
    Object.defineProperty(d, 'hidden', { get: () => true, configurable: true })
    Object.defineProperty(d, 'visibilityState', { get: () => 'hidden', configurable: true })
    d.hasFocus = () => false
    window.requestAnimationFrame = (f) => (h.raf.push(f), 1)
    h.sw = (e) => e.stopImmediatePropagation()
    window.addEventListener('scroll', h.sw, true)
    window.addEventListener('scrollend', h.sw, true)
    d.dispatchEvent(new Event('visibilitychange'))
  })()`)
  await p.evaluate(() => {
    const el = document.getElementById('hs-mc-messages') as HTMLElement
    el.scrollTop = el.scrollHeight
  })
  await sleep(600)
  await feed(300)
  const hid = await reader()
  console.log('while hidden', JSON.stringify(hid))
  await inExt(`(() => {
    const d = document
    const h = window.__hsHide
    delete d.hidden
    delete d.visibilityState
    delete d.hasFocus
    d.dispatchEvent(new Event('visibilitychange'))
    window.requestAnimationFrame = h.origRaf
    window.removeEventListener('scroll', h.sw, true)
    window.removeEventListener('scrollend', h.sw, true)
    for (const f of h.raf.splice(0)) h.origRaf(f)
  })()`)
  await sleep(1500)
  const mid = await reader()
  console.log('back, nothing new yet', JSON.stringify(mid), 'lines sent', n)
  check(mid.newest === n, `back on the page the pane shows every line that came while away (${mid.newest} of ${n})`)
  await feed(40)
  await sleep(1500)
  const s2 = await reader()
  console.log('then 40 more', JSON.stringify(s2), 'lines sent', n)
  check(s2.newest === n, `new lines keep landing at the tail (${s2.newest} of ${n})`)
  check(s2.holes === 0, `the rows run on without a hole (${s2.holes} breaks)`)
  if (s2.reader) {
    check(s2.reader.older === 0 && s2.reader.asOf === null, 'no pin from the old scroll is left')
    check(s2.reader.paused === false, 'the list follows the tail again')
  }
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
