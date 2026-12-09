/**
 * One clock for every copy of an animated emote, in a real browser, against the BUILT extension
 * (twitch is never contacted: raw lines come over a local wss mock, every picture is a local stand-in).
 *
 *   bun run build.js chrome --minify && bun scripts/render-emote-clock.ts
 *
 * 2026-11-28, nl_kripp, `IHaveAHotdog`: copies played out of step. The shared clock is the sprite
 * (emote-sprite.js); a row only gets one when the idle gate is asked about it, and the gate was asked on
 * a scroll and nothing else. Neither case below scrolls anything:
 *
 *   a. a pane that does not overflow: every copy (one per line, three in one line, a big line, a copy
 *      that lands seconds later) is a sprite on the same frame at the same instant, sampled while it plays
 *   b. the word arrives as plain text and the room's set lands after: the rows are rebuilt IN PLACE,
 *      inside rows the gate already holds, and every copy is still a sprite on that same frame
 *   c. no copy is left on a raw <img> beside the strips
 *   d. 2026-12-08, mellen, `YeppersRapThis`: an emote whose record carries NO animated flag (your own
 *      inventory, a sender's pick, a kick emote) was never stamped animated, so the gate never took it:
 *      two copies played as raw <img> on the browser's own clock, out of step. The file is what knows
 *      whether it moves, so such a copy is measured (one decode per picture) and, if it moves, joins
 *      the strip; a still is told no once and never asked again.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchWithExtension } from './lib/chromium'
import { startMockIrc } from './lib/mock-irc'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
// four 16x16 frames, 250ms each: the strip the sprite rung plays
const GIF = Buffer.from(
  'R0lGODlhEAAQAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAGQAAACwAAAAAEAAQAAAIHQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFgQEBACH5BAEZAAEALAAAAAAQABAAgQD/AAAAAAAAAAAAAAgdAAEIHEiwoMGDCBMqXMiwocOHECNKnEixosWBAQEAIfkEARkAAQAsAAAAABAAEACBAAD/AAAAAAAAAAAACB0AAQgcSLCgwYMIEypcyLChw4cQI0qcSLGixYEBAQAh+QQBGQABACwAAAAAEAAQAIH//wAAAAAAAAAAAAAIHQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFgQEBADs=',
  'base64',
)
// the same four frames at 100 / 300 / 100 / 300ms: a file whose frames are not evenly held (8 of the 21
// animated emotes measured on prod are like it), so the strip is resampled and its period is the file's loop
const VAR_DELAYS_CS = [10, 30, 10, 30]
const VAR_GIF = Buffer.from(GIF)
for (let i = 0, f = 0; i + 5 < VAR_GIF.length && f < VAR_DELAYS_CS.length; i++) {
  if (VAR_GIF[i] === 0x21 && VAR_GIF[i + 1] === 0xf9 && VAR_GIF[i + 2] === 0x04) {
    VAR_GIF.writeUInt16LE(VAR_DELAYS_CS[f++], i + 4)
  }
}
const CORS = { 'access-control-allow-origin': '*' }
const html =
  '<!doctype html><html><head><title>fixture</title></head><body style="margin:0"><div id="host-content" style="height:100vh">host page</div><div class="right-column right-column--beside" id="rcol"></div></body></html>'
const E = (id: string, rung = '1x') => `https://cdn.7tv.app/emote/${id}/${rung}.webp`

const failures: string[] = []
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) failures.push(msg)
}
async function until(p: any, f: () => Promise<boolean>, ms = 20_000) {
  for (let w = 0; w < ms; w += 300) {
    if (await f()) return true
    await p.waitForTimeout(300)
  }
  return false
}

const irc = startMockIrc()
if (!irc) {
  console.log('SKIPPED — openssl missing, no cert for the mock irc server')
  process.exit(0)
}
const prof = mkdtempSync(join(tmpdir(), 'hs-ext-clock-'))
const c = await launchWithExtension(prof, [
  '--window-size=1500,1100',
  `--host-resolver-rules=MAP irc-ws.chat.twitch.tv 127.0.0.1:${irc.port}`,
  '--ignore-certificate-errors',
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
])
const errors: string[] = []
try {
  await c.route('https://heatsync.org/**', (r: any) => r.abort())
  for (const h of ['https://api.frankerfacez.com/**', 'https://7tv.io/**', 'https://api.7tv.app/**', 'https://api.betterttv.net/**'])
    await c.route(h, (r: any) => r.abort())
  await c.route('https://cdn.7tv.app/**', (r: any) => {
    const u = r.request().url()
    if (u.includes('/SPINVAR')) return r.fulfill({ status: 200, contentType: 'image/gif', body: VAR_GIF, headers: CORS })
    if (u.includes('/SPIN')) return r.fulfill({ status: 200, contentType: 'image/gif', body: GIF, headers: CORS })
    return r.fulfill({ status: 200, contentType: 'image/png', body: PNG, headers: CORS })
  })
  await c.route('https://www.twitch.tv/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: html }))
  await c.addCookies([
    { name: 'auth-token', value: 'harnesstoken0000', domain: '.twitch.tv', path: '/', secure: true },
    { name: 'login', value: 'probeuser', domain: '.twitch.tv', path: '/', secure: true },
  ])
  let sw = c.serviceWorkers()[0]
  if (!sw) sw = await c.waitForEvent('serviceworker', { timeout: 20_000 })
  const id = sw.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  const store = await c.newPage()
  await store.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
  await store.evaluate(async () => {
    // @ts-ignore — extension page
    await chrome.storage.local.set({
      heatsync_multichat: { channels: [{ id: 'probechan', twitch: 'probechan', kick: '', youtube: '' }] },
      user_info: { username: 'probeuser' },
      global_emotes: [],
    })
  })
  const SPIN = { name: 'Spin', url: E('SPIN01'), source: '7tv', hash: 'spin', animated: true }
  const SPIN2 = { name: 'Spin2', url: E('SPIN02'), source: '7tv', hash: 'spin2', animated: true }
  const seedRoom = (emotes: unknown[], tell: boolean) =>
    sw.evaluate(async ([emotes, tell]: [unknown[], boolean]) => {
      // @ts-ignore — service worker globals
      channelEmotesMap['twitch/probechan'] = emotes
      // @ts-ignore
      channelEmotesFetchedAt['twitch/probechan'] = Date.now()
      // @ts-ignore
      await bgPersistChannelEmotes('twitch/probechan')
      // @ts-ignore
      if (tell) broadcastToTabs({ type: 'channel_emotes_update', channelOwner: 'probechan', platform: 'twitch', emotes })
    }, [emotes, tell] as [unknown[], boolean])
  await seedRoom([SPIN], false)
  // your own set: the server's rows carry no animated flag, so these are pictures of unknown motion
  const seedInventory = (rows: unknown[]) =>
    sw.evaluate((rows: unknown[]) => {
      // @ts-ignore — service worker globals
      broadcastToTabs({ type: 'inventory_update', emotes: rows })
    }, rows)
  const mine = (name: string, id: string, slot: number) => ({ name, url: E(id), hash: `own-${id}`, slot, source: '7tv' })
  const asked = new Map<string, number>()
  c.on('request', (r: any) => {
    const m = r.url().match(/\/emote\/([A-Z0-9]+)\//)
    if (m) asked.set(m[1], (asked.get(m[1]) || 0) + 1)
  })

  const p = await c.newPage()
  p.on('pageerror', (e: unknown) => errors.push(String(e).slice(0, 300)))
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('#hs-mc-messages', { timeout: 30_000 })
  await until(p, async () => irc.frames.some((f) => f.startsWith('JOIN')))
  // every provider fetch is refused, so the background settles on an empty set: hand it the room again
  await p.waitForTimeout(2500)
  await seedRoom([SPIN], true)
  await p.waitForTimeout(1500)

  let n = 0
  const line = (who: string, text: string) =>
    irc.push(
      `@badges=;color=#00FF00;display-name=${who};id=${who}-${++n};room-id=1;tmi-sent-ts=${Date.now()};user-id=${100 + n} :${who.toLowerCase()}!${who.toLowerCase()}@${who.toLowerCase()}.tmi.twitch.tv PRIVMSG #probechan :${text}\r\n`,
    )

  // every copy of the emote in the pane: is it a strip, and which frame is it on right now
  const copies = (name = '') =>
    p.evaluate((name: string) => {
      const msgs = document.querySelector('#hs-mc-messages') as HTMLElement
      const out: { sprite: boolean; frame: number; st?: string }[] = []
      // by word when given (a copy of unknown motion is not stamped animated), else every stamped copy
      const sel = name ? `.hs-mc-emote-wrapper[data-emote-name="${name}"]` : '.hs-mc-emote-wrapper[data-animated="1"]'
      for (const wrap of msgs.querySelectorAll(sel)) {
        const i = wrap.querySelector('.hs-sprite > i') as HTMLElement | null
        if (!i) {
          out.push({ sprite: false, frame: -1 })
          continue
        }
        const cols = +i.style.getPropertyValue('--hs-sp-cols')
        const tx = new DOMMatrixReadOnly(getComputedStyle(i).transform === 'none' ? undefined : getComputedStyle(i).transform).m41
        out.push({ sprite: true, frame: Math.round((-tx / i.offsetWidth) * cols), st: i.getAnimations().map((a) => `${a.playState}${a.pending ? '/pending' : ''}@${a.currentTime === null ? 'null' : Math.round(Number(a.currentTime))}d${Math.round(Number((a.effect as any).getTiming().delay))}`).join('+') })
      }
      return { out, overflowing: msgs.scrollHeight > msgs.clientHeight + 1 }
    }, name)
  const settled = (want: number, name = '') =>
    until(
      p,
      async () => {
        const r = await copies(name)
        return r.out.length === want && r.out.every((x) => x.sprite)
      },
      25_000,
    )
  const sampleSameFrame = async (what: string, want: number, name = '') => {
    const seen = new Set<number>()
    let same = 0
    const SAMPLES = 20
    for (let k = 0; k < SAMPLES; k++) {
      const r = await copies(name)
      const frames = new Set(r.out.map((x) => x.frame))
      seen.add(r.out[0]?.frame ?? -1)
      if (r.out.length === want && frames.size === 1 && r.out.every((x) => x.sprite)) same++
      else console.log(`  ${what} sample ${k} (${Date.now() % 100000}): frames ${r.out.map((x) => (x.sprite ? `${x.frame}[${x.st}]` : 'raw')).join(' ')}`)
      await p.waitForTimeout(110)
    }
    check(same === SAMPLES, `${what}: all ${want} copies are strips on the same frame at the same instant (${same} of ${SAMPLES} samples)`)
    check(seen.size >= 3, `${what}: and the frame moves: ${seen.size} different frames over ${SAMPLES} samples`)
  }

  // a. a pane that never scrolls
  line('Alice', 'Spin')
  line('Bob', 'hi Spin')
  line('Carol', 'Spin Spin Spin')
  await p.waitForTimeout(1200)
  line('Dave', 'lol Spin')
  const early = await copies()
  check(!early.overflowing, 'a. the pane does not overflow, so nothing scrolls (the case that used to leave every copy raw)')
  check(await settled(6), `a. every copy of the emote is playing a strip with no scroll at all (${JSON.stringify((await copies()).out.map((x) => x.sprite))})`)
  await sampleSameFrame('a', 6)
  // a copy that lands seconds after the rest
  await p.waitForTimeout(2500)
  line('Erin', 'Spin Spin')
  check(await settled(8), 'a. a copy that lands seconds later joins the strips too')
  await sampleSameFrame('a (late)', 8)

  // b. an emote reaches the rows after they were drawn: they are rebuilt IN PLACE, inside rows the gate
  // already holds (the sender's set arriving, the room's set changing)
  line('Frank', 'Spin2 lol Spin2')
  line('Gina', 'Spin2')
  await p.waitForTimeout(1500)
  check((await copies()).out.length === 8, 'b. before its set lands the new word is plain text (8 copies of the old emote only)')
  await seedRoom([SPIN, SPIN2], true)
  check(await settled(11), `b. the set lands and the rebuilt copies are strips (${JSON.stringify((await copies()).out.map((x) => x.sprite))})`)
  await sampleSameFrame('b', 11)

  // c. nothing is left raw beside the strips
  const last = await copies()
  check(last.out.every((x) => x.sprite), 'c. no copy is a raw <img> beside the strips')

  // d. a picture whose record says nothing about motion: your own set (the server's rows have no flag),
  // a sender's pick, a kick emote. It is not in any pool, so nothing taught the by-picture memory either.
  await seedInventory([mine('Mine', 'SPIN03', 1), mine('Rock', 'STILL01', 2), mine('Vary', 'SPINVAR01', 3)])
  await p.waitForTimeout(1500)
  line('Probeuser', 'Mine')
  line('Probeuser', 'hi Mine Mine')
  line('Probeuser', 'Rock Rock Rock')
  await p.waitForTimeout(1200)
  check((await copies('Mine')).out.length === 3, `d. your own word draws (3 copies of Mine: ${JSON.stringify((await copies('Mine')).out.length)})`)
  check(await settled(3, 'Mine'), `d. copies of an emote with no animated flag are strips, not raw <img> (${JSON.stringify((await copies('Mine')).out.map((x) => x.sprite))})`)
  await sampleSameFrame('d (unflagged)', 3, 'Mine')
  // a copy that lands seconds later joins too
  await p.waitForTimeout(2500)
  line('Probeuser', 'Mine')
  check(await settled(4, 'Mine'), 'd. a late unflagged copy joins the strips')
  await sampleSameFrame('d (unflagged, late)', 4, 'Mine')
  // frames held for different lengths: still one strip on one frame, and its period is the file's loop
  line('Probeuser', 'Vary hi Vary')
  line('Probeuser', 'Vary')
  check(await settled(3, 'Vary'), `d. copies of an unflagged emote with uneven frame delays are strips (${JSON.stringify((await copies('Vary')).out.map((x) => x.sprite))})`)
  await sampleSameFrame('d (uneven delays)', 3, 'Vary')
  const periods = await p.evaluate(() =>
    [...document.querySelectorAll('#hs-mc-messages .hs-mc-emote-wrapper[data-emote-name="Vary"] .hs-sprite > i')].map((i) =>
      parseFloat((i as HTMLElement).style.getPropertyValue('--hs-sp-dur')),
    ),
  )
  const loop = VAR_DELAYS_CS.reduce((a, b) => a + b, 0) * 10
  check(periods.length === 3 && periods.every((x) => x === loop), `d. the strip's period is the file's loop: ${loop}ms (got ${JSON.stringify(periods)})`)
  // a still is measured once and told no: it stays a plain <img>, and 3 rows did not ask 3 times
  const rock = (await copies('Rock')).out
  check(rock.length === 3 && rock.every((x) => !x.sprite), `d. an unflagged still stays a plain <img> (${JSON.stringify(rock.map((x) => x.sprite))})`)
  check((asked.get('STILL01') || 0) <= 3, `d. a still is asked about once per picture, not per row (${asked.get('STILL01')} requests for 3 copies)`)
  check(errors.length === 0, `no page errors (${errors.join(' | ')})`)
} finally {
  try {
    await Promise.race([c.close(), new Promise((r) => setTimeout(r, 8000))])
  } catch (_) {}
  irc.stop()
  rmSync(prof, { recursive: true, force: true })
}
if (failures.length) {
  console.error(`\n✗ ${failures.length} emote clock check(s) failed`)
  process.exit(1)
}
console.log('\n✓ emote clock checks passed')
process.exit(0)
