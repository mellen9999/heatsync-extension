/**
 * The checks of "the stripe alternates over the chat lines": with zebra on, the lines of a tab are gray and plain in turn,
 * whatever is mixed in (a reply, an emote-only line, your own line, a /me line, the youtube not-live row) and through
 * every way the list is drawn (live lines, a tab switched away and back, the backlog a room sends on join). One body for
 * both browsers: render-zebra-rows.ts (chromium) and render-zebra-rows-firefox.ts each hand it their driver.
 *
 *   a. live lines alternate
 *   b. the not-live row said in the middle of them, and lines of every kind after it, still alternate
 *   c. a full draw of the tab (a switch away and back) keeps them alternating
 *   d. lines that came while the tab was away alternate with the ones it showed
 *   e. lines typed in the box (your own, a /me) alternate with the rest
 *   f. lines a beat behind the newest, with the not-live row in the middle of the list
 *   h. the not-live row said under one line and under two: the line under it alternates with the one over it
 *   g. the backlog a room sends on join alternates, and so do the live lines that come after it
 * "alternate" = no two touching chat lines wear the same colour; a filled line takes no stripe and is not counted.
 */
export type ZebraDriver = {
  /** run `fn(arg)` in the tab with the panel */
  evaluate: <T>(fn: (arg?: any) => T, arg?: unknown) => Promise<T>
  wait: (ms: number) => Promise<void>
  /** one raw irc line, to the tab of the room it names */
  irc: (raw: string) => void
  /** youtube says `status` of the tab of `ch` (`not-live`, `connected`) */
  ytStatus: (ch: string, status: string) => Promise<unknown>
  /** the lines a room sends the socket that joins it, from now on (null: none) */
  backlog: (lines: string[] | null) => void
  check: (cond: boolean, msg: string) => void
  /** type `text` in the box and send it; the room's echo draws the line */
  send?: (text: string) => Promise<void>
  /** the failing of a check that has no single condition */
  note: (msg: string) => void
  /** the three channels the run saved: each has a youtube handle that is not on air; the third has never been opened, so its history is asked for fresh */
  channels: [string, string, string]
  /** the page of channel `ch` open, its panel up and its list with nothing in it */
  open: (ch: string) => Promise<void>
}

const NOW = () => Date.now()
const base = (id: string, user: string, extra = '', ago = 0) =>
  `@badges=;color=#00FF00;display-name=${user};${extra}id=${id};room-id=1;tmi-sent-ts=${NOW() - ago};user-id=${user === 'probeuser' ? 1 : 100 + user.length} :${user.toLowerCase()}!${user.toLowerCase()}@${user.toLowerCase()}.tmi.twitch.tv PRIVMSG`

/** the lines of every kind the bug report mixes: a plain line, an emote-only reply to the viewer, a plain line, the viewer's own line, a /me line */
export function mixOf(ch: string, tag: string, ago = 0): string[] {
  const id = (n: string) => `${tag}-${n}`
  return [
    `${base(id('reply'), 'ennortix', `emotes=25:0-4;reply-parent-msg-id=${id('p')};reply-parent-user-id=1;reply-parent-user-login=probeuser;reply-parent-display-name=probeuser;reply-parent-msg-body=hello\\schat;`, ago + 400)} #${ch} :Kappa\r\n`,
    `${base(id('fire'), 'ennortix', '', ago + 300)} #${ch} :and mixed with fireworks you can fly\r\n`,
    `${base(id('see'), 'probeuser', '', ago + 200)} #${ch} :i see\r\n`,
    `${base(id('me'), 'probeuser', '', ago + 100)} #${ch} :\x01ACTION test\x01\r\n`,
    `${base(id('after'), 'chatter3', '', ago)} #${ch} :one more after\r\n`,
  ]
}

export async function zebraRowChecks(d: ZebraDriver) {
  const [ch, ch2, ch3] = d.channels
  const plain = (tag: string, n: number, ago = 0) =>
    `${base(`${tag}-${n}`, 'chatter1', '', ago)} #${ch} :${tag} line ${n}\r\n`
  const rows = () =>
    d.evaluate(() => {
      const box = document.getElementById('hs-mc-messages') as HTMLElement
      return [...box.children].map((k) => {
        const e = k as HTMLElement
        return {
          kind: e.classList.contains('hs-mc-msg') ? 'M' : e.matches('.hs-mc-empty[data-hs-yt-status]') ? 'Y' : '?',
          z: e.classList.contains('hs-mc-zebra'),
          filled: e.classList.contains('hs-filled'),
          bg: getComputedStyle(e).backgroundColor,
          text: (e.textContent || '').replace(/\s+/g, ' ').slice(0, 40),
        }
      })
    })
  const lines = async () => (await rows()).filter((r) => r.kind === 'M').length
  const until = async (f: () => Promise<boolean>, ms = 20_000) => {
    for (let w = 0; w < ms && !(await f()); w += 300) await d.wait(300)
    return f()
  }
  const tab = (c: string) =>
    d.evaluate((c: string) => {
      ;(document.querySelector(`#hs-mc-tabbar .hs-mc-tab[data-tab="${c}"]`) as HTMLElement | null)?.click()
    }, c)
  /** wait for `want` chat lines, then: no two touching unfilled lines wear the same stripe, and the stripe is seen */
  let have = 0
  const alternates = async (where: string, add: number, redraw = false) => {
    // a redraw of the tab may hold fewer lines than it had: stripes are what is checked, so what it holds is the count
    const want = redraw ? 0 : have + add
    const got = await until(async () => (await lines()) >= want)
    await d.wait(500) // a settle pass may still be on its way
    const all = await rows()
    if (redraw && all.filter((r) => r.kind === 'M').length < have) console.log(`  note: ${all.filter((r) => r.kind === 'M').length} lines after the draw, ${have} before`)
    have = all.filter((r) => r.kind === 'M').length
    const list = all.filter((r) => r.kind === 'M' && !r.filled)
    const bad: string[] = []
    for (let i = 1; i < list.length; i++)
      if (list[i].z === list[i - 1].z) bad.push(`"${list[i - 1].text}" / "${list[i].text}"`)
    const seen = new Set(list.filter((r) => r.z).map((r) => r.bg))
    const unseen = new Set(list.filter((r) => !r.z).map((r) => r.bg))
    d.check(got, `${where}: ${redraw ? 'the list holds' : `${want} lines are in the list, it holds`} ${have}`)
    d.check(bad.length === 0, `${where}: no two touching lines wear the same stripe${bad.length ? ` (${bad.length}: ${bad.slice(0, 3).join(' | ')})` : ''}`)
    d.check(seen.size <= 1 && [...seen].every((c) => !unseen.has(c)), `${where}: a striped line reads another colour than a plain one (${[...seen]} vs ${[...unseen]})`)
    console.log(`  ${all.map((r) => (r.kind === 'M' ? (r.filled ? 'F' : r.z ? 'Z' : '.') : r.kind)).join('')}`)
  }

  await d.open(ch)
  d.check((await lines()) === 0, 'the list holds no line yet')

  // a: live lines
  for (let i = 0; i < 4; i++) d.irc(plain('a', i))
  await alternates('a. live lines', 4)

  // b: the not-live row between them, then lines of every kind
  await d.ytStatus(ch, 'not-live')
  d.check(await until(async () => (await rows()).some((r) => r.kind === 'Y')), 'b. the not-live row is in the list')
  for (const raw of mixOf(ch, 'b')) d.irc(raw)
  await alternates('b. after the not-live row, a reply, an emote-only line, your own line, a /me line', 5)
  for (let i = 0; i < 3; i++) d.irc(plain('b2', i))
  await alternates('b. and plain lines after those', 3)

  // c: a full draw of the tab
  const keysOf = () =>
    d.evaluate(() => [...document.querySelectorAll('#hs-mc-messages .hs-mc-msg')].map((e) => `${(e as HTMLElement).dataset.msgKey || '?'} | ${(e.textContent || '').replace(/\s+/g, ' ').slice(0, 30)}`))
  const keysBefore = await keysOf()
  await tab(ch2)
  await d.wait(800)
  await tab(ch)
  await d.wait(900)
  await alternates('c. after a switch away and back', 0, true)
  const keysAfter = await keysOf()
  const lost = keysBefore.filter((k) => !keysAfter.includes(k))
  d.check(lost.length === 0, `c. a switch away and back keeps every line (lost ${JSON.stringify(lost)})`)
  for (const raw of mixOf(ch, 'c')) d.irc(raw)
  await alternates('c. and the lines that come after the draw', 5)

  // d: lines that came while the tab was away
  await tab(ch2)
  await d.wait(800)
  for (let i = 0; i < 3; i++) d.irc(plain('d', i))
  for (const raw of mixOf(ch, 'd')) d.irc(raw)
  await d.wait(800)
  await tab(ch)
  await d.wait(900)
  await alternates('d. lines that came while the tab was away', 8)

  // e: lines typed in the box
  if (d.send) {
    await d.send('i see')
    await d.send('/me test')
    await d.send('and a third')
    await alternates('e. lines typed in the box', 3)
    for (let i = 0; i < 2; i++) d.irc(plain('e', i))
    await alternates('e. and lines from chat after them', 2)
  }

  // f: lines a beat behind the newest, the not-live row in the middle of the list
  d.irc(plain('f', 0, 0))
  await d.wait(700)
  for (let i = 0; i < 4; i++) d.irc(plain('f-late', i, 1500 - i * 300))
  await alternates('f. four lines a beat behind the newest, the not-live row in the middle', 5)

  // h: the not-live row said under one line, then under two (the row is a new one each time: youtube said another
  // word in between), and the line that comes under it: whichever stripe the line over the row wears
  for (const n of [1, 2]) {
    await d.ytStatus(ch, 'connected')
    await d.wait(500)
    for (let i = 0; i < n; i++) d.irc(plain(`h${n}`, i))
    await alternates(`h. ${n} line over a new not-live row`, n)
    await d.ytStatus(ch, 'not-live')
    d.check(await until(async () => (await rows()).at(-1)?.kind === 'Y'), `h. the not-live row is the last of the list (${n})`)
    d.irc(plain(`h${n}`, 9))
    await alternates(`h. the line under the not-live row alternates with the one over it (${n})`, 1)
    d.irc(plain(`h${n}`, 10))
    await alternates(`h. and the next one (${n})`, 1)
  }

  // i: a switch away and back with the not-live row in the middle of the list: every line is still there, and they alternate
  const keysBeforeI = await keysOf()
  await tab(ch2)
  await d.wait(800)
  await tab(ch)
  await d.wait(900)
  await alternates('i. after a switch away and back with the not-live row in the middle', 0, true)
  const keysAfterI = await keysOf()
  const lostI = keysBeforeI.filter((k) => !keysAfterI.includes(k))
  d.check(lostI.length === 0, `i. the switch keeps every line (lost ${JSON.stringify(lostI)})`)

  // g: the backlog a room sends on join, then live lines
  d.backlog([...mixOf(ch3, 'h1', 60_000), ...mixOf(ch3, 'h2', 30_000)])
  await d.open(ch3)
  await tab(ch3)
  await d.wait(800)
  d.check(await until(async () => (await lines()) >= 10), 'g. the room\'s backlog is in the list')
  await alternates('g. the backlog of a room', 0, true)
  await d.ytStatus(ch3, 'not-live')
  await d.wait(600)
  for (const raw of mixOf(ch3, 'g')) d.irc(raw)
  await alternates('g. live lines after the backlog and the not-live row', 5)
  d.backlog(null)
}
