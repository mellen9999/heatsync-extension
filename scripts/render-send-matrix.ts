/**
 * The send matrix on twitch, in a real browser, against a local fake twitch chat. Nothing leaves the machine
 * (irc-ws.chat.twitch.tv is mapped to a local wss server, heatsync.org is aborted), and nothing is ever
 * sent anywhere real.
 *
 *   bun run build.js chrome --minify && CHROMIUM_BIN=/usr/bin/chromium bun scripts/render-send-matrix.ts
 *
 * Two states, each in its own throwaway profile:
 *   twitch login in this browser (the auth-token cookie), no heatsync account:
 *     - a plain line leaves once and your own row shows once
 *     - Enter twice on one submit is still one line on the wire
 *     - /me leaves as twitch's own action form, and the row shows the bare words, once
 *     - a line that names you, with an @ or by the bare name, is a red row and lands in the mentions
 *       tab; a line that does not is neither
 *   no login at all:
 *     - nothing leaves, no row pretends it did, the words stay in the box and the page says why
 *
 * Reply, whisper and the heatsync-account cells have no twitch socket to prove them on: they are the
 * unit tests (send-once-per-submit, folded-reply-keeps-its-context, whispers).
 */
import { rmSync } from 'node:fs'
import { assertBuilt, launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

assertBuilt()
const CHAN = 'probechan'
const ME = 'probeuser'

let failed = 0
const check = (ok: boolean, what: string, got?: unknown) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok || got === undefined ? '' : ` — got ${JSON.stringify(got)}`}`)
  if (!ok) failed++
}

const irc = startMockIrc()
if (!irc) {
  console.log('SKIP the send matrix: openssl is missing, so the fake chat has no certificate')
  process.exit(0)
}
const privmsgs = () => irc.frames.filter((f) => /^(?:@\S+ )?PRIVMSG #probechan :/.test(f)).map((f) => f.replace(/^(?:@\S+ )?PRIVMSG #\S+ :/, ''))
const chatFrom = (user: string, id: string, text: string) =>
  `@display-name=${user};color=#1E90FF;user-id=${user.length * 111};id=${id};tmi-sent-ts=${Date.now()} :${user}!${user}@${user}.tmi.twitch.tv PRIVMSG #${CHAN} :${text}\r\n`

async function session(signedIn: boolean, body: (p: any, ctx: any) => Promise<void>) {
  const prof = mkTmp('hs-ext-send-matrix-')
  const ctx = await launchWithExtension(prof, [
    '--window-size=1500,900',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc!.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ])
  try {
    await ctx.route('https://heatsync.org/**', (r: any) => r.abort())
    await ctx.route('https://www.twitch.tv/**', (r: any) =>
      r.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><head><title>fixture</title></head><body style="margin:0"><div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div></body></html>',
      }),
    )
    if (signedIn) {
      await ctx.addCookies([
        { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
        { name: 'login', value: ME, domain: '.twitch.tv', path: '/', secure: true },
      ])
    }
    let sw = ctx.serviceWorkers()[0]
    if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) throw new Error('no extension id')
    const seed = await ctx.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(
      async (c: { chan: string; me: string; signedIn: boolean }) => {
        // @ts-ignore — extension page
        await chrome.storage.local.set({
          heatsync_multichat: { channels: [{ id: c.chan, twitch: c.chan, kick: '', youtube: '' }] },
          ...(c.signedIn ? { user_info: { username: c.me } } : {}),
        })
      },
      { chan: CHAN, me: ME, signedIn },
    )
    await seed.close()
    const p = await ctx.newPage()
    await p.goto(`https://www.twitch.tv/${CHAN}`, { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
    await p.waitForTimeout(2500)
    await body(p, ctx)
  } finally {
    await ctx.close().catch(() => {})
    rmSync(prof, { recursive: true, force: true })
  }
}

const rowsWith = (p: any, text: string) =>
  p.evaluate((t: string) => [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')].filter((r) => (r.textContent || '').includes(t)).length, text)
const boxText = (p: any) => p.evaluate(() => (document.getElementById('hs-mc-input') as HTMLElement)?.innerText?.trim() || '')

async function type(p: any, text: string) {
  await p.focus('#hs-mc-input')
  await p.keyboard.type(text)
}

try {
  // twitch login on this device, no heatsync account
  await session(true, async (p) => {
    const before = privmsgs().length
    await type(p, 'sendmatrix plain one')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(1800)
    check(privmsgs().slice(before).filter((t) => t === 'sendmatrix plain one').length === 1, 'signed in: a plain line leaves once', privmsgs().slice(before))
    check((await rowsWith(p, 'sendmatrix plain one')) === 1, 'signed in: your own row shows once', await rowsWith(p, 'sendmatrix plain one'))
    check((await boxText(p)) === '', 'signed in: the box clears')

    // the second Enter of one submit is no second line
    await type(p, 'sendmatrix double')
    await p.keyboard.press('Enter')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(1800)
    check(privmsgs().filter((t) => t === 'sendmatrix double').length === 1, 'signed in: Enter twice is one line on the wire', privmsgs().filter((t) => t.includes('double')))
    check((await rowsWith(p, 'sendmatrix double')) === 1, 'signed in: and one row')

    // /me: twitch's own action form leaves, the row says the bare words
    await type(p, '/me sendmatrix waves')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(1800)
    check(privmsgs().filter((t) => t === '\x01ACTION sendmatrix waves\x01').length === 1, '/me leaves as one twitch action', privmsgs().filter((t) => t.includes('waves')))
    check(!privmsgs().some((t) => t.startsWith('/me')), 'no literal /me ever reaches the room')
    check((await rowsWith(p, 'sendmatrix waves')) === 1, '/me: one row, bare words', await rowsWith(p, 'sendmatrix waves'))

    // mentions: two people are heard, then a line names you with an @ and one with the bare name
    irc.push(chatFrom('viewerone', 'm-1', 'hello everyone'))
    irc.push(chatFrom('viewertwo', 'm-2', `@${ME} are you there`))
    irc.push(chatFrom('viewerone', 'm-3', 'nobody is named in this one'))
    irc.push(chatFrom('viewerone', 'm-4', `hey ${ME} look at this`))
    await p.waitForTimeout(1500)
    const red = await p.evaluate(() => [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg.hs-row-mention')].map((r) => (r.textContent || '').trim()))
    check(red.length === 2 && red.some((t) => t.includes('are you there')) && red.some((t) => t.includes('look at this')), 'the @name line and the bare-name line are the red rows, and only they', red)
    await p.click('#hs-mc-tabbar .hs-mc-tab[data-tab="mentions"]')
    await p.waitForTimeout(800)
    const inTab = await p.evaluate(() => [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')].map((r) => (r.textContent || '').trim()))
    check(inTab.some((t) => t.includes('are you there')) && inTab.some((t) => t.includes('look at this')) && !inTab.some((t) => t.includes('nobody is named') || t.includes('hello everyone')), 'the mentions tab holds the pings and only the pings', inTab)
  })

  // nothing in hand
  await session(false, async (p) => {
    const before = privmsgs().length
    await type(p, 'sendmatrix signed out')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(1800)
    check(privmsgs().length === before, 'signed out: nothing leaves', privmsgs().slice(before))
    // a row that keeps the words may only be the refusal (a cross and the reason), never a line sent as you
    const kept = await p.evaluate(() => [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')].map((r) => (r.textContent || '').trim()).filter((t) => t.includes('sendmatrix signed out')))
    check(kept.every((t) => t.startsWith('\u2717')), 'signed out: no row pretends it went (only a refusal keeps the words)', kept)
    const said = await p.evaluate(() => document.body.innerText.toLowerCase())
    check(/log in|sign in|log into/.test(said) && said.includes('twitch'), 'signed out: the page says how to log in')
  })
} finally {
  irc.stop()
}

if (failed) {
  console.log(`\n${failed} check(s) failed`)
  process.exit(1)
}
console.log('\nthe send matrix held')
