/**
 * Opening a tab shows its final rows on the first frame, asserted in a real browser.
 *
 *   bun run test:tabflash
 *
 * Fills the mentions tab with lines that @ the user, goes to another tab and back
 * (the cache restore) and also clicks it cold, and on every click records, frame by
 * frame, how many rows #hs-mc-messages holds, its scrollTop and which rows are in it,
 * plus every row the pane removes or adds after the click. The first frame after the
 * click must already hold the settled rows at the settled scroll, and nothing the
 * pane held may be torn out and put back (12-28: "when i click mentions the messages
 * flash for 1ms"). Frames are read after each frame's rAF callbacks (the extension's own
 * scroll pin runs in one), because a read inside the rAF phase sees the pane before that pin and
 * calls a good frame torn. Run in a fixture with no pictures: a flash that needs an emote or
 * badge to decode is not covered here.
 */
import { rmSync } from 'node:fs'
import { assertBuilt, launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const BODY =
  '<div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div>'

let failed = 0
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`)
}

const irc = startMockIrc()
if (!irc) throw new Error('no openssl, no mock irc')
const prof = mkTmp('hs-tabflash-')
assertBuilt()
const c = await launchWithExtension(prof, [
  '--window-size=1500,900',
  `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
  '--ignore-certificate-errors',
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
])
try {
  await c.route('**/*', (r: any) => (r.request().url().startsWith('chrome-extension:') ? r.continue() : r.abort()))
  await c.route('https://www.twitch.tv/**', (r: any) =>
    r.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><html><head><title>fixture</title></head><body style="margin:0">${BODY}</body></html>`,
    }),
  )
  await c.addCookies([
    { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
    { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
  ])
  let sw = c.serviceWorkers()[0]
  if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 30_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  if (!id) throw new Error('no extension id')
  const seed = await c.newPage()
  await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
  await seed.evaluate(async () => {
    // @ts-ignore
    await chrome.storage.local.set({
      heatsync_multichat: {
        channels: [
          { id: 'probechan', twitch: 'probechan', kick: '', youtube: '' },
          { id: 'otherchan', twitch: 'otherchan', kick: '', youtube: '' },
        ],
      },
      user_info: { username: 'probeuser' },
    })
  })
  await seed.close()

  const p = await c.newPage()
  await p.setViewportSize({ width: 1500, height: 900 })
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('#hs-mc-input', { timeout: 40_000 })
  await p.waitForTimeout(2500)
  const T = 1762600000000
  for (let i = 0; i < 60; i++) {
    irc.push(
      `@display-name=Alice;color=#FF0000;user-id=11;id=mf-${i};tmi-sent-ts=${T + i * 1000};room-id=9999 :alice!alice@alice.tmi.twitch.tv PRIVMSG #probechan :hey @probeuser number ${i} look at this\r\n`,
    )
  }
  await p.waitForFunction(() => document.querySelectorAll('#hs-mc-messages .hs-mc-msg').length >= 40, null, { timeout: 15_000 })

  // what the pane holds, frame by frame, from just before the click
  await p.evaluate(() => {
    const w = window as any
    w.__flash = { frames: [], muts: [], on: false }
    const el = document.getElementById('hs-mc-messages')!
    new MutationObserver((ms) => {
      if (!w.__flash.on) return
      for (const m of ms) w.__flash.muts.push({ t: Math.round(performance.now() - w.__flash.t0), rm: m.removedNodes.length, add: m.addedNodes.length })
    }).observe(el, { childList: true })
    // The state the eye gets: read after the frame's rAF callbacks (the extension's own pin among
    // them) and its paint, in a task posted from the frame, never inside the rAF phase
    const ch = new MessageChannel()
    const read = (t: number) => {
      const rows = [...el.querySelectorAll('.hs-mc-msg')]
      w.__flash.frames.push({
        t,
        rows: rows.length,
        first: rows[0]?.getAttribute('data-msg-key') || '',
        last: rows[rows.length - 1]?.getAttribute('data-msg-key') || '',
        top: Math.round(el.scrollTop),
        h: el.scrollHeight,
        ch: el.clientHeight,
        empty: !!el.querySelector('.hs-mc-empty'),
      })
    }
    ch.port1.onmessage = (e) => w.__flash.on && read(e.data)
    const tick = () => {
      if (w.__flash.on) ch.port2.postMessage(Math.round(performance.now() - w.__flash.t0))
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })

  const openTab = async (tab: string) => {
    // recording starts and the click lands in one script run, so no sample can come from before the click
    await p.evaluate((t: string) => {
      const f = (window as any).__flash
      f.frames = []
      f.muts = []
      f.t0 = performance.now()
      f.on = true
      ;(document.querySelector(`#hs-mc-tabbar .hs-mc-tab[data-tab="${t}"]`) as HTMLElement).click()
    }, tab)
    await p.waitForTimeout(700)
    const page = await p.evaluate(() => {
      const f = (window as any).__flash
      f.on = false
      return { frames: f.frames as any[], muts: f.muts as any[] }
    })
    return page
  }

  const judge = (name: string, r: { frames: any[]; muts: any[]; }) => {
    const fr = r.frames
    const final = fr[fr.length - 1]
    const first = fr[0]
    console.log(`  ${name} frames: ${JSON.stringify(fr.slice(0, 3).map((f: any) => ({ t: f.t, top: f.top, h: f.h, ch: f.ch })))}`)
    console.log(`  ${name}: ${fr.length} frames, final rows ${final?.rows} scrollTop ${final?.top}/${final?.h}, first frame rows ${first?.rows} scrollTop ${first?.top}/${first?.h}, mutations ${JSON.stringify(r.muts.slice(0, 6))}`)
    check(`${name}: the first frame holds the settled rows`, !!first && !!final && first.rows === final.rows && first.first === final.first && first.last === final.last && !first.empty, `first ${JSON.stringify(first)} final ${JSON.stringify(final)}`)
    check(`${name}: the first frame is at the settled scroll`, !!first && !!final && Math.abs(first.top - final.top) <= 1, `first ${first?.top} final ${final?.top}`)
    const tears = fr.filter((f) => f.rows !== final.rows || f.empty || Math.abs(f.top - final.top) > 1)
    check(`${name}: no frame shows fewer rows, an empty pane or another scroll`, tears.length === 0, `${tears.length} frames, e.g. ${JSON.stringify(tears[0])}`)
    const rewrites = r.muts.filter((m) => m.rm > 0 && m.add > 0).length
    check(`${name}: the pane is not emptied and refilled`, rewrites === 0, `${JSON.stringify(r.muts.slice(0, 6))}`)
  }

  // cold: the first time the tab opens, then there and back (the cached rows), from each channel
  judge('mentions, first open', await openTab('mentions'))
  for (let i = 0; i < 4; i++) {
    await openTab('probechan')
    judge(`mentions, back from a channel (${i + 1})`, await openTab('mentions'))
    // two more lines @ the user land while another tab is open: the mentions tab goes red, then it is opened
    await openTab('probechan')
    for (let k = 0; k < 2; k++) {
      irc.push(
        `@display-name=Bob;color=#00FF00;user-id=12;id=mn-${i}-${k};tmi-sent-ts=${T + 100_000 + i * 10 + k};room-id=9999 :bob!bob@bob.tmi.twitch.tv PRIVMSG #probechan :ping @probeuser again ${i} ${k}\r\n`,
      )
    }
    await p.waitForTimeout(700)
    judge(`mentions, opened red with new lines (${i + 1})`, await openTab('mentions'))
    await openTab('otherchan')
    judge(`mentions, back from another channel (${i + 1})`, await openTab('mentions'))
  }
} finally {
  irc.stop()
  await Promise.race([c.close(), new Promise((r) => setTimeout(r, 15_000))]).catch(() => {})
  rmSync(prof, { recursive: true, force: true })
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall tab flash checks passed')
process.exit(failed ? 1 : 0)
