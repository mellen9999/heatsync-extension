// dev only: your own slash commands in the built chrome ext, end to end. Settings > chat: save two commands through the
// form, the dropdown offers them after the built-ins, `/gg hello` leaves as `good game hello` on the irc wire, a missing
// word and an expansion that starts a command word send nothing and leave a ✗ row. Shots in /tmp/claude-1000/uc.
// (bun run build.js chrome --no-test first; W=340|700 bun scripts/render/user-commands.ts)
import { mkdirSync } from 'node:fs'
import { launchWithExtension } from '../lib/chromium'
import { startMockIrc } from '../lib/mock-irc'
import { mkTmp } from '../lib/tmp'
import { PLATFORMS, closeContext, fail, fixtureHtml, ok, until } from './lib'

const OUT = process.env.OUT || '/tmp/claude-1000/uc'
const W = Number(process.env.W || 340)
mkdirSync(OUT, { recursive: true })
const irc = startMockIrc()
if (!irc) fail('no openssl: the mock irc server has no cert')
const { frames } = irc!
const prof = mkTmp('hs-ext-uc-')
const c = await launchWithExtension(
  prof,
  [
    '--window-size=1900,1000',
    `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc!.port}`,
    '--ignore-certificate-errors',
    '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
  ],
  { viewport: { width: 1700, height: 900 } },
)
try {
  await c.route('https://heatsync.org/**', (r: any) => r.abort())
  await c.route(PLATFORMS[0].glob, (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(PLATFORMS[0].body) }))
  await c.addCookies([
    { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
    { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
  ])
  let sw = c.serviceWorkers()[0]
  if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const seed = await c.newPage()
  await seed.goto(`chrome-extension://${id}/popup.html`)
  await seed.evaluate(async (w: number) => {
    // @ts-ignore extension page
    await chrome.storage.local.set({
      hs_chat_width: w,
      hs_tour_seen: true,
      heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
      user_info: { username: 'probeuser' },
    })
  }, W)
  await seed.close()
  const p = await c.newPage()
  const pageErrors: string[] = []
  p.on('pageerror', (e: unknown) => pageErrors.push(String(e).slice(0, 300)))
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
  if (!(await until(p, () => frames.some((f) => f.startsWith('PASS oauth:'))))) fail('the irc connection never handshook')
  const clip = { x: 1700 - 60 - Math.max(W, 300) - 60, y: 0, width: Math.max(W, 300) + 100, height: 900 }
  const shot = async (n: string) => {
    await p.waitForTimeout(300)
    await p.screenshot({ path: `${OUT}/${W}-${n}.png`, clip })
  }

  // settings > chat: the block, empty, then filled through the form
  await p.evaluate(() => (document.querySelector('button.hs-mc-util-btn[title="settings"]') as HTMLElement).click())
  await p.waitForTimeout(600)
  await p.evaluate(() => (document.querySelector('.hs-mc-set-subtab[data-set-subtab="chat"]') as HTMLElement).click())
  await p.waitForTimeout(400)
  const block = '#hs-mc-messages .hs-mc-uc-form'
  await p.waitForSelector(block)
  await p.evaluate(() => document.querySelector('.hs-mc-uc-form')?.scrollIntoView({ block: 'center' }))
  await shot('settings-empty')
  const add = async (name: string, text: string) => {
    await p.fill(`${block} [data-uc-field="name"]`, name)
    await p.fill(`${block} [data-uc-field="text"]`, text)
    await p.press(`${block} [data-uc-field="text"]`, 'Enter')
    await p.waitForTimeout(300)
  }
  await add('gg', 'good game {1} :smile:')
  await add('ban', 'nope') // a built-in: refused, said plainly
  const taken = await p.textContent('.hs-mc-uc-err')
  if (!taken?.includes('/ban')) fail(`a built-in name was not refused plainly: ${JSON.stringify(taken)}`)
  ok(`a built-in name is refused: ${JSON.stringify(taken)}`)
  await p.fill(`${block} [data-uc-field="name"]`, 'bye-now')
  await p.fill(`${block} [data-uc-field="text"]`, '/ban someone')
  await p.press(`${block} [data-uc-field="text"]`, 'Enter')
  await p.waitForTimeout(300)
  await p.evaluate(() => document.querySelector('.hs-mc-uc-form')?.scrollIntoView({ block: 'center' }))
  await shot('settings-filled')
  const peek = await c.newPage()
  await peek.goto(`chrome-extension://${id}/popup.html`)
  const stored: Record<string, string> = await peek.evaluate(async () => {
    // @ts-ignore extension storage
    const s = await chrome.storage.local.get('hs_user_commands')
    return s.hs_user_commands
  })
  await peek.close()
  if (stored.gg !== 'good game {1} :smile:' || stored['bye-now'] !== '/ban someone') fail(`stored list is wrong: ${JSON.stringify(stored)}`)
  ok(`two commands saved on this device: ${JSON.stringify(stored)}`)

  // the composer: the dropdown, a good send, the refusals
  await p.evaluate(() => (document.querySelector('button.hs-mc-util-btn[title="settings"]') as HTMLElement).click())
  await p.waitForTimeout(400)
  await p.click('#hs-mc-input')
  await p.keyboard.type('/g')
  await p.waitForSelector('#hs-mc-slash-dropdown .hs-mc-slash-row')
  const rows: string[] = await p.evaluate(() => [...document.querySelectorAll('#hs-mc-slash-dropdown .hs-mc-slash-row')].map((r) => (r.textContent || '').trim()))
  if (!rows.some((r) => r.startsWith('/gg') && r.includes('good game'))) fail(`the dropdown does not offer /gg: ${JSON.stringify(rows)}`)
  ok(`the dropdown offers your command: ${JSON.stringify(rows)}`)
  await shot('dropdown')
  await p.keyboard.press('Escape')
  await p.fill('#hs-mc-input', '')
  const sent = async (text: string) => {
    const before = frames.filter((f) => f.startsWith('PRIVMSG')).length
    await p.click('#hs-mc-input')
    await p.keyboard.type(text)
    await p.keyboard.press('Escape')
    await p.keyboard.press('Enter')
    await p.waitForTimeout(900)
    return frames.filter((f) => f.startsWith('PRIVMSG')).slice(before)
  }
  const good = await sent('/gg hello')
  if (good.join() !== 'PRIVMSG #probechan :good game hello 😄') fail(`the expansion did not go out as text: ${JSON.stringify(good)}`)
  ok(`/gg hello left as ${JSON.stringify(good[0])}`)
  const missing = await sent('/gg')
  const boxAfter = await p.evaluate(() => (document.getElementById('hs-mc-input') as any)?.value ?? document.getElementById('hs-mc-input')?.textContent)
  if (missing.length || !String(boxAfter).includes('/gg')) fail(`a missing word sent ${JSON.stringify(missing)} or ate the box (${JSON.stringify(boxAfter)})`)
  await shot('refused-missing')
  await p.fill('#hs-mc-input', '')
  const orphan = await sent('/bye-now')
  if (orphan.length) fail(`an expansion that starts a command word went out: ${JSON.stringify(orphan)}`)
  await shot('refused-command')
  const rowsText: string[] = await p.evaluate(() => [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg, #hs-mc-messages [class*="cmd"]')].map((r) => (r.textContent || '').trim().slice(0, 100)))
  ok(`refused with nothing on the wire; rows: ${JSON.stringify(rowsText.slice(-3))}`)
  if (pageErrors.length) fail(`page errors: ${JSON.stringify(pageErrors)}`)
  console.log(`\nshots: ${OUT}/${W}-*.png`)
} finally {
  await closeContext(c, 'uc', prof)
  irc!.close?.()
}
process.exit(0)
