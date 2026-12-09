import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { ONE_PX_PNG, PLATFORMS, closeContext, errors, fail, fixtureHtml, ok, until } from './lib'

/**
 * A mention is a pointer: it goes to the line it was said in.
 *
 * A line in the mentions tab that @s you used to be a dead end in the extension (the site, the
 * desktop app and the terminal app all open its room at that line). What a source grep cannot say,
 * and this does against a real page with live chat:
 *
 *  1. A CLICK on the line opens the tab it was said in, with the line IN VIEW (scrolled to, not
 *     merely present), marked in reverse video (the row cursor's cyan plate, black text), the list
 *     held there (the "resume" pill is up), and the mark lets go by itself.
 *  2. ENTER in row mode (alt+r) does the same, and the mode line says so.
 *  3. The ROW MENU leads with "go to line", and it does the same.
 */
// the empty right end of the row, left of the hover ⧉ (20px wide, 2px in): once the hover switch has loaded the
// button sits at the far edge and is its own click (copy), so the edge itself is not "empty"
const GAP = 60

export async function mentionJumpCheck() {
  console.log('\n── a mention goes to the line it was said in ──')
  const irc = startMockIrc()
  if (!irc) {
    console.log('  ! SKIPPED — openssl not available, so there is no live chat to say a mention in.')
    console.log('    the mention jump is going UNVERIFIED in this run.')
    return
  }

  const prof = mkdtempSync(join(tmpdir(), 'hs-ext-mentjump-'))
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
    await c.route('https://cdn.heatsync.org/**', (r: any) =>
      r.fulfill({ status: 200, contentType: 'image/png', body: ONE_PX_PNG }),
    )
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
    if (!id) fail('could not resolve the extension id for the mention-jump check')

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
    p.on('pageerror', (e: unknown) => errors.push(`mention-jump: ${String(e).slice(0, 300)}`))
    await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })

    let n = 0
    const say = (user: string, text: string) =>
      irc.push(
        `@display-name=${user};color=#00FF00;user-id=${100 + n};id=mj${++n} ` +
          `:${user.toLowerCase()}!u@u.tmi.twitch.tv PRIVMSG #probechan :${text}\r\n`,
      )
    const rowCount = () => p.evaluate(() => document.querySelectorAll('#hs-mc-messages > .hs-mc-msg').length)
    const activeTab = () =>
      p.evaluate(() => (document.querySelector('.hs-mc-tabs-scroll .hs-mc-tab.active') as HTMLElement | null)?.dataset.tab || '')
    await until(p, async () => irc.frames.some((f: string) => /JOIN #probechan/i.test(f)), 25_000)
    await p.waitForTimeout(500)

    // one line that @s you, then enough chat after it that the line is far above the tail
    const FIND = 'the one to find'
    say('Alice', `@probeuser ${FIND}`)
    for (let i = 1; i <= 70; i++) say('Bob', `filler line ${i}`)
    await until(p, async () => (await rowCount()) >= 71, 20_000)
    if ((await rowCount()) < 71) fail(`expected 71 chat lines, have ${await rowCount()}`)

    // the mentions tab is hidden until asked for: /tab mentions is the real door
    const goMentions = async () => {
      await p.click('#hs-mc-input')
      await p.keyboard.type('/tab mentions')
      for (let i = 0; i < 3; i++) {
        await p.keyboard.press('Enter')
        if (await until(p, async () => (await activeTab()) === 'mentions', 1500)) break
      }
      if ((await activeTab()) !== 'mentions') fail(`/tab mentions did not open the mentions tab (on "${await activeTab()}")`)
      await until(p, async () => (await rowCount()) === 1, 5000)
      if ((await rowCount()) !== 1) fail(`the mentions tab should hold the one line that @s you, has ${await rowCount()}`)
    }

    // what the page shows of the jumped-to line: where it sits, how it is painted, what holds the list
    const landed = () =>
      p.evaluate((find: string) => {
        const list = document.getElementById('hs-mc-messages') as HTMLElement
        const row = [...list.querySelectorAll(':scope > .hs-mc-msg')].find((r) => (r.textContent || '').includes(find)) as HTMLElement | undefined
        const pill = document.getElementById('hs-mc-new-msgs') as HTMLElement | null
        const lr = list.getBoundingClientRect()
        const rr = row?.getBoundingClientRect()
        return {
          found: !!row,
          rows: list.querySelectorAll(':scope > .hs-mc-msg').length,
          marked: !!row?.classList.contains('hs-mc-jumped'),
          bg: row ? getComputedStyle(row).backgroundColor : '',
          fg: row ? getComputedStyle(row).color : '',
          inView: !!rr && rr.top >= lr.top - 1 && rr.bottom <= lr.bottom + 1 && rr.height > 0,
          pill: !!pill && getComputedStyle(pill).display !== 'none',
        }
      }, FIND)
    const expectJump = async (how: string) => {
      await until(p, async () => (await activeTab()) === 'probechan' && (await landed()).marked, 8000)
      const tab = await activeTab()
      const l = await landed()
      if (tab !== 'probechan') fail(`${how}: the line's own tab should open, the panel is on "${tab}"`)
      if (!l.found || l.rows < 50) fail(`${how}: the room's chat should be drawn around the line: ${JSON.stringify(l)}`)
      if (!l.marked) fail(`${how}: the line should be marked: ${JSON.stringify(l)}`)
      if (l.bg !== 'rgb(0, 255, 255)' || l.fg !== 'rgb(0, 0, 0)') {
        fail(`${how}: the mark is the row cursor's reverse video (cyan plate, black text): ${JSON.stringify(l)}`)
      }
      if (!l.inView) fail(`${how}: the line should be scrolled INTO view, 70 lines above the tail: ${JSON.stringify(l)}`)
      if (!l.pill) fail(`${how}: the list should hold on the line (the resume pill is up): ${JSON.stringify(l)}`)
      await p.waitForTimeout(1300)
      const after = await landed()
      if (after.marked || !after.inView) fail(`${how}: the mark lets go by itself and the line stays put: ${JSON.stringify(after)}`)
      ok(`${how}: opened probechan, the line is in view in reverse video, held by the pill, and the mark let go`)
    }

    // ── 1. a click ──────────────────────────────────────────────────────────
    // on the empty right end of the line: the name, the @name, a link and the hover ⧉ are their own click
    const clickRowGap = async () => {
      const row = await p.waitForSelector('#hs-mc-messages > .hs-mc-msg', { timeout: 5000 })
      const box = await row.boundingBox()
      if (!box) fail('the mention row has no box to click')
      await p.mouse.click(box.x + box.width - GAP, box.y + box.height / 2)
    }
    await goMentions()
    await clickRowGap()
    await expectJump('a click on the mention')

    // ── 2. Enter in row mode ────────────────────────────────────────────────
    await goMentions()
    await p.keyboard.press('Alt+r')
    await until(p, async () => (await p.evaluate(() => document.querySelectorAll('.hs-mc-row-cursor').length)) === 1, 5000)
    const hint = await p.evaluate(() => document.querySelector('.hs-mc-tabmode-hint')?.textContent || '')
    if (!/enter go to line/.test(hint)) fail(`on the mentions tab the mode line should say what enter does: "${hint}"`)
    await p.keyboard.press('Enter')
    await expectJump(`enter in row mode ("${hint.trim()}")`)

    // ── 3. the row menu ─────────────────────────────────────────────────────
    await goMentions()
    {
      const row = await p.waitForSelector('#hs-mc-messages > .hs-mc-msg', { timeout: 5000 })
      const box = await row.boundingBox()
      if (!box) fail('the mention row has no box to click')
      await p.mouse.click(box.x + box.width - GAP, box.y + box.height / 2, { button: 'right' })
    }
    await p.waitForSelector('#hs-mc-msg-ctx', { timeout: 5000 })
    const first = await p.evaluate(
      () => (document.querySelector('#hs-mc-msg-ctx [role="menuitem"] .hs-mc-em-label') as HTMLElement | null)?.textContent || '',
    )
    if (first !== 'go to line') fail(`the row menu should lead with "go to line", it leads with "${first}"`)
    await p.click('#hs-mc-msg-ctx [role="menuitem"]')
    await expectJump('"go to line" in the row menu')
  } finally {
    irc.stop()
    await closeContext(c, 'mention-jump', prof)
    rmSync(prof, { recursive: true, force: true })
  }
}
