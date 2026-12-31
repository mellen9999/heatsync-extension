/**
 * The `:` list finds what heatsync's emote search knows, in the real panel composer: typing ":desert" with a real
 * keyboard lists what the room holds at once (nothing waits on the network), the search joins the END of the list
 * when its (slow) answer lands with the pick where it was, and it is asked once, after typing rests, never per key.
 * Enter on a row that only the catalog has puts it in the box as a picture. The search is answered by the page's
 * service worker from the route's real answer for "desert" (tests/fixtures/emote-search-desert.json).
 */
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'
import { mkTmp } from './lib/tmp'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
const ANSWER = JSON.parse(readFileSync(join(import.meta.dir, '..', 'tests', 'fixtures', 'emote-search-desert.json'), 'utf8'))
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
const prof = mkTmp('hs-ext-colon-catalog-')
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
  for (const h of ['https://cdn.heatsync.org/**', 'https://cdn.7tv.app/**', 'https://cdn.frankerfacez.com/**', 'https://static-cdn.jtvnw.net/**'])
    await c.route(h, (r: any) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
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
  const emotes = [{ name: 'DesertEagle', url: 'https://cdn.heatsync.org/emote/DesertEagle.png', source: '7tv', hash: 'DesertEaglehash' }]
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

  // the search is the route's real answer, 700ms late; every ask is written down
  await sw.evaluate((answer: any) => {
    // @ts-ignore — service worker globals
    globalThis.__asks = []
    // @ts-ignore
    const real = globalThis.fetch
    // @ts-ignore
    globalThis.fetch = (input: any, init: any) => {
      const u = String(input?.url || input)
      if (!u.includes('/api/emote-search')) return real(input, init)
      const sp = new URL(u).searchParams
      const ps = (sp.get('p') || '').split(',')
      // @ts-ignore
      globalThis.__asks.push(`${sp.get('q')}|${sp.get('p')}`)
      const results: any = {}
      for (const k of ps) results[k] = answer.results[k] || []
      const merged = answer.merged.filter((e: any) => ps.includes(e.provider))
      return new Promise((res) =>
        setTimeout(
          () => res(new Response(JSON.stringify({ results, merged }), { status: 200, headers: { 'content-type': 'application/json' } })),
          700,
        ),
      )
    }
  }, ANSWER)
  const asks = (): Promise<string[]> => sw.evaluate(() => (globalThis as any).__asks.slice())
  const list = () =>
    p.evaluate(() => {
      const dd = document.getElementById('hs-mc-emoji-dropdown') as HTMLElement | null
      const rows = [...(dd?.querySelectorAll('.hs-mc-emoji-row') || [])]
      return {
        shown: !!dd && dd.style.display !== 'none' && rows.length > 0,
        names: rows.map((r) => r.querySelector('.hs-mc-emoji-name')?.textContent || ''),
        sel: rows.findIndex((r) => r.classList.contains('selected')),
      }
    })

  await p.click('#hs-mc-input')
  // keys 30ms apart: a word is never asked while it is typed
  await p.keyboard.type(':desert', { delay: 30 })
  await p.waitForTimeout(150)
  const early = await list()
  check(early.shown && early.names.includes('DesertEagle'), `local rows at once, before the search answers (got ${early.names.join(' ')})`)
  check(!early.names.includes('DesertBeagle'), 'no catalog row yet: nothing waited on the network')
  check(early.names.includes(':desert:') && !early.names.some((n) => n.includes('::')), `an emoji row reads :desert: once, single colons (got ${early.names.join(' ')})`)
  await p.keyboard.press('ArrowDown')
  const moved = await list()
  const under = moved.names[moved.sel]
  await p.waitForTimeout(1200)
  const late = await list()
  check(late.names.includes('DesertBeagle') && late.names.includes('desert'), `the search's rows joined (ffz DesertBeagle, 7tv desert): ${late.names.slice(0, 40).join(' ')}`)
  check(late.names.slice(0, early.names.length).join('|') === early.names.join('|'), 'every row that was there stayed where it was; the catalog came after')
  check(late.names[late.sel] === under, `the highlighted row did not move (${under})`)
  const sent = await asks()
  check(sent.length === 2 && sent.every((a) => a.startsWith('desert|')), `asked once after the rest, one request for the catalog, one for heatsync's uploads, never per key (got ${sent.join(', ')})`)
  // pick a row only the catalog holds
  const at = late.names.indexOf('DesertBeagle')
  for (let i = late.sel; i < at; i++) await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(400)
  const chip = await p.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('#hs-mc-input img')].map((i) => i.dataset.emoteName))
  check(chip.join(',') === 'DesertBeagle', `Enter on a catalog row puts it in the box as a picture (got ${chip.join(',')})`)
  check(await p.evaluate(() => document.activeElement?.id === 'hs-mc-input'), 'focus stayed in the box')

  // two letters stay off the network, and a word nothing here holds opens its list when the answer lands
  await p.evaluate(() => {
    const box = document.getElementById('hs-mc-input') as HTMLElement
    box.textContent = ''
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const before = (await asks()).length
  await p.keyboard.type(':de', { delay: 30 })
  await p.waitForTimeout(500)
  check((await asks()).length === before, 'two letters asked nothing')
  await p.keyboard.type('serting', { delay: 30 })
  await p.waitForTimeout(150)
  check(!(await list()).shown || !(await list()).names.includes('Deserting'), 'a word nothing here holds shows nothing while it waits')
  await p.waitForTimeout(1200)
  const only = await list()
  check(only.shown && only.names.some((n) => n.toLowerCase().includes('deserting')), `its list opened when the answer landed (got ${only.names.join(' ')})`)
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
