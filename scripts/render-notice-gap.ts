/**
 * The space between a row's platform logo, its first badge and its name, measured in a real browser against the BUILT
 * extension. A went-live / switched-to row and a line aimed at you must leave what a plain chat line leaves: logo, 2px,
 * badge, 2px, name (no badge: logo, 2px, name), and on a filled row that 2px is the black cutout, not the fill.
 * The cutout's own 4px left pad sat on top of the logo's 2px (6px, fill showing between the logo and the first badge).
 *
 *   bun run build.js chrome --minify --no-test && bun scripts/render-notice-gap.ts
 *   BEFORE=1 bun scripts/render-notice-gap.ts    the same run with the cutout's old 4px left pad put back: it must fail
 */
import { bootStage } from './render/store-stage'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const BADGE = 'https://cdn.frankerfacez.com/badge.png'
// ids: the streamer and two chatters wear one third-party badge; the others wear none
const WITH = { streamer: 77001, chatter: 1001 }
const WITHOUT = { streamer: 77002, chatter: 1003 }

const s = await bootStage({
  channels: [{ id: 'probechan', twitch: 'probechan' }],
  room: [],
  viewer: 'probeuser',
})
let code = 0
try {
  await s.sw.evaluate(
    ([ids, url]: [number[], string]) => {
      // @ts-ignore — service worker globals
      ffzBadgeList = [{ title: 'FFZ test', color: null, url, ids }]
      // @ts-ignore
      broadcastBadgeMaps()
    },
    [[WITH.streamer, WITH.chatter], BADGE] as [number[], string],
  )
  await s.p.waitForTimeout(1200)
  const say = async (who: string, uid: number, text: string) => {
    const login = who.toLowerCase()
    s.irc.push(
      `@badges=;color=#1E90FF;display-name=${who};id=m-${who};room-id=1;tmi-sent-ts=${Date.now() - 60_000};user-id=${uid} :${login}!${login}@${login}.tmi.twitch.tv PRIVMSG #${s.key} :${text}\r\n`,
    )
    await sleep(400)
  }
  await say('Plainb', WITH.chatter, 'hello there')
  await say('Plainn', WITHOUT.chatter, 'hello there')
  await say('Mentionb', WITH.chatter, 'hey @probeuser look')
  await say('Mentionn', WITHOUT.chatter, 'hey @probeuser look')
  const frames = [
    { type: 'stream:online', platform: 'twitch', channel: 'probechan', game: 'Just Chatting', title: 'big day', userId: String(WITH.streamer), vetted: true },
    { type: 'stream:update', platform: 'twitch', channel: 'probechan', isLive: true, game: 'Elden Ring', title: 'big day', prevGame: 'Just Chatting', prevTitle: 'big day', userId: String(WITH.streamer), vetted: true },
    { type: 'stream:update', platform: 'twitch', channel: 'probechan', isLive: true, game: 'Dune', title: 'big day', prevGame: 'Elden Ring', prevTitle: 'big day', userId: String(WITHOUT.streamer), vetted: true },
  ]
  for (const f of frames)
    await s.sw.evaluate((m: unknown) => {
      // @ts-ignore — service worker global
      handleWSMessage(m)
    }, f)
  await s.p.waitForTimeout(2500)
  // the old look: the shared cutout rule alone, 4px of left pad and no early start
  if (process.env.BEFORE) await s.p.addStyleTag({ content: ':is(.hs-filled, .hs-row-mention) > .hs-name-cut { margin-left: 0 !important; padding-left: 4px !important }' })

  const got = await s.p.evaluate(() => {
    const px = (n: number) => Math.round(n * 100) / 100
    return ([...document.querySelectorAll('#hs-mc-messages > *')] as HTMLElement[]).map((el) => {
      const text = el.textContent || ''
      const kind = el.classList.contains('hs-mc-stream-event')
        ? text.includes('went live')
          ? 'went live'
          : 'switched'
        : el.classList.contains('hs-row-mention')
          ? 'mention'
          : 'plain'
      const logo = el.querySelector('.hs-plat-logo')?.getBoundingClientRect()
      const badge = el.querySelector('.hs-mc-badge-img:not(.hs-plat-logo)')?.getBoundingClientRect()
      const name = (el.querySelector('.hs-name-cut .hs-mc-user, .hs-name-cut a, .hs-mc-user') as HTMLElement | null)?.getBoundingClientRect()
      const cutEl = el.querySelector(':scope > .hs-name-cut')
      const cut = cutEl?.getBoundingClientRect()
      return {
        kind,
        badged: !!badge,
        logoToFirst: logo && (badge || name) ? px((badge || name)!.left - logo.right) : null,
        badgeToName: badge && name ? px(name.left - badge.right) : null,
        // a filled row's cutout starts where the item before it ends: the 2px that item leaves is black, not the fill
        cutFromPrev: cut && cutEl?.previousElementSibling ? px(cut.left - cutEl.previousElementSibling.getBoundingClientRect().right) : null,
        cutPastName: cut && name ? px(cut.right - name.right) : null,
      }
    })
  })
  for (const r of got) console.log(JSON.stringify(r))
  const bad: string[] = []
  for (const badged of [true, false]) {
    const rows = got.filter((r: any) => r.badged === badged)
    const plain = rows.find((r: any) => r.kind === 'plain') as any
    if (!plain || plain.logoToFirst == null) {
      bad.push(`${badged ? 'badged' : 'unbadged'}: the plain chat row drew nothing to measure`)
      continue
    }
    // a went-live row is the same builder with another label; the panel holds a go-live back for its first 90 seconds, so the run reads the switch
    for (const k of ['switched', 'mention']) {
      const r = rows.find((x: any) => x.kind === k) as any
      const tag = `${k} ${badged ? 'with' : 'without'} a badge`
      if (!r || r.logoToFirst == null) bad.push(`${tag}: no row to measure`)
      else {
        if (Math.abs(r.logoToFirst - plain.logoToFirst) > 0.5) bad.push(`${tag}: ${r.logoToFirst}px from the logo to the first thing, a chat row has ${plain.logoToFirst}px`)
        if (badged && Math.abs(r.badgeToName - plain.badgeToName) > 0.5) bad.push(`${tag}: ${r.badgeToName}px from the badge to the name, a chat row has ${plain.badgeToName}px`)
        if (r.cutFromPrev == null || r.cutFromPrev > 0.5) bad.push(`${tag}: the black cutout starts ${r.cutFromPrev}px after the item before it, so fill shows between them`)
        if (r.cutPastName < 3.5) bad.push(`${tag}: the cutout ends ${r.cutPastName}px after the name, 4px of black were meant`)
      }
    }
  }
  if (bad.length) {
    for (const b of bad) console.error(`✗ ${b}`)
    code = 1
  } else console.log('notice and mention rows: logo, badge and name spaced as on a chat line, the gap black')
} catch (e) {
  console.error(e)
  code = 1
} finally {
  await s.stop()
}
process.exit(code)
