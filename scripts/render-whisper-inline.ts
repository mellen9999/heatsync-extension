/**
 * A whisper to you, in a real browser against the BUILT extension (twitch is never contacted: the WHISPER line
 * comes over a local wss mock): it is a cyan row in the chat on screen, with no popup anywhere.
 *
 *   bun run build.js chrome --minify && bun scripts/render-whisper-inline.ts
 *
 * SHOT=<file.png> keeps a picture of the chat.
 */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const html =
  '<!doctype html><html><head><title>fixture</title></head><body style="margin:0"><div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div></body></html>'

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
const prof = mkTmp('hs-ext-whisper-')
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
  // one global emote, so there is an emote list: a whisper has no room (dmBodyHtml passes none), and with no list
  // loaded processEmotes returns the text as it is, so no row linkifies
  await c.route('https://heatsync.org/api/emotes/twitch/global', (r: any) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ emotes: [{ id: '9001', name: 'WHISPERPROBE', url: 'https://static-cdn.jtvnw.net/emoticons/v2/9001/default/dark/1.0' }] }) }),
  )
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
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'load' })
  await p.waitForSelector('#hs-mc-messages', { timeout: 30_000 })
  await p.waitForTimeout(3000)

  // the server's whisper:new push, as the service worker relays it to the page (dm_new)
  await sw.evaluate(async () => {
    // @ts-ignore — extension service worker
    const tabs = await chrome.tabs.query({ url: 'https://www.twitch.tv/*' })
    for (const t of tabs)
      // @ts-ignore
      await chrome.tabs.sendMessage(t.id, {
        type: 'dm_new',
        data: { platform: 'twitch', id: 'w1', external_message_id: 'ext-w1', from_twitch_id: '777', from_twitch_login: 'chat_a', from_display_name: 'Chat_a', from_color: '#00FF00', content: 'psst are you there https://example.org/x', created_at: new Date().toISOString() },
      })
  })
  const seen = async () => (await p.evaluate(() => document.getElementById('hs-mc-messages')?.textContent || '')).includes('psst are you there')
  for (let w = 0; w < 20_000 && !(await seen()); w += 400) await p.waitForTimeout(400)
  await p.waitForTimeout(800)
  const r = await p.evaluate(() => {
    const row = [...document.querySelectorAll('#hs-mc-messages .hs-mc-dm-inline')].find((x) => (x.textContent || '').includes('psst are you there')) as HTMLElement | undefined
    if (!row) return null
    const cs = (sel: string) => {
      const el = row.querySelector(sel) as HTMLElement | null
      return el ? getComputedStyle(el).color : ''
    }
    const link = row.querySelector('.hs-whisper-text a') as HTMLElement | null
    return {
      text: (row.textContent || '').replace(/\s+/g, ' ').trim(),
      word: cs('.hs-whisper-word'),
      body: cs('.hs-whisper-text'),
      link: link ? getComputedStyle(link).color : '',
      linkLine: link ? getComputedStyle(link).textDecorationLine : '',
      fill: getComputedStyle(row).backgroundColor,
      bar: getComputedStyle(row).borderLeftWidth,
      who: row.getAttribute('data-hs-dm-who') || (row.querySelector('[data-hs-dm-who]') as HTMLElement | null)?.dataset.hsDmWho || '',
    }
  })
  check(!!r, `the whisper is a row in the chat on screen (got ${JSON.stringify(r)})`)
  check(!!r && /^.*Chat_a \u25BA you: psst are you there/i.test(r.text), `it reads "Chat_a ► you: …" (got ${r?.text})`)
  check(!!r && r.word === 'rgb(0, 255, 255)' && r.body === 'rgb(0, 255, 255)', `label and words are cyan (got ${r?.word} / ${r?.body})`)
  check(!!r && r.link === 'rgb(255, 255, 255)' && r.linkLine.includes('underline'), `the link is drawn, white and underlined (got ${r?.link} ${r?.linkLine})`)
  check(!!r && (r.fill === 'rgba(0, 0, 0, 0)' || r.fill === 'transparent'), `no fill (got ${r?.fill})`)
  check(!!r && r.bar === '0px', `no bar, border or outline (left border ${r?.bar})`)
  const popups = await p.evaluate(() => document.querySelectorAll('.hs-notif, .hs-toast, [class*="hs-notif-toast"], #hs-notifs > *').length)
  check(popups === 0, `no popup anywhere (found ${popups})`)
  if (process.env.SHOT) await p.locator('#hs-mc-messages').screenshot({ path: process.env.SHOT })
} finally {
  try {
    await Promise.race([c.close(), new Promise((r) => setTimeout(r, 8000))])
  } catch (_) {}
  irc.stop()
  rmSync(prof, { recursive: true, force: true })
}
if (failures.length) {
  console.error(`\n✗ ${failures.length} whisper row check(s) failed`)
  process.exit(1)
}
console.log('\n✓ whisper row checks passed')
process.exit(0)
