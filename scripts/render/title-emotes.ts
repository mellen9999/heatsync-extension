/**
 * The checks of "a went-live row draws its title with the streamer's own emotes": a followed channel with no tab
 * goes live, its title carries words from that streamer's set, from the open tab's set, from a sub-tier set and a
 * plain word. One body for both browsers: the chromium run (render-title-emotes.ts) and the firefox run
 * (render-title-emotes-firefox.ts) each hand it their driver.
 *
 *   a. the streamer's own emote is a picture in the row's title, the words around it stay words
 *   b. an emote that only the OPEN tab's room has stays its word: the room is the row's channel, never the tab
 *   c. a sub-tier emote of the streamer stays its word: a title carries no platform tag
 *   d. a second streamer's row draws that streamer's picture for the same word: one room per row
 *   e. the picture is the chat's own emote size
 */
export type TitleDriver = {
  /** run `fn(arg)` in the tab with the panel */
  evaluate: <T>(fn: (arg?: any) => T, arg?: unknown) => Promise<T>
  wait: (ms: number) => Promise<void>
  /** the background hands the page a followed channel's go-live, as the server's frame does */
  goLive: (ch: string, title: string, game: string) => Promise<unknown>
  /** one chat line of the open tab's room, to its tab */
  line: (text: string) => void
  check: (cond: boolean, msg: string) => void
  /** the open tab's channel */
  home: string
  /** the two followed streamers (no tab) and the picture each one's TitlePog has */
  streamers: [string, string]
}

type Seen = { found: boolean; imgs: { alt: string; src: string; h: number }[]; text: string; html: string }

export async function titleEmoteChecks(d: TitleDriver) {
  const [x, y] = d.streamers
  const rowOf = (ch: string) =>
    d.evaluate((ch: string): Seen => {
      const rows = [...document.querySelectorAll('#hs-mc-messages .hs-mc-stream-event.event-online')] as HTMLElement[]
      const row = rows.find((r) => (r.dataset.hsEvtChannel || r.querySelector('.hs-evt-user')?.textContent || '').toLowerCase() === ch)
      const t = row?.querySelector('.hs-evt-title') as HTMLElement | null
      return {
        found: !!t,
        imgs: [...(t?.querySelectorAll('img.hs-mc-emote') || [])].map((i) => ({
          alt: (i as HTMLImageElement).alt,
          src: (i as HTMLImageElement).src,
          h: Math.round(i.getBoundingClientRect().height),
        })),
        text: t?.textContent || '',
        html: t?.innerHTML || '',
      }
    }, ch)
  const until = async (f: () => Promise<boolean>, ms = 25_000) => {
    for (let w = 0; w < ms && !(await f()); w += 300) await d.wait(300)
    return f()
  }

  // a chat line of the open tab's room draws its own emote: the size the title's must match
  d.line('OpenPog')
  await until(() => d.evaluate(() => !!document.querySelector('#hs-mc-messages .hs-mc-msg img.hs-mc-emote')))
  const chatH = await d.evaluate(() => Math.round(document.querySelector('#hs-mc-messages .hs-mc-msg img.hs-mc-emote')?.getBoundingClientRect().height || 0))
  d.check(chatH > 0, `a chat emote drew in the open tab (${chatH}px)`)

  await d.goLive(x, 'hello TitlePog OpenPog SubWord fin', 'Chess')
  d.check(await until(async () => (await rowOf(x)).found), 'a followed streamer with no tab got a went-live row with a title')
  d.check(
    await until(async () => (await rowOf(x)).imgs.some((i) => i.src.includes(`/${x}-pog/`))),
    "a. the streamer's own emote is a picture once its set lands",
  )
  const rx = await rowOf(x)
  console.log(`  ${JSON.stringify({ ...rx, html: rx.html.slice(0, 400) })}`)
  d.check(rx.imgs.length === 1, `a. exactly one picture in the title (got ${rx.imgs.length})`)
  d.check(/hello\s/.test(rx.text) && /\sfin/.test(rx.text), `a. the words around it stay words (${JSON.stringify(rx.text)})`)
  d.check(/OpenPog/.test(rx.text), "b. the open tab's own emote stays a word in another streamer's row")
  d.check(/SubWord/.test(rx.text), 'c. a sub-tier emote stays its word')
  d.check(rx.imgs[0]?.h === chatH, `e. the picture is the chat's size (${rx.imgs[0]?.h}px, chat ${chatH}px)`)

  await d.goLive(y, 'TitlePog again', 'Doom')
  d.check(await until(async () => (await rowOf(y)).imgs.length === 1), 'd. the second streamer drew its own picture')
  const ry = await rowOf(y)
  d.check(ry.imgs[0]?.src.includes(`/${y}-pog/`) === true, `d. it is that streamer's picture, not the first one's (${ry.imgs[0]?.src})`)
  const again = await rowOf(x)
  d.check(again.imgs[0]?.src.includes(`/${x}-pog/`) === true, "d. the first row kept its streamer's picture")
}
