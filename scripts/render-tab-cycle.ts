/**
 * Tab cycles through emote candidates, from a real keyboard, in the panel composer:
 * a prefix that matches three emotes, Tab x3 gives three different ones in order,
 * Shift+Tab walks back. Twice: on heatsync's own files, and on 7tv-shaped ones (the box draws a
 * 7tv avif as its webp twin, and a chip drawn from the raw url read as a different picture, so the
 * box redrew it and the cycle lost its place: Tab once, then nothing). And `Base0` + Tab where Base is only in the
 * catalog (nothing held): the overlay shorthand completes, stacked on the chip before it, and Tab stays in the box
 * (it used to say "no match" and do nothing).
 */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
const E = (n: string) => `https://cdn.heatsync.org/emote/${n}.png`
const E7 = (n: string) => `https://cdn.7tv.app/emote/${n}/1x.avif`
const NAMES = ['Zork1', 'Zork2', 'Zork3', 'Zork4']
const NAMES7 = ['Zap1', 'Zap2', 'Zap3']
const NAMES0 = ['test', 'test0', 'test1', 'testing']
const CATALOG = [
  { name: 'Qux', url: 'https://cdn.7tv.app/emote/QUXID/1x.webp', provider: '7tv', id: 'QUXID', animated: false },
  // really named with a 0 and zero-width (7tv has a `test0` like it); no `Wob` anywhere
  { name: 'Wob0', url: 'https://cdn.7tv.app/emote/WOBID/1x.webp', provider: '7tv', id: 'WOBID', animated: false, zeroWidth: true },
  { name: 'Wob0x', url: 'https://cdn.7tv.app/emote/WOBXID/1x.webp', provider: '7tv', id: 'WOBXID', animated: false },
]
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
const prof = mkTmp('hs-ext-tabcycle-')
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
  await c.route('https://cdn.heatsync.org/**', (r: any) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
  await c.route('https://cdn.7tv.app/**', (r: any) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
  await c.route('https://static-cdn.jtvnw.net/**', (r: any) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
  await c.route('https://www.twitch.tv/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: html }))
  await c.addCookies([
    { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
    { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
    { name: 'auth', value: 'harnessauth0000', domain: 'heatsync.org', path: '/', secure: true, httpOnly: true },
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
  const emotes = [
    ...NAMES.map((n) => ({ name: n, url: E(n), source: '7tv', hash: `${n}hash` })),
    ...NAMES7.map((n) => ({ name: n, url: E7(n), source: '7tv', hash: n })),
    ...NAMES0.map((n) => ({ name: n, url: E(n), source: '7tv', hash: `${n}hash` })),
  ]
  const p = await c.newPage()
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('#hs-mc-input', { timeout: 25_000 })
  await p.waitForTimeout(2500)
  await sw.evaluate(async (list: unknown[]) => {
    // @ts-ignore — service worker globals
    channelEmotesMap['twitch/probechan'] = list
    // @ts-ignore
    channelEmotesFetchedAt['twitch/probechan'] = Date.now()
    // @ts-ignore
    await bgPersistChannelEmotes('twitch/probechan')
    // @ts-ignore
    broadcastToTabs({ type: 'channel_emotes_update', channelOwner: 'probechan', platform: 'twitch', emotes: list })
  }, emotes)
  await p.waitForTimeout(1500)

  const chips = () =>
    p.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('#hs-mc-input img')].map((i) => i.dataset.emoteName))
  await p.click('#hs-mc-input')
  await p.keyboard.type('Zor', { delay: 30 })
  const seen: string[] = []
  for (let i = 0; i < 3; i++) {
    await p.keyboard.press('Tab')
    await p.waitForTimeout(250)
    seen.push((await chips()).join(','))
  }
  check(new Set(seen).size === 3 && seen.every(Boolean), `panel: three Tabs give three different emotes (got ${seen.join(' | ')})`)
  await p.keyboard.press('Shift+Tab')
  await p.waitForTimeout(250)
  const back = (await chips()).join(',')
  check(back === seen[1], `panel: Shift+Tab goes back one (got ${back}, want ${seen[1]})`)

  await p.keyboard.press('Escape')
  await p.evaluate(() => {
    const box = document.getElementById('hs-mc-input') as HTMLElement
    box.textContent = ''
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await p.keyboard.type('Zap', { delay: 30 })
  const seen7: string[] = []
  for (let i = 0; i < 3; i++) {
    await p.keyboard.press('Tab')
    await p.waitForTimeout(250)
    seen7.push((await chips()).join(','))
  }
  check(new Set(seen7).size === 3 && seen7.every(Boolean), `panel, 7tv files: three Tabs give three different emotes (got ${seen7.join(' | ')})`)

  // an emote really named `test0` is a candidate like any other: the cycle reaches it, it draws as itself, and Tab goes on
  // past it both ways (the owner's `test` → Tab … → `test0` break)
  await p.evaluate(() => {
    const box = document.getElementById('hs-mc-input') as HTMLElement
    box.textContent = ''
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await p.keyboard.type('test', { delay: 30 })
  const seen0: string[] = []
  for (let i = 0; i < 5; i++) {
    await p.keyboard.press('Tab')
    await p.waitForTimeout(300)
    seen0.push((await chips()).join(','))
  }
  check(seen0.join('|') === 'test|test0|test1|testing|test', `panel: the cycle walks test, test0, test1, testing and wraps (got ${seen0.join('|')})`)
  await p.keyboard.press('Shift+Tab')
  await p.keyboard.press('Shift+Tab')
  await p.keyboard.press('Shift+Tab')
  await p.waitForTimeout(300)
  check((await chips()).join(',') === 'test0', `panel: Shift+Tab walks back past test0 to it (got ${(await chips()).join(',')})`)
  check(await p.evaluate(() => document.activeElement?.id === 'hs-mc-input'), 'panel: focus stayed in the box through test0')
  // a held base typed with its 0 stacks on the chip before it on the first Tab (what Space does, said once)
  await p.evaluate(() => {
    const box = document.getElementById('hs-mc-input') as HTMLElement
    box.textContent = ''
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await p.keyboard.type('Zork1', { delay: 30 })
  await p.keyboard.press('Tab')
  await p.waitForTimeout(250)
  await p.keyboard.type('Zork20', { delay: 30 })
  await p.keyboard.press('Tab')
  await p.waitForTimeout(500)
  const heldStack = await p.evaluate(() => [...document.querySelectorAll('#hs-mc-input .hs-input-stack img')].map((i) => (i as HTMLImageElement).dataset.emoteName))
  check(heldStack.join(',') === 'Zork1,Zork20', `panel: Zork20 + Tab stacks Zork2 on the chip before it (got ${heldStack.join(',')})`)
  await p.keyboard.press('Tab')
  await p.waitForTimeout(250)
  check(await p.evaluate(() => document.activeElement?.id === 'hs-mc-input'), 'panel: Tab after the stack stays in the box')

  // `Qux` is in nobody's set: only the catalog (the service worker's search call, answered here) has it
  await sw.evaluate((rows: { name: string }[]) => {
    // @ts-ignore — service worker globals
    const real = globalThis.fetch
    // @ts-ignore
    globalThis.fetch = (input: any, init: any) => {
      const u = String(input?.url || input)
      if (!u.includes('/api/emote-search')) return real(input, init)
      const q = (new URL(u).searchParams.get('q') || '').toLowerCase()
      const hits = rows.filter((r) => r.name.toLowerCase().includes(q))
      return Promise.resolve(new Response(JSON.stringify({ results: { '7tv': hits }, merged: hits }), { status: 200, headers: { 'content-type': 'application/json' } }))
    }
  }, CATALOG)
  await p.evaluate(() => {
    const box = document.getElementById('hs-mc-input') as HTMLElement
    box.textContent = ''
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await p.keyboard.type('Qux0', { delay: 30 })
  await p.keyboard.press('Tab')
  await p.waitForTimeout(1200)
  check((await chips()).join(',') === 'Qux0', `panel: Base0 with Base only in the catalog completes on the first Tab (got ${(await chips()).join(',')})`)
  for (let i = 0; i < 3; i++) {
    await p.keyboard.press('Tab')
    await p.waitForTimeout(250)
  }
  check(await p.evaluate(() => document.activeElement?.id === 'hs-mc-input'), 'panel: later Tabs stay in the box')
  await p.evaluate(() => {
    const box = document.getElementById('hs-mc-input') as HTMLElement
    box.textContent = ''
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await p.keyboard.type('Zork1', { delay: 30 })
  await p.keyboard.press('Tab')
  await p.waitForTimeout(250)
  await p.keyboard.type('Qux0', { delay: 30 })
  await p.keyboard.press('Tab')
  await p.waitForTimeout(1200)
  const stacked = await p.evaluate(() => [...document.querySelectorAll('#hs-mc-input .hs-input-stack img')].map((i) => (i as HTMLImageElement).dataset.emoteName))
  check(stacked.join(',') === 'Zork1,Qux0', `panel: it stacks on the chip before it (got ${stacked.join(',')})`)

  // a zero-width emote really named `Wob0` is its own pick, not a made-up overlay of a `Wob` nobody has: taken for
  // one it was never pinned, the box drew it back as text and Tab did nothing more
  await p.evaluate(() => {
    const box = document.getElementById('hs-mc-input') as HTMLElement
    box.textContent = ''
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await p.keyboard.type('Wob0', { delay: 30 })
  await p.keyboard.press('Tab')
  await p.waitForTimeout(1200)
  check((await chips()).join(',') === 'Wob0', `panel: a zero-width emote really named Wob0 completes as itself (got ${(await chips()).join(',')})`)
  await p.keyboard.press('Tab')
  await p.waitForTimeout(400)
  check((await chips()).join(',') === 'Wob0x', `panel: the next Tab goes on to the next hit (got ${(await chips()).join(',')})`)
  check(await p.evaluate(() => document.activeElement?.id === 'hs-mc-input'), 'panel: and stays in the box')
  await p.keyboard.press('Shift+Tab')
  await p.waitForTimeout(400)
  check((await chips()).join(',') === 'Wob0', `panel: Shift+Tab comes back onto it mid-cycle (got ${(await chips()).join(',')})`)
  await p.keyboard.press('Tab')
  await p.waitForTimeout(400)
  check((await chips()).join(',') === 'Wob0x', `panel: and Tab goes on again (got ${(await chips()).join(',')})`)
  await p.evaluate(() => {
    const box = document.getElementById('hs-mc-input') as HTMLElement
    box.textContent = ''
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await p.keyboard.type('Zork1', { delay: 30 })
  await p.keyboard.press('Tab')
  await p.waitForTimeout(250)
  await p.keyboard.type('Wob0', { delay: 30 })
  await p.keyboard.press('Tab')
  await p.waitForTimeout(1200)
  const ownStack = await p.evaluate(() => [...document.querySelectorAll('#hs-mc-input .hs-input-stack img')].map((i) => (i as HTMLImageElement).dataset.emoteName))
  check(ownStack.join(',') === 'Zork1,Wob0', `panel: behind a chip it stacks on it (got ${ownStack.join(',')})`)
  await p.close()
} finally {
  await c.close().catch(() => {})
  irc.close?.()
  rmSync(prof, { recursive: true, force: true })
}
if (failures.length) {
  console.log(`\n${failures.length} failed`)
  process.exit(1)
}
console.log('\nall held')
process.exit(0)
