import { errors, fail, fixtureHtml, ok, PLATFORMS, until } from './lib'

// Twitch's own page, as far as theatre cares: the player is a fixed layer that must fill the window, and
// .channel-root is twitch purple, the colour of whatever the player fails to cover.
const BODY =
  '<style>.channel-root{background:#9147ff;min-height:200vh}' +
  '.persistent-player{position:absolute;top:0;left:0;background:#000}' +
  '.persistent-player--theatre{position:fixed;right:0;z-index:3000}</style>' +
  '<div class="channel-root channel-root--live"><div class="persistent-player" style="height:100%;max-height:100vh;width:100%">' +
  '<div class="video-player"><video style="display:block;aspect-ratio:16/9;width:100%"></video></div></div></div>' +
  PLATFORMS[0].body

/** The player's box and the colour at the window's bottom edge, which is purple when the player stops short. */
const measure = (p: any) =>
  p.evaluate(() => {
    const r = document.querySelector('.persistent-player')!.getBoundingClientRect()
    return { w: Math.round(r.width), h: Math.round(r.height), vw: document.documentElement.clientWidth, vh: innerHeight, body: document.body.className }
  })

const theatre = (p: any, on: boolean) =>
  p.evaluate((on: boolean) => {
    document.querySelector('.persistent-player')!.classList.toggle('persistent-player--theatre', on)
    document.querySelector('.right-column')!.classList.toggle('right-column--theatre', on)
  }, on)

export async function twitchTheatreHiddenCheck(ctx: any) {
  // The panel hidden (the pill docked at the edge), then twitch's theatre button: in a window that is not 16:9
  // the player collapsed to its 16:9 height and the channel page's purple showed under it.
  const p = await ctx.newPage()
  p.on('pageerror', (e: unknown) => errors.push(`twitch theatre: ${String(e).slice(0, 300)}`))
  await p.route('https://www.twitch.tv/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(BODY) }))
  await p.route('https://heatsync.org/**', (r: any) => r.abort())
  // the tab-local hidden flag the \\ key writes: the panel opens collapsed
  await p.addInitScript(() => sessionStorage.setItem('hs-chat-hidden-local', '1'))
  await p.setViewportSize({ width: 1000, height: 800 })
  await p.goto('https://www.twitch.tv/probechan', { waitUntil: 'domcontentloaded' })
  if (!(await until(p, () => p.evaluate(() => document.body.classList.contains('hs-platform-twitch') && !document.body.classList.contains('hs-offline'))))) {
    fail('twitch theatre: the extension never took the channel fixture ' + JSON.stringify(await p.evaluate(() => ({ b: document.body.className, c: !!document.getElementById('hs-mc-container'), hs: [...document.body.children].map((e) => e.id || e.className).join(',') }))))
  }
  if (!(await until(p, () => p.evaluate(() => document.body.classList.contains('hs-chat-hidden'))))) fail('twitch theatre: the panel did not open hidden')
  await theatre(p, true)
  if (!(await until(p, () => p.evaluate(() => document.body.classList.contains('hs-mode-theatre'))))) fail('twitch theatre: theatre was never seen')
  await p.waitForTimeout(400)
  const t = await measure(p)
  if (t.h !== t.vh || t.w !== t.vw) fail(`twitch theatre, panel hidden: the player is ${t.w}x${t.h} in a ${t.vw}x${t.vh} window, so the page shows under it (${t.body})`)
  ok(`twitch theatre, panel hidden: the player fills the ${t.vw}x${t.vh} window`)
  await theatre(p, false)
  if (!(await until(p, () => p.evaluate(() => document.body.classList.contains('hs-mode-normal')), 1_000))) fail('twitch theatre: leaving theatre was not seen within a second, the page keeps its theatre layout')
  ok('twitch theatre, panel hidden: leaving theatre is seen at once')
  await p.close()
}
