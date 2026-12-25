import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { mkTmp } from '../lib/tmp'
import { closeContext, fail, ok, until } from './lib'

const EN = JSON.parse(readFileSync(join(import.meta.dir, '..', '..', 'src', '_locales', 'en', 'messages.json'), 'utf8'))

/**
 * The chat in the browser's own side panel, opened the way a person opens it: the popup's button, pressed. The panel
 * page has no tab under it, so everything a tab gets from the worker it gets down its port instead: the room's rows
 * (from the mock irc), the twitch login for a send, and the cleanup when it closes. Playwright cannot see a side
 * panel, so the panel is driven over the browser's own debugging port. SIDE_PANEL_SHOT=<path.png> keeps a picture.
 */
export async function sidePanelCheck() {
  console.log('\n── heatsync chat in the browser side panel ──')
  const irc = startMockIrc()
  if (!irc) {
    console.log('  ! SKIPPED — openssl not available; the side panel is going UNVERIFIED in this run.')
    return
  }
  const prof = mkTmp('hs-ext-sidepanel-')
  const c = await launchWithExtension(prof, [
    '--window-size=1200,900',
    '--remote-debugging-port=0',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ])
  let ws: WebSocket | null = null
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route('https://api.frankerfacez.com/**', (r: any) => r.abort())
    await c.route('https://7tv.io/**', (r: any) => r.abort())
    await c.route('https://api.betterttv.net/**', (r: any) => r.abort())
    // the panel has no twitch page to read a cookie from: its send asks the worker, which reads this one
    await c.addCookies([
      { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'name', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
    ])
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the side panel check')

    // the popup closes itself after the press, so the waits below run on a page of their own
    const clock = await c.newPage()
    const pop = await c.newPage()
    await pop.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await pop.evaluate(async () => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        heatsync_multichat: { channels: [{ id: 'sbchan', twitch: 'sbchan', kick: '', youtube: '' }] },
        user_info: { username: 'probeuser' },
      })
    })
    const btn = pop.locator('#sidebar-btn')
    await until(pop, async () => await btn.isVisible())
    if (!(await btn.isVisible())) fail('the popup shows no side panel button in chrome')
    const label = (await btn.textContent())?.trim()
    if (label !== EN.popup_btn_sidebar.message) fail(`the side panel button reads "${label}"`)
    ok(`the popup shows "${label}"`)
    await btn.click()
    // the popup closes itself once the panel is open
    if (!(await until(clock, () => pop.isClosed(), 10_000))) fail('the popup stayed open after opening the side panel')

    // the browser's debugging port: the only handle on a side panel's page
    const portFile = join(prof, 'DevToolsActivePort')
    await until(clock, () => existsSync(portFile), 10_000)
    const port = readFileSync(portFile, 'utf8').split('\n')[0]
    let target: any = null
    await until(
      clock,
      async () => {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
        target = list.find((t: any) => t.url === `chrome-extension://${id}/sidepanel.html`)
        return !!target
      },
      10_000,
    )
    if (!target) fail('pressing the button opened no side panel')
    ok('pressing it opens the side panel')

    ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((r, j) => {
      ws!.onopen = r
      ws!.onerror = j
    })
    let n = 0
    const waiting = new Map<number, (v: any) => void>()
    ws.onmessage = (e: any) => {
      const m = JSON.parse(e.data)
      waiting.get(m.id)?.(m)
      waiting.delete(m.id)
    }
    const cdp = (method: string, params: Record<string, unknown> = {}) =>
      new Promise<any>((r) => {
        const i = ++n
        waiting.set(i, r)
        ws!.send(JSON.stringify({ id: i, method, params }))
      })
    const panel = async <T>(expr: string): Promise<T> =>
      (await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value
    const panelUntil = (expr: string, ms = 20_000) => until(clock, async () => !!(await panel(expr)), ms)

    if (!(await panelUntil(`!!document.getElementById('hs-mc-input')`)))
      fail('the side panel never drew the chat (no composer)')
    ok('the panel draws the chat, composer and all')
    if (!(await until(clock, () => irc.frames.includes('JOIN #sbchan'))))
      fail(`the panel's room was never joined (frames: ${JSON.stringify(irc.frames.slice(0, 6))})`)
    ok('its room is joined through the worker, with no tab open on twitch')

    irc.push(
      `@badge-info=;badges=;color=#FF4500;display-name=Alice;emotes=;id=sp1;mod=0;room-id=1;subscriber=0;tmi-sent-ts=${Date.now()};turbo=0;user-id=5;user-type= :alice!alice@alice.tmi.twitch.tv PRIVMSG #sbchan :hello from the side panel\r\n`,
    )
    if (!(await panelUntil(`(document.getElementById('hs-mc-messages')?.textContent || '').includes('hello from the side panel')`)))
      fail('a line said in the room never reached the panel')
    ok('a line said in the room reaches it')

    await panel(`[...document.querySelectorAll('button')].find((b) => /^skip/i.test(b.textContent.trim()))?.click()`)
    const shot = process.env.SIDE_PANEL_SHOT
    if (shot) await Bun.write(shot, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))

    // a youtube card pressed in the panel: the panel is an extension page, so youtube is framed through heatsync's own
    // https page (youtube answers an embed that names no referrer with Error 153, and the panel's own CSP once let no
    // frame but kick's through, which drew a black box). The page is a stand-in that answers youtube's handshake the way
    // the real one relays it (the real page: heatsync's server/lib/youtube-player-page.ts), so this proves the CSP lets
    // the frame load, the frame is the site's page and the chat's play/pause/volume handshake comes back through it
    // (a side panel is no playwright page, so the stand-in is served over the same debugging port)
    const stub = Buffer.from(
      `<!doctype html><script>addEventListener('message', (e) => { if (e.source === parent && String(e.data).includes('listening')) parent.postMessage(JSON.stringify({ event: 'onReady' }), '*') })</script>`,
    ).toString('base64')
    const prevMsg = ws!.onmessage as any
    ws!.onmessage = (e: any) => {
      prevMsg(e)
      const m = JSON.parse(e.data)
      if (m.method === 'Fetch.requestPaused')
        cdp('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/html' }], body: stub })
    }
    await cdp('Fetch.enable', { patterns: [{ urlPattern: 'https://heatsync.org/embed/youtube/*' }] })
    await panel(`window.__yt = []; window.addEventListener('message', (e) => window.__yt.push(e.origin + ' ' + String(e.data)))`)
    await panel(`window.__cspHits = []; document.addEventListener('securitypolicyviolation', (e) => window.__cspHits.push(e.violatedDirective + ' ' + e.blockedURI))`)
    irc.push(
      `@badge-info=;badges=;color=#FF4500;display-name=Alice;emotes=;id=sp2;mod=0;room-id=1;subscriber=0;tmi-sent-ts=${Date.now()};turbo=0;user-id=5;user-type= :alice!alice@alice.tmi.twitch.tv PRIVMSG #sbchan :watch https://youtu.be/dQw4w9WgXcQ\r\n`,
    )
    if (!(await panelUntil(`!!document.querySelector('#hs-mc-messages .hs-mc-playable')`))) fail('a youtube link in the panel drew no card to press')
    await panel(`document.querySelector('#hs-mc-messages .hs-mc-playable').click()`)
    const ytSrc = await panelUntil(`!!document.querySelector('#hs-mc-embed-player iframe')`)
    if (!ytSrc) fail('pressing the youtube card in the panel made no player frame')
    const frameSrc = await panel<string>(`document.querySelector('#hs-mc-embed-player iframe').src`)
    if (frameSrc !== 'https://heatsync.org/embed/youtube/dQw4w9WgXcQ?autoplay=1')
      fail(`the panel's youtube frame points at ${frameSrc}, not heatsync's page (youtube refuses an embed with no referrer)`)
    ok("the panel frames heatsync's youtube page, not youtube itself")
    if (!(await panelUntil(`window.__yt.includes('https://heatsync.org {"event":"onReady"}')`)))
      fail(`the youtube frame never answered the chat's handshake (csp: ${JSON.stringify(await panel(`window.__cspHits`))})`)
    const hits = await panel<string[]>(`window.__cspHits`)
    if (hits.length) fail(`the panel's own policy blocked ${hits.join(', ')}`)
    ok('the frame loads under the panel policy and answers the chat's handshake through the page')
    await panel(`document.getElementById('hs-mc-embed-player')?.remove()`)

    // a send: the panel has no twitch cookie of its own, so its first send asks the worker for the login (handed to
    // twitch, kick and youtube tabs and this page, nothing else) and opens the logged-in socket with it
    await panel(`document.getElementById('hs-mc-input').focus()`)
    await cdp('Input.insertText', { text: 'hi from the panel' })
    for (const type of ['keyDown', 'keyUp'])
      await cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined })
    if (!(await until(clock, () => irc.frames.includes('PRIVMSG #sbchan :hi from the panel'))))
      fail(`Enter in the panel put nothing on the irc wire (frames: ${JSON.stringify(irc.frames.filter((f) => f.startsWith('PRIVMSG')))})`)
    ok('Enter in the panel sends the line, logged in through the worker')

    // closing it runs every per-tab cleanup for it: the worker holds no room for a panel that is gone
    await panel('window.close()').catch(() => {})
    const gone = await until(clock, () =>
      sw.evaluate(
        // @ts-ignore — the worker's own globals
        () => panelPorts.size === 0 && ![...BG_IRC.channelTabs.values()].some((s: Set<number>) => s.has(PANEL_TAB_ID)),
      ),
    )
    if (!gone) fail('the panel closed but the worker still holds its room')
    ok('closing the panel lets go of its room')
  } finally {
    try {
      ws?.close()
    } catch {}
    irc.stop()
    await closeContext(c, 'side panel', prof)
  }
}
