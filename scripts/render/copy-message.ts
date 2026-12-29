import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { ONE_PX_PNG, PLATFORMS, closeContext, errors, fail, fixtureHtml, ok, until } from './lib'
import { mkTmp } from '../lib/tmp'

/**
 * "copy message" puts a line's words on the clipboard, and only the words (no name, no channel tag,
 * no plus mark, no buttons). Real rows in a real page: the hover ⧉ is clicked and the clipboard is
 * read back. Unit tests on a fake DOM passed while the button copied nothing.
 */
export async function copyMessageCheck() {
  console.log('\n── copy message copies the words ──')
  const irc = startMockIrc()
  if (!irc) {
    console.log('  ! SKIPPED — openssl not available; copy message is going UNVERIFIED in this run.')
    return
  }
  const prof = mkTmp('hs-ext-copymsg-')
  const c = await launchWithExtension(prof, [
    '--window-size=1500,900',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ])
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route('https://api.frankerfacez.com/**', (r: any) => r.abort())
    await c.route('https://7tv.io/**', (r: any) => r.abort())
    await c.route('https://api.betterttv.net/**', (r: any) => r.abort())
    await c.route('https://cdn.heatsync.org/**', (r: any) => r.fulfill({ status: 200, contentType: 'image/png', body: ONE_PX_PNG }))
    await c.route('https://static-cdn.jtvnw.net/**', (r: any) => r.fulfill({ status: 200, contentType: 'image/png', body: ONE_PX_PNG }))
    await c.route(PLATFORMS[0].glob, (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }))
    await c.addCookies([
      { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
    ])
    await c.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://www.twitch.tv' })
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the copy message check')
    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(async () => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        heatsync_multichat: { channels: [{ id: 'copychan', twitch: 'copychan', kick: 'copychan', youtube: '@copychan' }] },
        user_info: { username: 'probeuser' },
      })
    })
    // the seed page stays open: it is the door kick and youtube lines come in by
    const ep = seed

    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`copy-message: ${String(e).slice(0, 300)}`))
    await p.goto('https://www.twitch.tv/copychan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
    await until(p, async () => irc.frames.some((f: string) => /JOIN #copychan/i.test(f)), 25_000)
    await p.waitForTimeout(500)

    const toTab = (m: unknown) =>
      ep.evaluate(
        (m: any) =>
          new Promise<number>((res) => {
            // @ts-ignore — extension page
            chrome.tabs.query({}, (tabs: any[]) => {
              const hit = tabs.filter((t) => (t.url || '').includes('twitch.tv/copychan'))
              // @ts-ignore
              for (const t of hit) chrome.tabs.sendMessage(t.id, m, () => void chrome.runtime.lastError)
              res(hit.length)
            })
          }),
        m,
      )
    const twitch = (id: string, text: string, tags = '', cmd = 'PRIVMSG') =>
      irc.push(`@display-name=Alice;color=#00FF00;user-id=100;id=${id}${tags} :alice!u@u.tmi.twitch.tv ${cmd} #copychan :${text}\r\n`)
    const at = Date.now()
    // [name, id, words it should copy, say it]
    const cases: Array<[string, string, string, () => unknown]> = [
      ['a plain twitch line', 'cm1', 'plain words here', () => twitch('cm1', 'plain words here')],
      ['a line with emotes', 'cm2', 'Kappa gg wp', () => twitch('cm2', 'Kappa gg wp', ';emotes=25:0-4')],
      ['a mention (filled row, name on a cutout)', 'cm3', '@probeuser hey there', () => twitch('cm3', '@probeuser hey there')],
      ['an action line', 'cm4', 'waves hello', () => twitch('cm4', '\x01ACTION waves hello\x01')],
      ['a reply', 'cm5', 'good point', () => twitch('cm5', 'good point', ';reply-parent-msg-id=cm1;reply-parent-user-id=100;reply-parent-user-login=alice;reply-parent-display-name=Alice;reply-parent-msg-body=plain\\swords')],
      ['a reply that opens with its @name (the bar names it, copy keeps it)', 'cm7', '@alice good point', () => twitch('cm7', '@alice good point', ';reply-parent-msg-id=cm1;reply-parent-user-id=100;reply-parent-user-login=alice;reply-parent-display-name=Alice;reply-parent-msg-body=plain\\swords')],
      ['a sub with words (filled row)', 'cm6', 'love this stream', () => twitch('cm6', 'love this stream', ';msg-id=resub;system-msg=Alice\\ssubscribed\\sfor\\s3\\smonths', 'USERNOTICE')],
      ['a kick line', 'k-1', 'kick words here', () => toTab({ type: 'kick_chat_message', data: { channel: 'copychan', username: 'kickfan', content: 'kick words here', id: 'k-1', timestamp: at } })],
      ['a youtube line', 'y-1', 'youtube words here', () => toTab({ type: 'youtube_chat_batch', channelId: 'copychan', messages: [{ id: 'y-1', user: 'ytfan', text: 'youtube words here', time: at + 1, authorChannelId: 'UCcopyfan0000000000000000' }] })],
    ]
    // kick and youtube listen a beat after the overlay mounts: say their lines again until they draw
    for (const [, id, , say] of cases) {
      await until(p, async () => {
        await say()
        return (await p.locator(`#hs-mc-messages > .hs-mc-msg[data-msg-id="${id}"]`).count()) > 0
      }, 20_000)
    }

    // the bar names who a reply answers: its words do not say it again, and copy (below) still has it
    const cm7 = await p.locator('#hs-mc-messages > .hs-mc-msg[data-msg-id="cm7"] > .hs-mc-text').evaluate((e: HTMLElement) => e.innerText.trim())
    if (cm7 !== 'good point') fail(`a reply's words should not open with the @name its bar names, the row drew "${cm7}"`)
    ok('a reply draws its words without the @name its bar names')
    const cm5 = await p.locator('#hs-mc-messages > .hs-mc-msg[data-msg-id="cm1"] > .hs-mc-text').evaluate((e: HTMLElement) => e.innerText.trim())
    if (cm5 !== 'plain words here') fail(`a plain line is drawn whole, the row drew "${cm5}"`)

    // a reply whose first copy came without its reply tags (the other transport's copy has them): the second copy's
    // context repairs the DRAWN row: the bar, the cut @name, and the red of a reply to you (nl_kripp 12-29)
    const TAGS = (to: string) => `;reply-parent-msg-id=cm1;reply-parent-user-id=100;reply-parent-user-login=${to};reply-parent-display-name=${to};reply-parent-msg-body=plain\\swords`
    const lateRow = (id: string) => p.locator(`#hs-mc-messages > .hs-mc-msg[data-msg-id="${id}"]`)
    for (const [what, id, text, to, wantWords, red] of [
      ['an emote-only reply to you', 'lt1', 'KEKW', 'probeuser', 'KEKW', true],
      ['a reply to another chatter', 'lt2', '@ennortix he meant minecraft shaders', 'ennortix', 'he meant minecraft shaders', false],
      ['a reply to you with the @name in its words', 'lt3', '@probeuser breathe.', 'probeuser', 'breathe.', true],
    ] as Array<[string, string, string, string, string, boolean]>) {
      await until(p, async () => {
        twitch(id, text)
        return (await lateRow(id).count()) > 0
      }, 20_000)
      const before = await lateRow(id).locator('.hs-mc-reply-ctx').count()
      if (before !== 0) fail(`${what}: the line had no reply tags yet, its row should have no reply bar`)
      await until(p, async () => {
        twitch(id, text, TAGS(to))
        return (await lateRow(id).locator('.hs-mc-reply-ctx').count()) > 0
      }, 20_000)
      const words = await lateRow(id).locator(':scope > .hs-mc-text').evaluate((e: HTMLElement) => e.innerText.trim())
      if (words !== wantWords) fail(`${what}: after the reply context landed the row should read "${wantWords}", it read "${words}"`)
      const cls = await lateRow(id).evaluate((e: HTMLElement) => e.className)
      if (red && !/hs-fill-red/.test(cls)) fail(`${what}: a reply to you should wear the red once its context landed, the row has "${cls}"`)
      ok(`${what}: the late reply context drew the bar${red ? ', the red' : ''} and cut the @name`)
    }

    const readClip = () => p.evaluate(() => navigator.clipboard.readText())
    const still = async () => {
      await p.evaluate(() => navigator.clipboard.writeText('SENTINEL'))
      await until(p, async () => (await readClip()) === 'SENTINEL', 2000)
    }
    for (const [what, id, want] of cases) {
      const r = p.locator(`#hs-mc-messages > .hs-mc-msg[data-msg-id="${id}"]`)
      await r.scrollIntoViewIfNeeded()
      console.log(`  · ${what}: ${await r.evaluate((e: HTMLElement) => e.className)}`)
      await still()
      await p.mouse.move(5, 5)
      await r.hover({ position: { x: 40, y: 3 } })
      const btn = r.locator('.hs-mc-hover-copy')
      await btn.waitFor({ timeout: 5000 })
      const bb = (await btn.boundingBox())!
      await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, { steps: 6 })
      await p.mouse.down()
      await p.mouse.up()
      await until(p, async () => (await readClip()) !== 'SENTINEL', 3000)
      const got = await readClip()
      if (got !== want) fail(`${what}: the hover copy button should put "${want}" on the clipboard, it put "${got}"`)
      ok(`${what}: hover copy puts "${want}" on the clipboard`)

      // the row menu's "copy message" is the same words
      await still()
      await p.keyboard.press('Escape')
      const rb = (await r.boundingBox())!
      await p.mouse.click(rb.x + rb.width - 60, rb.y + 3, { button: 'right' })
      await p.waitForSelector('.hs-mc-ctx', { timeout: 5000 })
      await p.locator('.hs-mc-ctx [role="menuitem"]', { hasText: 'copy message' }).click()
      await until(p, async () => (await readClip()) !== 'SENTINEL', 3000)
      const viaMenu = await readClip()
      if (viaMenu !== want) fail(`${what}: the menu's copy message should put "${want}" on the clipboard, it put "${viaMenu}"`)
      ok(`${what}: the menu's copy message puts the same words on the clipboard`)
    }
  } finally {
    irc.stop()
    await closeContext(c, 'copy-message', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}
