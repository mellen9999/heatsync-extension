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

/**
 * The @name checks of "a notice's title draws a mention like chat": the chat line and the go-live title name the same
 * chatter and wear the same colour, the title's name is cut out on black while its words stay white on the olive
 * row, a switched-to row (its game, no title) draws no mention at all.
 *
 *   f. @chatter in a chat line is a mention in the chatter's colour (the reference)
 *   g. the same @name in a go-live title is a mention in that colour, inside the black cutout; a name nobody has
 *      heard is a mention too (an @name always is), in its palette colour
 *   h. the words of the title stay white, the row stays olive, only the names are cut out
 *   i. a switched-to row with an @name in its game draws no mention (the game is plain words)
 */
export async function titleMentionChecks(d: TitleDriver & { goSwitch: (ch: string, game: string, prevGame: string) => Promise<unknown> }) {
  // fresh streamers: a row for a channel that already went live is the one the emote checks drew
  const x = `${d.streamers[0]}m`
  const y = `${d.streamers[1]}m`
  const until = async (f: () => Promise<boolean>, ms = 25_000) => {
    for (let w = 0; w < ms && !(await f()); w += 300) await d.wait(300)
    return f()
  }
  d.line('hello @chatter')
  await until(() => d.evaluate(() => !!document.querySelector('#hs-mc-messages .hs-mc-msg a.hs-mc-mention')))
  const chat = await d.evaluate(() => {
    const a = document.querySelector('#hs-mc-messages .hs-mc-msg a.hs-mc-mention') as HTMLElement | null
    return { found: !!a, colour: a ? getComputedStyle(a).color : '', cut: !!a?.closest('.hs-name-cut'), text: a?.textContent || '' }
  })
  d.check(chat.found && chat.text === '@chatter', `f. @chatter in a chat line is a mention (${JSON.stringify(chat)})`)
  d.check(chat.colour === 'rgb(0, 255, 0)', `f. in the chatter's colour (${chat.colour})`)
  d.check(!chat.cut, 'f. a plain chat line has no black cutout')

  const title = 'ft @chatter and @nobody_heard_of ok'
  await d.goLive(x, title, 'Chess')
  const rowOf = (ch: string, cls: string) =>
    d.evaluate(
      ({ ch, cls }: { ch: string; cls: string }) => {
        const rows = [...document.querySelectorAll(`#hs-mc-messages .hs-mc-stream-event.${cls}`)] as HTMLElement[]
        const row = rows.find((r) => (r.dataset.hsEvtChannel || r.querySelector('.hs-evt-user')?.textContent || '').toLowerCase() === ch)
        if (!row) return null
        const t = row.querySelector('.hs-evt-title') as HTMLElement | null
        const ms = [...row.querySelectorAll('a.hs-mc-mention')] as HTMLElement[]
        const cutEl = row.querySelector('.hs-name-cut .hs-mc-mention')?.closest('.hs-name-cut') as HTMLElement | null
        return {
          mentions: ms.map((a) => ({ text: a.textContent || '', colour: getComputedStyle(a).color, cut: !!a.closest('.hs-name-cut'), inTitle: !!a.closest('.hs-evt-title') })),
          titleText: t?.textContent || '',
          titleColour: t ? getComputedStyle(t).color : '',
          rowBg: getComputedStyle(row).backgroundColor,
          cutBg: cutEl ? getComputedStyle(cutEl).backgroundColor : '',
          cuts: row.querySelectorAll('.hs-name-cut').length,
        }
      },
      { ch, cls },
    )
  d.check(await until(async () => ((await rowOf(x, 'event-online'))?.mentions.length ?? 0) >= 2), 'g. the go-live title drew its two @names as mentions')
  const live = (await rowOf(x, 'event-online'))!
  console.log(`  ${JSON.stringify(live)}`)
  const m0 = live.mentions.find((m) => m.text === '@chatter')
  const m1 = live.mentions.find((m) => m.text === '@nobody_heard_of')
  d.check(!!m0 && m0.inTitle && m0.cut, 'g. @chatter in the title sits in the black cutout')
  d.check(m0?.colour === chat.colour, `g. and wears the colour the chat line gave it (${m0?.colour} / ${chat.colour})`)
  d.check(!!m1 && m1.cut && m1.colour !== 'rgb(255, 255, 255)', `g. an @name nobody heard is a mention too, in its palette colour (${m1?.colour})`)
  d.check(live.cutBg === 'rgb(0, 0, 0)', `g. the cutout is black (${live.cutBg})`)
  d.check(live.titleText === title, `h. the title's words are unchanged (${JSON.stringify(live.titleText)})`)
  d.check(live.titleColour === 'rgb(255, 255, 255)', `h. the title's own words stay white (${live.titleColour})`)
  d.check(live.rowBg !== 'rgba(0, 0, 0, 0)' && live.rowBg !== 'rgb(0, 0, 0)', `h. the row keeps its olive fill (${live.rowBg})`)
  d.check(live.cuts === 1 + live.mentions.length, `h. only the name and the two @names are cut out (${live.cuts})`)

  await d.goLive(y, 'plain', 'Doom')
  await d.goSwitch(y, 'Chess @chatter', 'Doom')
  d.check(await until(async () => !!(await rowOf(y, 'event-update'))), 'i. the switched-to row drew')
  const sw = (await rowOf(y, 'event-update'))!
  d.check(sw.mentions.length === 0, `i. no @name in a switched-to line is a mention (${JSON.stringify(sw.mentions)})`)
  d.check(sw.cuts === 1, `i. only the streamer's name is cut out (${sw.cuts})`)
}
