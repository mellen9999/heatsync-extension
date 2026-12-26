import { rmSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { ONE_PX_PNG, PLATFORMS, closeContext, errors, fail, fixtureHtml, ok, until } from './lib'
import { mkTmp } from '../lib/tmp'

/**
 * A twitch whisper carries text only, so its words draw as the emotes of whoever wrote it: an incoming row
 * reads the sender's own heatsync set (fetched by their twitch id), your own row reads yours, a sender
 * whose set holds nothing draws text, and a row saved before ids were kept finds its sender by thread.
 * Real rows in the real whispers tab; the batch the sender sets come from is answered locally.
 */
export async function whisperEmotesCheck() {
  console.log('\n── a twitch whisper draws its sender\'s emotes ──')
  const irc = startMockIrc()
  if (!irc) {
    console.log('  ! SKIPPED — openssl not available; whisper emotes are going UNVERIFIED in this run.')
    return
  }
  const prof = mkTmp('hs-ext-whemote-')
  const c = await launchWithExtension(prof, [
    '--window-size=1500,900',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ])
  try {
    const asked: string[] = []
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route('https://api.frankerfacez.com/**', (r: any) => r.abort())
    await c.route('https://7tv.io/**', (r: any) => r.abort())
    await c.route('https://api.betterttv.net/**', (r: any) => r.abort())
    await c.route('https://cdn.heatsync.org/**', (r: any) => r.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: ONE_PX_PNG }))
    await c.route('https://static-cdn.jtvnw.net/**', (r: any) => r.fulfill({ status: 200, contentType: 'image/png', body: ONE_PX_PNG }))
    // the batch the sender sets come from: twitch 555 holds TheirPog, twitch 777 holds nothing
    await c.route('https://heatsync.org/api/users/emotes/batch**', (r: any) => {
      const ids = decodeURIComponent(new URL(r.request().url()).searchParams.get('ids') || '').split(',')
      asked.push(...ids)
      const sets: Record<string, unknown[]> = {}
      for (const id of ids) sets[id] = id === 'twitch:555' ? [{ name: 'TheirPog', url: 'https://cdn.heatsync.org/e/their.png' }] : []
      r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ sets, vers: {} }) })
    })
    await c.route(PLATFORMS[0].glob, (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }))
    await c.addCookies([
      { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
      // whose login it is, as twitch names it: the inbox is kept per login, so none means no list to read
      { name: 'twilight-user', value: encodeURIComponent(JSON.stringify({ id: '999' })), domain: '.twitch.tv', path: '/', secure: true },
    ])
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the whisper emotes check')
    const ep = await c.newPage()
    await ep.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    const now = Date.now()
    const row = (over: Record<string, unknown>, ago: number) => ({ color: '#FF4500', time: now - ago, platform: 'twitch', id: `w${ago}`, ...over })
    await ep.evaluate(async (timeline: unknown) => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        heatsync_multichat: { channels: [{ id: 'whchan', twitch: 'whchan', kick: 'whchan', youtube: '@whchan' }] },
        user_info: { username: 'probeuser' },
        hs_whispers_v2: {
          timeline,
          users: {
            'twitch:alice': { platform: 'twitch', displayName: 'alice', color: '#FF4500', userId: '555' },
            'twitch:bob': { platform: 'twitch', displayName: 'bob', color: '#FF4500', userId: '777' },
          },
          lastKey: 'twitch:alice',
        },
      })
    }, [
      row({ user: 'alice', key: 'twitch:alice', userId: '555', self: false, text: 'alpha TheirPog' }, 50000),
      row({ user: 'you', key: 'twitch:alice', self: true, text: 'bravo MyPog' }, 40000),
      row({ user: 'bob', key: 'twitch:bob', userId: '777', self: false, text: 'charlie TheirPog' }, 30000),
      row({ user: 'alice', key: 'twitch:alice', self: false, text: 'delta TheirPog' }, 20000),
      row({ user: 'alice', key: 'twitch:alice', userId: '555', self: false, text: 'echo MyPog' }, 10000),
    ])

    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`whisper-emotes: ${String(e).slice(0, 300)}`))
    await p.goto('https://www.twitch.tv/whchan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
    await until(p, async () => irc.frames.some((f: string) => /JOIN #whchan/i.test(f)), 25_000)
    // your own set arrives the way the background pushes it
    const push = (m: unknown) =>
      ep.evaluate(
        (m: any) =>
          new Promise<number>((res) => {
            // @ts-ignore — extension page
            chrome.tabs.query({}, (tabs: any[]) => {
              const hit = tabs.filter((t) => (t.url || '').includes('twitch.tv/whchan'))
              // @ts-ignore
              for (const t of hit) chrome.tabs.sendMessage(t.id, m, () => void chrome.runtime.lastError)
              res(hit.length)
            })
          }),
        m,
      )
    await until(p, async () => {
      await push({ type: 'inventory_update', emotes: [{ name: 'MyPog', url: 'https://cdn.heatsync.org/e/mine.png', slot: 1 }] })
      return true
    }, 5000)
    await p.waitForTimeout(500)
    await p.evaluate(() => (document.querySelector('.hs-mc-tab[data-tab="whispers"]') as HTMLElement)?.click())
    await p.waitForSelector('#hs-mc-messages .hs-whisper-arrow', { timeout: 15_000 })

    // always cyan on everything: a whisper's words are cyan in this tab too, in and out
    const wordColours = await p.evaluate(() =>
      [...document.querySelectorAll('#hs-mc-messages .hs-whisper-msg .hs-whisper-words')].map((e) => getComputedStyle(e).color),
    )
    if (wordColours.length < 5 || wordColours.some((c) => c !== 'rgb(0, 255, 255)'))
      fail(`every whisper's words should be cyan in the whispers tab, read ${JSON.stringify(wordColours)}`)
    ok("every whisper's words are cyan in the whispers tab, yours and theirs")
    if (process.env.SHOT) await p.locator('#hs-mc-messages').screenshot({ path: `${process.env.SHOT}/whisper-tab-ext.png` })

    const rowOf = (words: string) => p.locator('#hs-mc-messages > *', { hasText: words.split(' ')[0] })
    const imgs = (words: string) => rowOf(words).locator('img.hs-mc-emote').count()
    const settle = async (words: string, n: number) =>
      until(p, async () => (await imgs(words)) === n, 8000).catch(() => {})

    await settle('alpha TheirPog', 1)
    const got = await imgs('alpha TheirPog')
    if (got !== 1) fail(`an incoming whisper from a sender holding TheirPog should draw it, drew ${got} pictures`)
    ok('an incoming twitch whisper draws the sender\'s own emote')
    if (!asked.includes('twitch:555')) fail(`the sender's set should be asked for by twitch id, asked ${JSON.stringify(asked)}`)
    ok('the sender\'s set was asked for by their twitch id')

    await settle('bravo MyPog', 1)
    const mine = await imgs('bravo MyPog')
    if (mine !== 1) fail(`your own whisper should draw your own emote, drew ${mine} pictures`)
    ok('your own twitch whisper draws your own emote')

    await settle('delta TheirPog', 1)
    const old = await imgs('delta TheirPog')
    if (old !== 1) fail(`a row saved before ids were kept should find its sender by thread, drew ${old} pictures`)
    ok('a row saved with no id finds its sender by thread')

    await p.waitForTimeout(800)
    const unmet = await imgs('charlie TheirPog')
    if (unmet !== 0) fail(`a sender whose set holds nothing should draw text, drew ${unmet} pictures`)
    ok('a sender whose set is empty draws text')

    const theirs = await imgs('echo MyPog')
    if (theirs !== 0) fail(`someone else's whisper must not read your own set, drew ${theirs} pictures`)
    ok("someone else's whisper never reads your own set")
  } finally {
    irc.stop()
    await closeContext(c, 'whisper-emotes', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}
