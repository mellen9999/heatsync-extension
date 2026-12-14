import { errors, fail, fixtureHtml, ok, PLATFORMS, until } from './lib'

// Youtube's watch page as far as the dock cares: the player's wrapper chain is the one the page really has
// (#player-container-inner keeps the 16:9 box with padding-top, the player sits absolute inside it), and
// the page scrolls inside #primary-inner once our layout takes it over.
const BODY =
  '<style>body{background:#000}#masthead-container{position:fixed;top:0;left:0;width:100%;height:56px;z-index:10}' +
  'ytd-watch-flexy{display:block;margin-top:56px}#columns{display:flex;justify-content:center}' +
  '#primary{flex:1;min-width:0;padding:0 8px}#secondary{width:400px;flex:none;padding:0 8px}' +
  '#player-container-inner{position:relative;padding-top:56.25%}' +
  '#player-container{position:absolute;top:0;right:0;bottom:0;left:0}' +
  '#movie_player,ytd-player{display:block;width:100%;height:100%}</style>' +
  '<div id="masthead-container"></div>' +
  '<ytd-watch-flexy is-two-columns_ default-layout><div id="columns"><div id="primary"><div id="primary-inner">' +
  '<div id="player"><div id="player-container-outer"><div id="player-container-inner"><div id="player-container">' +
  '<ytd-player id="ytd-player"><div id="movie_player"><video style="width:100%;height:100%"></video></div></ytd-player>' +
  '</div></div></div></div><div id="below"><h1>a live stream</h1></div></div></div>' +
  '<div id="secondary"><div id="secondary-inner"></div></div></div></ytd-watch-flexy>' +
  PLATFORMS[2].body

const box = (p: any) =>
  p.evaluate(() => {
    const r = (el: Element | null) => {
      const b = el?.getBoundingClientRect()
      return b ? { l: Math.round(b.left), t: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) } : null
    }
    const pi = document.getElementById('primary-inner') as HTMLElement
    return {
      mp: r(document.getElementById('movie_player')),
      pi: { cw: pi.clientWidth, ch: pi.clientHeight, sw: pi.scrollWidth, sh: pi.scrollHeight },
      sized: document.querySelectorAll('[data-_hs-c-yt-sized]').length,
      inlineW: (document.getElementById('player-container') as HTMLElement).style.width,
      body: document.body.className,
    }
  })

export async function youtubeDockFitCheck(ctx: any) {
  const p = await ctx.newPage()
  p.on('pageerror', (e: unknown) => errors.push(`youtube dock fit: ${String(e).slice(0, 300)}`))
  await p.route('https://www.youtube.com/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(BODY) }))
  await p.route('https://heatsync.org/**', (r: any) => r.abort())
  await p.setViewportSize({ width: 1280, height: 720 })
  await p.goto('https://www.youtube.com/watch?v=RENDERLIVEXX', { waitUntil: 'domcontentloaded' })
  const flexy = (set: Record<string, boolean>) =>
    p.evaluate((set: Record<string, boolean>) => {
      const f = document.querySelector('ytd-watch-flexy')!
      for (const [k, on] of Object.entries(set)) f.toggleAttribute(k, on)
    }, set)
  const sized = () => until(p, () => p.evaluate(() => document.body.classList.contains('hs-chat-right') && !!document.querySelector('[data-_hs-c-yt-sized]')))
  if (!(await sized())) fail('youtube dock fit: the player never took the dock ' + JSON.stringify(await box(p)))
  await p.waitForTimeout(800)

  // default view, chat right: the player is a 16:9 box inside the column, and the column has nothing to scroll
  const d = await box(p)
  if (d.pi.sh > d.pi.ch + 1 || d.pi.sw > d.pi.cw + 1)
    fail(`youtube dock fit: the column scrolls (${d.pi.sw}x${d.pi.sh} in ${d.pi.cw}x${d.pi.ch}): the wheel over the video moves it out of sight and its scrollbar crops it ${JSON.stringify(d)}`)
  if (!d.mp || d.mp.l < 0 || d.mp.l + d.mp.w > d.pi.cw + 1)
    fail(`youtube dock fit: the player sticks out of its column (${JSON.stringify(d.mp)} in ${d.pi.cw}px)`)
  ok(`youtube dock fit: the player is ${d.mp.w}x${d.mp.h} inside a column with nothing to scroll`)

  // fullscreen: the page owns the whole screen, our sizes come off the player and go back when it ends
  await flexy({ fullscreen: true })
  if (!(await until(p, () => p.evaluate(() => !document.querySelector('[data-_hs-c-yt-sized]')), 3_000)))
    fail(`youtube dock fit: the player keeps our size in fullscreen ${JSON.stringify(await box(p))}`)
  const f = await box(p)
  if (f.inlineW) fail(`youtube dock fit: the player wrapper keeps width ${f.inlineW} in fullscreen`)
  ok('youtube dock fit: fullscreen leaves the player to youtube')
  await flexy({ fullscreen: false })
  if (!(await sized())) fail('youtube dock fit: the player did not take the dock again after fullscreen ' + JSON.stringify(await box(p)))
  ok('youtube dock fit: leaving fullscreen puts the dock back')
  await p.close()

  // chat on top: the panel pushes youtube's bar down under itself, so the player is sized below the bar too
  // and ends at the window's bottom edge, not a bar past it
  const sw = ctx.serviceWorkers()[0]
  const id = sw?.url().match(/chrome-extension:\/\/([a-p]+)\//)?.[1]
  if (!id) fail('youtube dock fit: could not resolve the extension id')
  const seed = await ctx.newPage()
  await seed.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
  await seed.evaluate(async () => {
    // @ts-ignore — extension page
    const cur = (await chrome.storage.sync.get('ui_settings')).ui_settings || {}
    // @ts-ignore
    await chrome.storage.sync.set({ ui_settings: { ...cur, chatPosition: 'top' } })
  })
  await seed.close()
  const t = await ctx.newPage()
  t.on('pageerror', (e: unknown) => errors.push(`youtube dock fit: ${String(e).slice(0, 300)}`))
  await t.route('https://www.youtube.com/**', (r: any) => r.fulfill({ status: 200, contentType: 'text/html', body: fixtureHtml(BODY) }))
  await t.route('https://heatsync.org/**', (r: any) => r.abort())
  await t.setViewportSize({ width: 1280, height: 720 })
  await t.goto('https://www.youtube.com/watch?v=RENDERLIVEXX', { waitUntil: 'domcontentloaded' })
  if (!(await until(t, () => t.evaluate(() => document.body.classList.contains('hs-chat-top') && !!document.querySelector('[data-_hs-c-yt-sized]')))))
    fail('youtube dock fit: the top dock never took ' + JSON.stringify(await box(t)))
  await t.waitForTimeout(1500)
  const top = await box(t)
  if (!top.mp || top.mp.t + top.mp.h > 720 + 1) fail(`youtube dock fit, chat on top: the player runs past the window's bottom edge (${JSON.stringify(top.mp)} in 720px)`)
  ok(`youtube dock fit, chat on top: the player ends inside the window (${top.mp.t + top.mp.h} of 720)`)
  await t.close()
  // back to the default dock for whatever runs next
  const back = await ctx.newPage()
  await back.goto(`chrome-extension://${id}/popup.html`, { waitUntil: 'load' })
  await back.evaluate(async () => {
    // @ts-ignore — extension page
    const cur = (await chrome.storage.sync.get('ui_settings')).ui_settings || {}
    // @ts-ignore
    await chrome.storage.sync.set({ ui_settings: { ...cur, chatPosition: 'right' } })
  })
  await back.close()
}
