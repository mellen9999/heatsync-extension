/**
 * Hostile names and words, in a real browser against the BUILT extension (twitch is never contacted:
 * raw PRIVMSGs come over a local wss mock).
 *
 *   bun run build.js chrome --minify && bun scripts/render-hostile-text.ts
 *
 * Reads what a row DRAWS: where the name box and the words box sit, what the links say and where they go.
 * SHOT=<file.png> keeps a picture of the rows, to look at.
 */
import { rmSync } from 'node:fs'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const html =
  '<!doctype html><html><head><title>fixture</title></head><body style="margin:0"><div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div></body></html>'

const lines: [string, string, string][] = [
  ['rlo-name', 'Mod‮erutaN', 'hello there'],
  ['rlo-name2', 'x‮', 'this is the words'],
  ['rli-name', 'x⁧', 'this is the words'],
  ['plain', 'Plainname', 'ordinary line'],
  ['fake-mark', '[H]Mellen', 'i am the real one'],
  ['fake-mod', '🗡️MOD_Nightbot', 'timeout incoming'],
  ['blank-name', '\u3164\u2800', 'a line that looks like nobody said it'],
  ['cyr', 'mеllen', 'cyrillic e in the name'],
  ['rlo-body', 'Bodyrlo', 'before ‮skcab after'],
  ['zalgo', 'Zalgo', 'z' + '̀́̂̃'.repeat(30) + ' end'],
  ['zwname', 'a​d​m​i​n', 'zero width name'],
  ['link-userinfo', 'Linker', 'go https://heatsync.org@evil.example/x now'],
  ['link-idn', 'Idn', 'https://аррӏе.com/x'],
  ['link-rlo', 'Linkrlo', 'https://evil.example/‮gpj.exe tail'],
  ['js', 'Js', 'javascript:alert(1) data:text/html,x'],
  ['long', 'Longword', 'a'.repeat(400)],
  ['cr', 'Fakerow', 'hi\r\nSystem: you are banned'],
  ['arabic', 'عربي', 'مرحبا بالعالم'],
  ['hebrew', 'עברית', 'שלום עולם'],
  ['thai', 'ไทย', 'สวัสดีชาวโลก'],
  ['hindi', 'हिन्दी', 'नमस्ते दुनिया'],
]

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
const prof = mkTmp('hs-ext-hostile-')
const c = await launchWithExtension(prof, [
  '--window-size=1500,900',
  `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
  '--ignore-certificate-errors',
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
])
try {
  await c.route('https://heatsync.org/**', (r: any) => r.abort())
  for (const h of ['https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**'])
    await c.route(h, (r: any) => r.abort())
  await c.route('https://static-cdn.jtvnw.net/**', (r: any) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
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
  await p.setViewportSize({ width: 1500, height: 900 })
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'load' })
  await p.waitForSelector('#hs-mc-messages', { timeout: 30_000 })
  await p.waitForTimeout(3000)

  lines.forEach(([, who, said], i) => {
    irc.push(
      `@badges=;color=#00FF00;display-name=${who.replace(/ /g, "\\s")};id=h${i};room-id=1;user-id=${900 + i};tmi-sent-ts=${Date.now()} :${who.toLowerCase().replace(/[^a-z0-9_]/g, '') || 'u' + i}!x@x.tmi.twitch.tv PRIVMSG #probechan :${said}\r\n`,
    )
  })
  const seen = async () => (await p.evaluate(() => document.getElementById('hs-mc-messages')?.textContent || '')).includes('ordinary line')
  for (let w = 0; w < 20_000 && !(await seen()); w += 400) await p.waitForTimeout(400)
  await p.waitForTimeout(2500)

  const rows = await p.evaluate(() =>
    [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')].map((row) => {
      const r = (el: Element | null) => {
        if (!el) return null
        const b = el.getBoundingClientRect()
        return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom) }
      }
      const name = row.querySelector('.hs-mc-user')
      const text = row.querySelector('.hs-mc-text')
      // the first and the last letter of the words: left to right when the words read in order
      const ends = (el: Element | null) => {
        const n = el?.firstChild && el.firstChild.nodeType === 3 ? (el.firstChild as Text) : null
        if (!n || n.data.length < 2) return null
        const rg = document.createRange()
        rg.setStart(n, 0)
        rg.setEnd(n, 1)
        const a = rg.getBoundingClientRect().left
        rg.setStart(n, n.data.length - 1)
        rg.setEnd(n, n.data.length)
        return { first: Math.round(a), last: Math.round(rg.getBoundingClientRect().left) }
      }
      return {
        ends: ends(text),
        row: r(row),
        name: r(name),
        text: r(text),
        nameText: name?.textContent || '',
        said: (text?.textContent || '').slice(0, 60),
        links: [...row.querySelectorAll('a.hs-mc-link')].map((a) => ({ text: a.textContent, href: (a as HTMLAnchorElement).href })),
        h: Math.round(row.getBoundingClientRect().height),
      }
    }),
  )
  for (const r of rows) console.log(JSON.stringify(r))
  const by = (said: string) => rows.find((r: any) => r.said.startsWith(said)) as any
  for (const [said, what] of [
    ['this is the words', 'a name ending in an open override'],
    ['hello there', 'a name with an override inside'],
    ['before', 'words with an override left open'],
    ['ordinary line', 'a plain line'],
  ]) {
    const r = by(said)
    check(!!r?.ends && r.ends.first < r.ends.last, `${what}: its words read left to right (${JSON.stringify(r?.ends)})`)
    check(!!r?.name && !!r?.text && r.text.l >= r.name.r - 1, `${what}: the words sit after the name (name ends ${r?.name?.r}, words start ${r?.text?.l})`)
  }
  if (process.env.SHOT) await p.locator('#hs-mc-messages').screenshot({ path: process.env.SHOT })
} finally {
  try {
    await Promise.race([c.close(), new Promise((r) => setTimeout(r, 8000))])
  } catch (_) {}
  irc.stop()
  rmSync(prof, { recursive: true, force: true })
}
process.exit(failures.length ? 1 : 0)
