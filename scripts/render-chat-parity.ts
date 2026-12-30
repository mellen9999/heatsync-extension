/**
 * The shared chat stream, drawn by the extension, read back as normalized rows.
 *
 *   bun run build.js chrome --minify --no-test && bun scripts/render-chat-parity.ts
 *   WRITE=1 bun scripts/render-chat-parity.ts      keep what was drawn as this app's rows
 *   DUMP=rows.json bun scripts/render-chat-parity.ts    the raw rows, to look at
 *
 * tests/fixtures/chat-parity.json is one recorded stream, as the server sends it. The extension reads each frame
 * with its own background handler (handleWSMessage), the panel draws it, and what is on screen is read off the page
 * as rows: order, platform mark, sender, name colour, badges, emote ids, fill. The desktop app and the terminal read
 * the same file (their own repos hold a byte copy, scripts/sync-chat-parity.sh) and must come to the same rows.
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bootStage } from './render/store-stage'
import { ONE_PX_PNG } from './render/lib'

const FIX = JSON.parse(readFileSync(join(import.meta.dir, '..', 'tests', 'fixtures', 'chat-parity.json'), 'utf8'))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const URL_OF: Record<string, (id: string) => string> = {
  '7tv': (id) => `https://cdn.7tv.app/emote/${id}/2x.webp`,
  bttv: (id) => `https://cdn.betterttv.net/emote/${id}/2x.webp`,
  ffz: (id) => `https://cdn.frankerfacez.com/emote/${id}/2`,
}
/** the golden rows with this app's settled differences: set changes a row's keys (null takes one away), drop is a row the
 * app does not draw, insert is a row only this app draws (before golden row `at`). the same rule in every repo's test */
function expected(who: string): Record<string, unknown>[] {
  const ops = (FIX.settled || []).filter((o: any) => o.app === who)
  const out: Record<string, unknown>[] = []
  ;(FIX.rows || []).forEach((row: Record<string, unknown>, i: number) => {
    for (const o of ops) if (o.op === 'insert' && o.at === i) out.push(o.row)
    const o = ops.find((x: any) => x.at === i && x.op !== 'insert')
    if (o?.op === 'drop') return
    if (!o) return void out.push(row)
    const r: Record<string, unknown> = { ...row }
    for (const [k, v] of Object.entries(o.row)) {
      if (v === null) delete r[k]
      else r[k] = v
    }
    out.push(r)
  })
  for (const o of ops) if (o.op === 'insert' && o.at >= (FIX.rows || []).length) out.push(o.row)
  return out
}

const canon = (v: any): any => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v)

const room = FIX.emotes.map((e: any) => ({ name: e.name, url: URL_OF[e.provider](e.id), source: e.provider, hash: e.id, zeroWidth: e.zw }))


/** runs in the page: what is drawn, as rows (the shape every client's rows come in) */
function readRows() {
  const idOf = (u: string) => {
    for (const m of ['/emoticons/v2/', '/emotes/', '/emote/']) {
      const at = u.indexOf(m)
      if (at >= 0) return u.slice(at + m.length).split(/[/.?]/)[0]
    }
    return u
  }
  const hex = (c: string) => {
    const m = c.match(/rgba?\(([^)]+)\)/)
    if (!m) return c.toLowerCase()
    return `#${m[1].split(',').slice(0, 3).map((n) => Math.round(Number.parseFloat(n)).toString(16).padStart(2, '0')).join('')}`
  }
  const words = (t: string | null) => (t || '').split(/\s+/).filter(Boolean)
  const pic = (w: Element) => {
    const u = (w as HTMLElement).dataset.emoteUrl || w.querySelector('img')?.getAttribute('src') || ''
    return idOf(u)
  }
  const out: Record<string, unknown>[] = []
  const raw: string[] = []
  const whispers: Record<string, unknown>[] = []
  for (const el of [...document.querySelectorAll('#hs-mc-messages > *')] as HTMLElement[]) {
    const cls = el.className
    const row: Record<string, unknown> = {}
    const text = (q: string) => (el.querySelector(q)?.textContent || '').trim()
    if (el.classList.contains('hs-mc-feed-inline')) {
      whispers.push({ name: text('.hs-dm-name'), color: hex(getComputedStyle(el.querySelector('.hs-dm-name') as Element).color), body: words(text('.hs-whisper-text')).join(' ') })
      continue
    }
    const markEl = el.querySelector('.hs-mc-platform-badge') as HTMLElement | null
    const mark = (markEl?.dataset.mark || text('.hs-mc-platform-badge')).replace(/[[\]]/g, '')
    if (mark) row.mark = mark
    const nameEl = [...el.querySelectorAll('.hs-mc-user')].find((u) => !u.classList.contains('hs-mc-reply-user') && !u.closest('.hs-mc-text') && !(u.classList.contains('hs-mc-mention') && !u.closest('.hs-name-cut') && el.classList.contains('hs-mc-notice-timeout')))
    const fill = [...el.classList].find((c) => c.startsWith('hs-fill-') && c !== 'hs-fill-touch')?.slice(8)
    const yt = /event-yt-([a-z]+)/.exec(cls)?.[1]
    if (yt) {
      // a youtube super chat / member row is the ext's banner; the other apps draw it as a notice, so it reads the same way
      const user = text('.hs-evt-user')
      const line = (el.textContent || '').replace(/\[[A-Z]\]/, '').trim().replace(/\s+/g, ' ')
      const at = line.indexOf(': ')
      row.kind = 'notice'
      row.what = { superchat: 'cheer', supersticker: 'cheer', membership: 'sub', milestone: 'sub', gift: 'gift' }[yt] || yt
      row.headline = at < 0 ? line : line.slice(0, at)
      if (at >= 0) {
        row.name = user
        row.color = hex(getComputedStyle(el.querySelector('.hs-evt-user') as Element).color)
        row.body = line.slice(at + 2)
      }
    } else if (el.classList.contains('hs-mc-stream-event')) {
      row.kind = 'event'
      row.what = el.classList.contains('hs-evt-switch') ? 'switch' : /event-online/.test(cls) ? 'live' : /event-offline/.test(cls) ? 'offline' : 'event'
      row.name = text('.hs-evt-user')
      row.headline = text('.hs-evt-what').replace(/^[→●]\s*/, '')
      const title = text('.hs-evt-title')
      if (title) row.body = title
    } else {
      const system = el.classList.contains('hs-mc-system')
      const noticeWhat = /hs-mc-notice-([a-z-]+)/.exec(cls)?.[1] || (el.classList.contains('hs-mc-kicks') ? 'cheer' : '')
      // a said line is an action when the name is not followed by a colon (the words carry the name's colour instead)
      const lead = nameEl?.closest('.hs-name-cut') || nameEl
      const colon = lead?.nextSibling?.nodeType === 3 && (lead.nextSibling.nodeValue || '').startsWith(':')
      row.kind = system ? 'notice' : nameEl && !colon ? 'action' : 'chat'
      if (system) {
        const what = { bits: 'cheer', watchstreak: 'streak', timeout: 'mod', ban: 'mod', 'mod-anniversary': 'modanniv' }[noticeWhat as string]
        row.what = what || noticeWhat || 'notice'
        const head = el.querySelector('.hs-mc-system-text')
        const bare = !nameEl ? (el.querySelector('.hs-mc-text')?.textContent || '').trim() : ''
        row.headline = (head ? head.textContent || '' : bare).trim()
        if (!row.headline) delete row.headline
      }
      if (nameEl) {
        row.name = (nameEl.textContent || '').trim()
        row.color = hex(getComputedStyle(nameEl).color)
      }
      const badges = [...el.querySelectorAll('[data-badge]')].map((b) => (b as HTMLElement).dataset.badge!.split('/')[0])
      if (badges.length) row.badges = badges
      const flags: string[] = []
      if (el.classList.contains('hs-mc-first-msg')) flags.push('first')
      if (el.classList.contains('hs-mc-highlighted')) flags.push('highlight')
      if (el.classList.contains('hs-mc-redeemed')) flags.push('redeem')
      const bits = el.querySelector('.hs-mc-bits-badge')?.getAttribute('title')
      if (bits) flags.push(`bits:${Number.parseInt(bits, 10)}`)
      if (flags.length) row.flags = flags
      const label = [...el.querySelectorAll('.hs-row-label')].map((l) => (l.textContent || '').trim()).filter(Boolean).join(' + ')
      // a notice's headline is its own line (already read above); a label is the line over a said message
      if (label && !system) row.label = label
      const bodyEl = el.querySelector('.hs-mc-text') as HTMLElement | null
      if (bodyEl && !(system && !nameEl)) {
        const toks: string[] = []
        const named: string[] = []
        const walk = (n: Node) => {
          if (n.nodeType === 3) return void toks.push(...words(n.textContent))
          const e = n as HTMLElement
          if (e.classList?.contains('hs-mc-emote-stack')) return void toks.push(`{${[...e.querySelectorAll('.hs-mc-emote-wrapper')].map(pic).join('+')}}`)
          if (e.classList?.contains('hs-mc-emote-wrapper')) return void toks.push(`{${pic(e)}}`)
          if (e.classList?.contains('hs-mc-cheermote')) return void toks.push(e.getAttribute('alt') || '')
          if (e.classList?.contains('hs-mc-cheer-amt')) return
          if (e.classList?.contains('hs-mc-user')) named.push(((e as HTMLElement).dataset.username || '').toLowerCase())
          if (e.childNodes.length) return void e.childNodes.forEach(walk)
        }
        bodyEl.childNodes.forEach(walk)
        if (toks.length) row.body = toks.join(' ')
        if (named.length) row.named = named
      }
      if (el.dataset.replyId) row.reply = (el.querySelector('.hs-mc-reply-user')?.textContent || '').replace(/^@/, '')
      if (el.classList.contains('hs-mc-msg-cleared')) row.gone = el.dataset.clearedReason === 'deleted' ? 'deleted' : 'struck'
    }
    if (fill) row.fill = fill
    out.push(row)
    const m = (el as any)._hsMsg
    raw.push(`${el.dataset.msgTime} hsEmotes=${Object.keys(m?.hsEmotes || {})} history=${!!m?.isHistory} ${el.outerHTML}`)
  }
  return { rows: out, whispers, raw }
}

const s = await bootStage({
  channels: [{ id: FIX.room.twitch, twitch: FIX.room.twitch, kick: FIX.room.kick, youtube: FIX.room.youtube }],
  room,
  viewer: FIX.room.me,
})
let code = 0
try {
  // every picture the stream names is a real file, so no row falls to its broken-picture path
  for (const h of ['cdn.7tv.app', 'cdn.betterttv.net', 'cdn.frankerfacez.com', 'static-cdn.jtvnw.net', 'files.kick.com', 'cdn.heatsync.org'])
    await s.c.route(`https://${h}/**`, (r: any) => r.fulfill({ status: 200, contentType: 'image/png', body: ONE_PX_PNG, headers: { 'access-control-allow-origin': '*' } }))

  // twitch comes over irc, the way the browser hears it; heatsync's copy of a line that carries heatsync emotes follows it, as the
  // server fans it out. everything else is a frame, handed to the background's own handler. a youtube frame names the tab it is for
  const born = Date.now()
  const inject = async (f: any) => {
    const frame = f.type?.startsWith('youtube:') ? { ...f, channelId: FIX.room.twitch } : f
    await s.sw.evaluate((m: unknown) => {
      // @ts-ignore — service worker global
      handleWSMessage(m)
    }, frame)
  }
  for (const { id, frame, irc } of FIX.frames) {
    // the panel keeps a go-live to itself for its first 90 seconds (a connect replays every live channel): the stream lines wait it out
    if (id.startsWith('s-')) await sleep(Math.max(0, born + 95_000 - Date.now()))
    if (irc) {
      for (const l of irc) s.irc.push(`${l.replaceAll('@T@', String(Date.now()))}\r\n`)
      await sleep(400)
      if (JSON.stringify(frame).includes('hsEmotes')) await inject(frame)
    } else await inject(frame)
    await sleep(350)
  }
  await sleep(1500)
  const { rows, whispers, raw } = await s.p.evaluate(readRows)
  if (process.env.DUMP) writeFileSync(process.env.DUMP, JSON.stringify({ rows, whispers, raw }, null, 2))
  if (process.env.WRITE) {
    // keep what was drawn as the rows every client is held to (review the diff before it is committed)
    const keep = { ...FIX, rows, whispers }
    writeFileSync(join(import.meta.dir, '..', 'tests', 'fixtures', 'chat-parity.json'), `${JSON.stringify(keep, null, 2)}\n`)
    console.log(`kept ${rows.length} rows, ${whispers.length} whisper`)
  } else {
    const want = expected('ext')
    const same = (x: unknown, y: unknown) => JSON.stringify(canon(x)) === JSON.stringify(canon(y))
    if (same(want, rows) && same(FIX.whispers, whispers)) console.log(`chat parity: ${rows.length} rows, ${whispers.length} whisper, as the golden says`)
    else {
      code = 1
      const n = Math.max(rows.length, want.length)
      for (let i = 0; i < n; i++) {
        if (!same(want[i], rows[i])) console.error(`row ${i}\n  want  ${JSON.stringify(want[i])}\n  drawn ${JSON.stringify(rows[i])}\n  held  ${raw[i]?.slice(0, 900)}`)
      }
      if (!same(FIX.whispers, whispers)) console.error(`whispers\n  want  ${JSON.stringify(FIX.whispers)}\n  drawn ${JSON.stringify(whispers)}`)
    }
  }
} catch (e) {
  console.error(e)
  code = 1
} finally {
  await s.stop()
  rmSync(join(import.meta.dir, '.keep-none'), { force: true })
}
process.exit(code)
