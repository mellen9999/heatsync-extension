import { rmSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, closeContext, errors, fail, fixtureHtml, ok, until } from './lib'

/**
 * A tab that holds two twitch channels, in a real browser against the BUILT extension, over the mock irc:
 *
 *   bun run build.js chrome --minify && bun -e "import {tabLegsCheck} from './scripts/render/tab-legs'; await tabLegsCheck(); process.exit(0)"
 *
 *  1. BOTH CHANNELS ARE JOINED, and the tab names them: "+1" on the tab, one chip per channel at the box's left
 *     edge on its own line, each wearing the tile of its rows ([T1] [T2]) and no name, the first on and the second dim.
 *  2. A ROW WEARS ITS CHANNEL'S TILE: a line from each channel reads [T1] / [T2].
 *  3. THE DEFAULT TARGET IS THE PRIMARY ALONE: a line typed goes to the first channel only, and the box says so.
 *  4. A CHIP SENDS TO THAT CHAT ALONE, shift + click ADDS ONE: the second chip lights alone, then both, the box says "send to 2: a, b", one line goes to each.
 *  5. A REPLY GOES TO THE CHANNEL OF THE LINE IT ANSWERS, alone: the box says "reply to @bob in side", every chip is
 *     held, and exactly one line leaves, on that channel.
 *
 * OUT=/path keeps the screenshots (default: a folder under /tmp).
 */
const A = 'mainroom'
const B = 'sideroom'
const OUT = process.env.OUT || '/tmp/claude-1000/legs'

export async function tabLegsCheck() {
  console.log('\n── a tab with two twitch channels ──')
  const irc = startMockIrc()
  if (!irc) {
    console.log('  ! SKIPPED — openssl not available; tabs with extra channels are going UNVERIFIED in this run.')
    return
  }
  const { frames, push } = irc
  const prof = mkTmp('hs-ext-legs-')
  const c = await launchWithExtension(prof, [
    '--window-size=1500,900',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ])
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route('https://kick.com/**', (r: any) => r.abort())
    await c.route(PLATFORMS[0].glob, (r: any) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }),
    )
    await c.addCookies([
      { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
    ])
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the tab legs check')
    const seed = await c.newPage()
    await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await seed.evaluate(
      async ([a, b]: string[]) => {
        // @ts-ignore — extension page
        await chrome.storage.local.set({
          heatsync_multichat: { channels: [{ id: a, twitch: a, kick: '', youtube: '', more: [{ twitch: b }] }] },
          user_info: { username: 'probeuser' },
        })
      },
      [A, B],
    )
    await seed.close()

    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`tab-legs: ${String(e).slice(0, 300)}`))
    await p.goto(`https://www.twitch.tv/${A}`, { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
    if (!(await until(p, () => frames.some((f) => f.startsWith('PASS oauth:')))))
      fail(`the authenticated irc connection never handshook (frames: ${JSON.stringify(frames.slice(0, 8))})`)

    // ── 1. both joined, the tab and the strip say so ───────────────────────
    const joined = await until(p, () => frames.includes(`JOIN #${A}`) && frames.includes(`JOIN #${B}`))
    if (!joined) fail(`the tab holds two channels but the wire joined: ${JSON.stringify(frames.filter((f) => f.startsWith('JOIN')))}`)
    ok(`both channels are joined (${A}, ${B})`)
    await p.waitForSelector('#hs-mc-send-strip:not([hidden]) .hs-mc-send-chip', { timeout: 15_000 })
    const strip = async () =>
      p.evaluate(() => {
        const host = document.getElementById('hs-mc-send-strip')!
        return {
          hidden: host.hidden,
          chips: [...host.querySelectorAll('.hs-mc-send-chip')].map((b) => ({
            text: ((b as HTMLElement).dataset.tile || b.textContent || '').trim(),
            on: b.classList.contains('is-on'),
            locked: b.classList.contains('is-locked'),
            tile: ((b as HTMLElement).dataset.tile || b.textContent || '').trim(),
            title: (b as HTMLElement).title,
          })),
          // the chips sit on the box's own line: level with it, left of it, no row above
          line: (() => {
            const c = host.getBoundingClientRect()
            const i = document.getElementById('hs-mc-input')!.getBoundingClientRect()
            return { left: c.right <= i.left + 1, level: c.top >= i.top - 1 && c.bottom <= i.bottom + 1, h: Math.round(c.height) }
          })(),
          tab: [...document.querySelectorAll('#hs-mc-tabbar [data-tab]')].map((t) => (t.textContent || '').trim()),
          tabTitle: [...document.querySelectorAll('#hs-mc-tabbar [data-tab]')].map((t) => (t as HTMLElement).title || ''),
          placeholder:
            (document.getElementById('hs-mc-input') as any)?.dataset.placeholder ||
            (document.getElementById('hs-mc-input') as HTMLInputElement)?.placeholder ||
            '',
          tag: !!document.getElementById('hs-mc-send-tag') && !(document.getElementById('hs-mc-send-tag') as HTMLElement).hidden,
        }
      })
    let s = await strip()
    if (s.chips.map((x) => x.tile).join() !== '[T1],[T2]') fail(`the chips should wear [T1] [T2]: ${JSON.stringify(s.chips)}`)
    if (s.chips.map((x) => x.on).join() !== 'true,false') fail(`only the first channel starts on: ${JSON.stringify(s.chips)}`)
    if (s.chips.some((x) => x.text.includes(A) || x.text.includes(B))) fail(`chips carry no names: ${JSON.stringify(s.chips)}`)
    if (!s.chips[1].title.includes(`twitch:${B}`)) fail(`a chip's title names its channel: ${JSON.stringify(s.chips)}`)
    if (!s.line.left || !s.line.level) fail(`the chips sit left of the box, on its line: ${JSON.stringify(s.line)}`)
    // a tab of several channels reads its first channel's name alone (no +N); its hover lists every channel
    if (s.tab.some((t) => /\+\d/.test(t))) fail(`the tab reads its name alone, no +N: ${JSON.stringify(s.tab)}`)
    if (!s.tabTitle.some((t) => t.includes(A) && t.includes(B))) fail(`the tab's hover lists both channels: ${JSON.stringify(s.tabTitle)}`)
    if (s.tag) fail('the [TKY] tag shows beside the chips: one place says where a line goes')
    ok('the chips show [T1] on, [T2] dim, no names, on the box line; the tab is its name alone and its hover lists both')

    // ── 2. rows wear their channel's tile ──────────────────────────────────
    push(`@display-name=bob;color=#00FFFF;user-id=900;id=a-1 :bob!b@b.tmi.twitch.tv PRIVMSG #${A} :hello from main\r\n`)
    push(`@display-name=bob;color=#00FFFF;user-id=900;id=b-1 :bob!b@b.tmi.twitch.tv PRIVMSG #${B} :hello from side\r\n`)
    await p.waitForSelector('#hs-mc-messages .hs-mc-msg:has-text("hello from side")', { timeout: 15_000 })
    const rows: Array<{ text: string; mark: string; title: string }> = await p.evaluate(() =>
      [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')].map((r) => ({
        text: (r.textContent || '').trim(),
        mark: (r.querySelector('.hs-mc-platform-badge') as HTMLElement | null)?.dataset.mark || r.querySelector('.hs-mc-platform-badge')?.textContent?.trim() || '',
        title: (r.querySelector('.hs-mc-platform-badge') as HTMLElement | null)?.title || '',
      })),
    )
    const rowA = rows.find((r) => r.text.includes('hello from main'))
    const rowB = rows.find((r) => r.text.includes('hello from side'))
    if (rowA?.mark !== '[T1]' || rowB?.mark !== '[T2]') fail(`rows should wear [T1] and [T2]: ${JSON.stringify([rowA, rowB])}`)
    if (!rowB.title.includes(B)) fail(`the tile's hover names its channel: ${JSON.stringify(rowB)}`)
    ok(`a line from each channel wears its own tile: ${rowA.mark} / ${rowB.mark} (${rowB.title})`)
    await p.screenshot({ path: `${OUT}/legs-1-default.png` }).catch(() => {})

    // ── 3. the default target is the primary alone ─────────────────────────
    if (!/send to .*mainroom/.test(s.placeholder) || /sideroom/.test(s.placeholder))
      fail(`the box should say "send to ${A}": ${JSON.stringify(s.placeholder)}`)
    // a reply carries its tags in front (@reply-parent-msg-id=...), so the verb is read after them
    const privmsgs = () => frames.filter((f) => /(^|\s)PRIVMSG /.test(f))
    const before = privmsgs().length
    await p.click('#hs-mc-input')
    await p.keyboard.type('one line')
    await p.keyboard.press('Enter')
    await until(p, () => privmsgs().length > before)
    await p.waitForTimeout(400)
    const sent1 = privmsgs().slice(before)
    if (sent1.join() !== `PRIVMSG #${A} :one line`) fail(`the default send goes to the primary alone: ${JSON.stringify(sent1)}`)
    ok(`a plain line goes to ${A} only: ${JSON.stringify(sent1[0])}`)

    // ── 4. a chip sends to that chat alone; shift + click adds the other ────
    await p.click(`#hs-mc-send-strip .hs-mc-send-chip:nth-of-type(2)`)
    await until(p, async () => (await strip()).chips[1]?.on === true)
    s = await strip()
    if (s.chips.map((x) => x.on).join() !== 'false,true') fail(`a plain click sends to that chat alone: ${JSON.stringify(s.chips)}`)
    if (!/sideroom/.test(s.placeholder) || /mainroom/.test(s.placeholder)) fail(`the box should say "send to ${B}" alone: ${JSON.stringify(s.placeholder)}`)
    ok(`a plain click on a chip sends to that chat alone: the box reads ${JSON.stringify(s.placeholder)}`)
    await p.click(`#hs-mc-send-strip .hs-mc-send-chip:nth-of-type(1)`, { modifiers: ['Shift'] })
    await until(p, async () => (await strip()).chips[0]?.on === true)
    s = await strip()
    if (s.chips.map((x) => x.on).join() !== 'true,true') fail(`two on: both chips lit: ${JSON.stringify(s.chips)}`)
    if (!/2: mainroom, sideroom/.test(s.placeholder)) fail(`the box names both: ${JSON.stringify(s.placeholder)}`)
    ok(`shift + click adds a channel: both lit, the box reads ${JSON.stringify(s.placeholder)}`)
    await p.screenshot({ path: `${OUT}/legs-2-two-on.png` }).catch(() => {})
    const before2 = privmsgs().length
    await p.click('#hs-mc-input')
    await p.keyboard.type('to both')
    await p.keyboard.press('Enter')
    await until(p, () => privmsgs().length >= before2 + 2)
    const sent2 = privmsgs().slice(before2).sort()
    if (sent2.join('|') !== [`PRIVMSG #${A} :to both`, `PRIVMSG #${B} :to both`].sort().join('|'))
      fail(`two on: one line to each channel: ${JSON.stringify(sent2)}`)
    ok('with both on, one line leaves on each channel')

    // ── 5. a reply goes to its row's channel alone ─────────────────────────
    await p.mouse.move(5, 5)
    await p.hover('#hs-mc-messages .hs-mc-msg:has-text("hello from side")')
    await p.waitForSelector('#hs-mc-messages .hs-mc-msg:has-text("hello from side") .hs-mc-hover-reply', { timeout: 6000 })
    await p.click('#hs-mc-messages .hs-mc-msg:has-text("hello from side") .hs-mc-hover-reply')
    await p.waitForSelector('#hs-mc-input[data-reply]', { timeout: 5000 })
    if (!(await until(p, async () => /reply to @bob in sideroom/.test((await strip()).placeholder))))
      fail(`the box should say "reply to @bob in ${B}": ${JSON.stringify(await strip())}`)
    s = await strip()
    if (!s.chips.every((x) => x.locked) || s.chips.map((x) => x.on).join() !== 'false,true')
      fail(`a reply holds the chips and leaves only its channel on: ${JSON.stringify(s.chips)}`)
    ok(`a reply to a ${B} line: the box reads ${JSON.stringify(s.placeholder)}, the chips are held, only ${B} is on`)
    await p.screenshot({ path: `${OUT}/legs-3-reply.png` }).catch(() => {})
    const before3 = privmsgs().length
    await p.click('#hs-mc-input')
    await p.keyboard.type('answering side')
    await p.keyboard.press('Enter')
    await until(p, () => privmsgs().length > before3)
    await p.waitForTimeout(500)
    const sent3 = privmsgs().slice(before3)
    if (sent3.length !== 1 || !sent3[0].includes(`PRIVMSG #${B} :`) || !sent3[0].includes('answering side'))
      fail(`a reply goes to its row's channel alone: ${JSON.stringify(sent3)}`)
    if (!/reply-parent-msg-id=b-1/.test(sent3[0])) fail(`the reply names the line it answers: ${JSON.stringify(sent3[0])}`)
    ok(`the reply left on ${B} alone, threaded to its line: ${JSON.stringify(sent3[0])}`)
    await until(p, async () => (await strip()).chips.some((x) => !x.locked))
    ok('after the send the strip is free again')
  } finally {
    irc.stop()
    await closeContext(c, 'tab legs', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}

/**
 * A mod action on a row of a tab's EXTRA youtube channel, against a mock: the channel's own stream gets it.
 *
 * The tab holds the primary twitch room and a second channel on youtube (feed `tab~y2`, its own live stream). A moderator
 * hovers a line of that youtube channel and presses delete; the background is handed `youtube_mod_action` carrying THAT
 * channel's video id. The service worker's driveYoutubeChat is replaced by a recorder, so nothing real is driven.
 *
 *   bun run build.js chrome --minify && bun -e "import {tabLegsYtModCheck} from './scripts/render/tab-legs'; await tabLegsYtModCheck(); process.exit(0)"
 */
export async function tabLegsYtModCheck() {
  console.log('\n── a mod action on an extra youtube channel of a tab ──')
  const irc = startMockIrc()
  if (!irc) {
    console.log('  ! SKIPPED — openssl not available; a mod action on an extra youtube channel is going UNVERIFIED in this run.')
    return
  }
  const { frames } = irc
  const VID = 'sideStream1' // the extra channel's live stream
  const prof = mkTmp('hs-ext-legs-ytmod-')
  const c = await launchWithExtension(prof, [
    '--window-size=1500,900',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ])
  try {
    await c.route('https://heatsync.org/**', (r: any) => r.abort())
    await c.route('https://kick.com/**', (r: any) => r.abort())
    await c.route(PLATFORMS[0].glob, (r: any) =>
      r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }),
    )
    await c.addCookies([
      { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
      { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
    ])
    let sw = c.serviceWorkers()[0]
    if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
    const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
    if (!id) fail('could not resolve the extension id for the extra youtube mod check')
    // the background's relay is a recorder: what it is handed is what the overlay asked for
    await sw.evaluate(() => {
      const g = globalThis as any
      g.__modCalls = []
      g.driveYoutubeChat = async (a: any) => {
        g.__modCalls.push({ videoId: a.videoId, payload: a.payload })
        return { ok: true }
      }
    })
    const ep = await c.newPage()
    await ep.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
    await ep.evaluate(async ([a]: string[]) => {
      // @ts-ignore — extension page
      await chrome.storage.local.set({
        heatsync_multichat: { channels: [{ id: a, twitch: a, kick: '', youtube: '', more: [{ youtube: '@sidehandle' }] }] },
        user_info: { username: 'probeuser' },
        hs_yt_mod_status: { isMod: true },
      })
    }, [A])
    const toTab = (m: unknown) =>
      ep.evaluate(
        ({ m, ch }: { m: any; ch: string }) =>
          new Promise<number>((res) => {
            // @ts-ignore — extension page
            chrome.tabs.query({}, (tabs: any[]) => {
              const hit = tabs.filter((t) => (t.url || '').includes(`twitch.tv/${ch}`))
              for (const t of hit) {
                // @ts-ignore
                chrome.tabs.sendMessage(t.id, m, () => void chrome.runtime.lastError)
              }
              res(hit.length)
            })
          }),
        { m, ch: A },
      )
    const p = await c.newPage()
    p.on('pageerror', (e: unknown) => errors.push(`tab-legs-ytmod: ${String(e).slice(0, 300)}`))
    await p.goto(`https://www.twitch.tv/${A}`, { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-messages', { timeout: 25_000 })
    if (!(await until(p, () => frames.includes(`JOIN #${A}`)))) fail('the tab channel was never joined')
    // the extra channel's feed is `tab~y2`: its stream is learned from its status, its lines from the batch
    const feed = `${A}~y2`
    const row = '#hs-mc-messages .hs-mc-msg:has-text("a line on the side stream")'
    const delivered = await until(p, async () => {
      await toTab({ type: 'youtube_status', channelId: feed, status: 'connected', videoId: VID })
      await toTab({
        type: 'youtube_chat_batch',
        channelId: feed,
        videoId: VID,
        messages: [{ id: 'yt-side-1', user: 'ytfan', text: 'a line on the side stream', time: Date.now(), authorChannelId: 'UCsidefan00000000000000' }],
      })
      return (await p.locator(row).count()) > 0
    })
    if (!delivered) fail('a line of the extra youtube channel never rendered in the tab')
    const leg = await p.locator(row).first().evaluate((r: HTMLElement) => r.dataset.msgLeg || '')
    if (leg !== 'youtube:@sidehandle') fail(`the row should name its channel (youtube:@sidehandle): ${JSON.stringify(leg)}`)
    ok(`a line of the extra youtube channel rendered in the tab, as leg ${leg}`)

    // hover the row, press delete on the mod bar
    await p.mouse.move(5, 5)
    await p.hover(row)
    const del = '.hs-mod-toolbar .hs-mod-delete'
    if (!(await until(p, async () => (await p.locator(del).count()) > 0, 8000))) fail('the mod bar never showed on the extra youtube channel line')
    await p.locator(del).first().click()
    const calls = async () => sw.evaluate(() => (globalThis as any).__modCalls)
    if (!(await until(p, async () => (await calls()).length > 0, 8000))) fail('pressing delete never reached the background')
    const got = await calls()
    if (got.length !== 1) fail(`one mod action should have left: ${JSON.stringify(got)}`)
    if (got[0].videoId !== VID) fail(`the action must name the extra channel's own stream (${VID}): ${JSON.stringify(got[0])}`)
    if (got[0].payload?.type !== 'youtube_mod_relay' || got[0].payload?.action !== 'delete' || got[0].payload?.msgId !== 'yt-side-1')
      fail(`the relay should delete that message: ${JSON.stringify(got[0])}`)
    ok(`delete on the extra youtube channel's line went to its own stream (${got[0].videoId}), message ${got[0].payload.msgId}`)
  } finally {
    irc.stop()
    await closeContext(c, 'tab legs yt mod', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}
