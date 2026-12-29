/**
 * A name typed in a line is drawn bold in that person's colour once they have spoken in the chat, on every line
 * (your own too), however it is cased, and whether they spoke live or only in the backlog the room opens with
 * (a tab opened after they spoke: "ennortix test" showed plain). Real chromium, the built extension, the mock
 * twitch IRC and a stubbed recent-messages answer.
 */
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
const prof = mkTmp('hs-ext-barenames-')
const c = await launchWithExtension(prof, [
  '--window-size=1500,900',
  `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
  '--ignore-certificate-errors',
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
])
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let n = 0
const T0 = Date.now() - 60_000
const say = (user: string, color: string, text: string) => {
  n++
  irc.push(`@display-name=${user};color=${color};user-id=${200 + n};id=m${n};tmi-sent-ts=${T0 + n * 1000} :${user.toLowerCase()}!c@c.tmi.twitch.tv PRIVMSG #probechan :${text}\r\n`)
}
try {
  for (const h of ['https://heatsync.org/**', 'https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**', 'https://cdn.7tv.app/**'])
    await c.route(h, (r: any) => r.abort())
  // histo spoke before this tab opened: his line reaches the page only as the room's recent-messages backlog
  await c.route('https://heatsync.org/api/recent-messages/**', (r: any) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        messages: [
          `@display-name=Histo;color=#FF69B4;user-id=777;id=h1;tmi-sent-ts=${Date.now() - 300_000} :histo!c@c.tmi.twitch.tv PRIVMSG #probechan :a foe doxxing you?`,
        ],
      }),
    }),
  )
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
  await sleep(3000)

  say('Ennortix', '#1E90FF', 'hello chat')
  await sleep(700)
  say('zed', '#00FF00', 'hi EnnorTix, and ennortix.')
  await sleep(900)
  // the viewer types it in the real composer and sends it (the mock echoes it back as twitch does)
  await p.click('#hs-mc-input')
  await p.keyboard.type('ennortix test histo', { delay: 30 })
  await p.keyboard.press('Enter')
  await sleep(2500)
  // a name alone in the line, sent twice in a row (the second carries twitch's repeat-bypass mark), then at the edges of a line
  say('Wollip', '', 'hello') // no colour set: twitch sends an empty tag, the name wears the palette colour
  await sleep(700)
  for (const t of ['wollip', 'wollip', 'wollip!', 'hey wollip', '(wollip) hi']) {
    await p.click('#hs-mc-input')
    await p.keyboard.type(t, { delay: 30 })
    await p.keyboard.press('Enter')
    await sleep(1800)
  }
  const rows: { text: string; names: string[]; color: string; weight: string }[] = await p.evaluate(() =>
    [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')].map((row) => {
      const a = [...row.querySelectorAll('.hs-mc-text a.hs-mc-mention')] as HTMLElement[]
      return {
        text: row.querySelector('.hs-mc-text')?.textContent || '',
        names: a.map((x) => x.textContent || ''),
        color: a[0] ? getComputedStyle(a[0]).color : '',
        weight: a[0] ? getComputedStyle(a[0]).fontWeight : '',
      }
    }),
  )
  console.log(JSON.stringify(rows))
  for (const t of ['wollip', 'wollip', 'wollip!', 'hey wollip', '(wollip) hi']) {
    const rs = rows.filter((r) => r.text.replace(/[\u{E0000}\s]+$/u, '') === t)
    check(rs.length >= 1, `"${t}" is on screen`)
    for (const r of rs) check(r.names.includes('wollip') && !!r.color && r.color !== 'rgb(255, 255, 255)' && Number(r.weight) >= 600, `"${t}": wollip in a palette colour (never white), bold (${JSON.stringify(r)})`)
  }
  check(rows.some((r) => r.text.startsWith('a foe doxxing')), 'the backlog line is on screen')
  const own = rows.find((r) => r.text === 'ennortix test histo')
  check(!!own, 'the viewer line is on screen')
  check(own?.names.includes('ennortix') === true, `the viewer's own line names ennortix, who spoke live (${own?.names})`)
  check(own?.color === 'rgb(30, 144, 255)', `in his colour (${own?.color})`)
  check(Number(own?.weight) >= 600, `bold (${own?.weight})`)
  check(own?.names.includes('histo') === true, `and histo, who only spoke in the backlog (${own?.names})`)
  const zed = rows.find((r) => r.text.startsWith('hi EnnorTix'))
  check(zed?.names[0] === 'EnnorTix', `a stranger's line names him too, any case (${zed?.names})`)
} finally {
  await c.close().catch(() => {})
  irc.stop()
}
if (failures.length) {
  console.log(`\n${failures.length} failed`)
  process.exit(1)
}
console.log('\nall passed')
