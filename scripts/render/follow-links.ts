import { rmSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, closeContext, errors, fail, fixtureHtml, ok, until } from './lib'

/**
 * "follow on twitch" / "follow on kick" / "subscribe on youtube", in the real extension against a fake heatsync.org
 * and a local twitch chat socket.
 *   - a card for a streamer who has all three shows all three, each a plain link to that streamer's own page
 *     (a new tab, rel noopener) and nothing else; a card for one who has only kick shows only kick's
 *   - a line twitch refuses for followers-only mode puts the same link in the refusal
 * Nothing is sent to heatsync or to the platforms: the links are only ever clicked by a person.
 */
const YT = `UC${'a'.repeat(22)}`
const PROFILES: Record<string, any> = {
  streamer: { id: 11, username: 'streamer', twitch_username: 'streamer', kick_username: 'streamer_k', youtube_channel_id: YT, display_name: 'streamer' },
  kickonly: { id: 12, username: 'kickonly', kick_username: 'kick-only', display_name: 'kickonly' },
}

export async function followLinksCheck() {
  console.log('\n── follow on twitch / kick, subscribe on youtube ──')
  const irc = startMockIrc()
  if (!irc) {
    console.log('  ! SKIPPED — openssl not available, so the mock irc server has no cert.')
    return
  }
  const { frames, push } = irc
  const prof = mkTmp('hs-ext-follow-')
  const c = await launchWithExtension(prof, [
    '--window-size=1500,900',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ])
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS' }
  const asked: string[] = []
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route('https://heatsync.org/api/card', (r: any) => {
      const req = r.request()
      if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors })
      const login = String(req.postDataJSON()?.login || '')
      const profile = PROFILES[login] || null
      asked.push(login)
      return r.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: cors,
        body: JSON.stringify({ profile, followage: null, corpus: null, note: null, recent: null }),
      })
    })
    await c.route(PLATFORMS[0].glob, (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }))
    await c.addCookies([
      { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
    ])
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('follow links: could not resolve the extension id')
    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(async () => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
        user_info: { username: 'probeuser' },
        hs_tour_seen: true,
      })
    })
    await seed.close()

    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`follow links: ${String(e).slice(0, 300)}`))
    await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
    if (!(await until(p, () => frames.some((f) => f.startsWith('PASS oauth:'))))) fail('follow links: the authenticated irc connection never handshook')

    const say = (user: string, uid: number, mid: string) =>
      push(`@display-name=${user};color=#FFFF00;user-id=${uid};id=${mid} :${user}!x@x.tmi.twitch.tv PRIVMSG #probechan :hi from ${user}\r\n`)
    const linksOf = () =>
      p.evaluate(() =>
        [...document.querySelectorAll('#hs-mc-messages .hs-card .hs-card-actions a[data-hs-follow-link]')].map((a: any) => ({
          platform: a.dataset.hsFollowLink,
          href: a.getAttribute('href'),
          target: a.getAttribute('target'),
          rel: a.getAttribute('rel'),
          text: (a.textContent || '').trim(),
          action: a.dataset.hsCardAction || '',
        })),
      )
    const openCard = async (user: string, uid: number, mid: string) => {
      say(user, uid, mid)
      await p.waitForSelector(`#hs-mc-messages .hs-mc-user[data-username="${user}"]`, { timeout: 15_000 })
      // the pointer still rests on the last name clicked, so its hover card opens and can sit over the new line;
      // a click never moves the pointer off an intercepted target, so it waited out 30s (nightly 53173133190)
      await p.mouse.move(5, 5)
      await p.waitForFunction(() => !document.querySelector('#hs-user-tooltip.visible'), null, { timeout: 5_000 })
      await p.click(`#hs-mc-messages .hs-mc-user[data-username="${user}"]`)
      await p.waitForSelector('#hs-mc-messages .hs-card', { timeout: 15_000 })
    }

    await openCard('streamer', 11, 'f1')
    await until(p, async () => (await linksOf()).length > 0)
    const all = await linksOf()
    const want = [
      { platform: 'twitch', href: 'https://www.twitch.tv/streamer', text: 'follow on twitch' },
      { platform: 'kick', href: 'https://kick.com/streamer_k', text: 'follow on kick' },
      { platform: 'youtube', href: `https://www.youtube.com/channel/${YT}?sub_confirmation=1`, text: 'subscribe on youtube' },
    ]
    if (JSON.stringify(all.map((l: any) => ({ platform: l.platform, href: l.href, text: l.text }))) !== JSON.stringify(want))
      fail(`follow links: a streamer with all three should show exactly these, got ${JSON.stringify(all)}`)
    if (all.some((l: any) => l.target !== '_blank' || !/noopener/.test(l.rel || '') || l.action))
      fail(`follow links: each must be a plain link to a new tab with rel noopener, and no card action: ${JSON.stringify(all)}`)
    ok('a streamer with a twitch channel, a kick channel and a youtube channel shows all three links, each to their own page')
    await p.keyboard.press('Escape')
    await p.waitForSelector('#hs-mc-messages .hs-card', { state: 'detached', timeout: 10_000 })

    await openCard('kickonly', 12, 'f2')
    await until(p, async () => (await linksOf()).length > 0)
    const one = await linksOf()
    // the profile lists a kick channel only, but the card was opened on a twitch line: a person chatting on twitch has
    // a twitch channel under that name (follow-links.js followLinksOf), so twitch is there too and youtube is not
    if (JSON.stringify(one.map((l: any) => [l.platform, l.href])) !== JSON.stringify([['twitch', 'https://www.twitch.tv/kickonly'], ['kick', 'https://kick.com/kick-only']]))
      fail(`follow links: a kick-only profile opened from a twitch line should show twitch (the name it was opened on) and kick, no youtube, got ${JSON.stringify(one)}`)
    ok('a kick-only profile opened from a twitch line shows the twitch name it was opened on and its kick channel, and no youtube')
    await p.keyboard.press('Escape')
    await p.waitForSelector('#hs-mc-messages .hs-card', { state: 'detached', timeout: 10_000 })

    // a line twitch refuses for followers-only mode: the refusal carries the link to follow
    push('@msg-id=msg_followersonly :tmi.twitch.tv NOTICE #probechan :This room is in 10 minutes followers-only mode.\r\n')
    const readSeen = () =>
      p.evaluate(() => {
        const a: any = document.querySelector('.hs-notif-follow-needed a[data-hs-follow-link]')
        return a ? { href: a.getAttribute('href'), rel: a.getAttribute('rel'), target: a.getAttribute('target'), text: a.textContent, notif: (a.closest('.hs-notif')?.textContent || '').trim() } : null
      })
    await until(p, async () => !!(await readSeen()))
    const seen = await readSeen()
    if (!seen || seen.href !== 'https://www.twitch.tv/probechan' || seen.target !== '_blank' || !/noopener/.test(seen.rel || ''))
      fail(`follow links: a followers-only refusal should carry the link to the channel's twitch page, got ${JSON.stringify(seen)}`)
    ok(`a followers-only refusal carries "${seen.text}" to the channel's own page`)

    // other refusals do not
    push('@msg-id=msg_slowmode :tmi.twitch.tv NOTICE #probechan :slow mode.\r\n')
    await new Promise((r) => setTimeout(r, 800))
    const extra = await p.evaluate(() => document.querySelectorAll('.hs-notif-follow-needed a[data-hs-follow-link]').length)
    if (extra !== 1) fail(`follow links: only a followers-only refusal carries the link, found ${extra}`)
    ok('no other refusal carries it')
  } finally {
    irc.stop()
    await closeContext(c, 'follow links', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}
