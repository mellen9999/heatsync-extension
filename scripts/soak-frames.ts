/**
 * A fake busy chat for the soak runs: one json line per server frame, in the shape heatsync's relay sends them
 * (tests/fixtures/chat-parity.json is the sample). All three apps read the same file.
 *
 *   bun scripts/soak-frames.ts out.jsonl [lines] [seed]     (default 160000 lines, seed 1)
 *                                                            also writes out.bare.jsonl: just the frame, one a line
 *   SOAK_CHURN=1 bun scripts/soak-frames.ts ...              every chatter but the painted ones is a new name (cap test)
 *   SOAK_POOL=300 bun scripts/soak-frames.ts ...             only 300 people ever talk (is growth about names?)
 *   bun scripts/soak-frames.ts --emotes                      the room catalogue, as json, on stdout
 *
 * Line: {"c": room tab, "f": the frame, "i": the same line as raw twitch irc (twitch rooms only)}.
 * Six tabs, 50 lines/s in all (the weights): five rooms and one merged tab (twitch + kick + youtube).
 * Mix: ~30% of chat lines carry emotes (7tv, bttv, ffz, heatsync; animated and zero-width among them), ~10% come
 * from the 40 painted chatters, ~2% are subs / gifts / raids / announcements, ~1.5% are deletes and timeouts.
 * Chatters: 30k names, a hot few hundred talk most, the rest arrive one by one over the run (a real room never
 * stops meeting new people, so every per-chatter cache has to hold its cap).
 */

export const ROOMS = [
  { tab: 'tw-a', platform: 'twitch', name: 'soaktwa', w: 10 },
  { tab: 'tw-b', platform: 'twitch', name: 'soaktwb', w: 6 },
  { tab: 'kk-a', platform: 'kick', name: 'soakkka', w: 6 },
  { tab: 'yt-a', platform: 'youtube', name: 'UCsoakyta00000000000000a'.slice(0, 24), video: 'vidsoakyta', w: 4 },
  { tab: 'mix', platform: 'twitch', name: 'soakmix', w: 9 },
  { tab: 'mix', platform: 'kick', name: 'soakmix', w: 6 },
  { tab: 'mix', platform: 'youtube', name: 'UCsoakmix000000000000000'.slice(0, 24), video: 'vidsoakmix', w: 3 },
  { tab: 'kk-b', platform: 'kick', name: 'soakkkb', w: 6 },
] as const

const PROVIDERS = ['7tv', 'bttv', 'ffz'] as const
/** heatsync emotes ride a line as refs (a sender's own inventory): this many names, none in the room catalogue */
export const HS_NAMES = 400
/** the room catalogue: 24 names per third-party provider, a quarter animated, an eighth zero-width (7tv only) */
export const EMOTES = PROVIDERS.flatMap((p) =>
  Array.from({ length: 24 }, (_, i) => ({
    name: `${p === '7tv' ? 'Sv' : p === 'bttv' ? 'Bt' : 'Fz'}${i.toString().padStart(2, '0')}x`,
    provider: p,
    id: `${p}${i.toString().padStart(4, '0')}`,
    animated: i % 4 === 1,
    zw: p === '7tv' && i % 8 === 3,
    w: i % 6 === 5 ? 64 : 28,
    h: 28,
  })),
)

function mulberry(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const WORDS = ('chat pog lets go nice one that was clean again no way real gg ez clip it wow hype run first try ' +
  'the best play ever see this lol true same mood based cracked insane what a save how did that happen ' +
  'unreal good game well played huge clutch brain big time ok so anyway back to it here we go chill vibes ' +
  'music slaps song name please drop link hello everyone from brazil germany japan canada late again').split(' ')
const COLORS = ['#1E90FF', '#FF69B4', '#40FF40', '#FFD700', '#00CED1', '#FF5454', '#FF8700', '#8A2BE2']
const SUBNAMES = ['Kim', 'Lou', 'Max', 'Otto', 'Nia', 'Rex', 'Sol']

export function* frames(seed = 1) {
  const rnd = mulberry(seed)
  const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]
  const total = ROOMS.reduce((s, r) => s + r.w, 0)
  const room = () => {
    let x = rnd() * total
    for (const r of ROOMS) if ((x -= r.w) < 0) return r
    return ROOMS[0]
  }
  let n = 0
  let fresh = 400 // next never-seen chatter
  const recent = new Map<string, string[]>() // room -> last message ids, for deletes
  const chatter = () => {
    const x = rnd()
    // 10% of chat is the painted chatters (ids 1..40), the hot few hundred take most of the rest
    if (x < 0.1) return { i: Math.floor(rnd() * 40), painted: true }
    // SOAK_CHURN=1: every other chatter is a never-seen name, so every name-keyed cache is pushed to its cap
    if (process.env.SOAK_CHURN) return { i: fresh++, painted: false }
    // SOAK_POOL=n: only n people ever talk, so any growth that is left is not about names
    if (process.env.SOAK_POOL) return { i: 40 + Math.floor(rnd() * Number(process.env.SOAK_POOL)), painted: false }
    if (x < 0.75) return { i: 40 + Math.floor(rnd() * 360), painted: false }
    // a new person now and then, and a long tail of old ones coming back
    if (rnd() < 0.5 && fresh < 30000) return { i: fresh++, painted: false }
    return { i: 400 + Math.floor(rnd() * 29600), painted: false }
  }
  const text = (emote: boolean, r: (typeof ROOMS)[number], mentionFrom: string | null) => {
    const k = 2 + Math.floor(rnd() * 9)
    const out: string[] = []
    for (let j = 0; j < k; j++) out.push(pick(WORDS))
    if (mentionFrom && rnd() < 0.12) out.unshift(`@${mentionFrom}`)
    if (rnd() < 0.02) out.push('https://example.org/clip/' + Math.floor(rnd() * 1e6).toString(36))
    if (rnd() < 0.01) out.push('x'.repeat(200 + Math.floor(rnd() * 200)))
    if (rnd() < 0.02) out.push('\u{1F602}\u{1F44D}')
    const named: { name: string; provider: string }[] = []
    if (emote) {
      const m = 1 + Math.floor(rnd() * 3)
      for (let j = 0; j < m; j++) {
        // a room carries the third parties; a quarter are heatsync ones, which ride the line as refs
        const hs = rnd() < 0.25
        const e = hs ? { name: `Hs${Math.floor(rnd() * HS_NAMES).toString().padStart(3, '0')}x`, provider: 'heatsync' } : pick(EMOTES)
        named.push({ name: e.name, provider: e.provider })
        out.splice(Math.floor(rnd() * (out.length + 1)), 0, e.name)
      }
    }
    return { body: out.join(' '), named }
  }
  for (;;) {
    n++
    const r = room()
    const c = chatter()
    const login = c.painted ? `painted${c.i}` : `viewer${c.i}`
    const display = c.painted ? `Painted${c.i}` : `Viewer${c.i}`
    const uid = String(c.painted ? c.i + 1 : 1000 + c.i)
    const color = COLORS[c.i % COLORS.length]
    const id = `s${n}`
    const ring = recent.get(r.tab + r.platform) ?? []
    recent.set(r.tab + r.platform, ring)
    const kind = rnd()
    const mention = rnd() < 0.3 ? `viewer${Math.floor(rnd() * 400)}` : null
    // ---- moderation: deletes and timeouts
    if (kind < 0.015) {
      const target = ring.length ? ring[Math.floor(rnd() * ring.length)] : 'none'
      const del = rnd() < 0.6
      if (r.platform === 'twitch') {
        yield {
          c: r.tab,
          f: del
            ? { type: 'irc:message', channel: r.name, message: { type: 'clearmsg', id: `d${n}`, targetMsgId: target, login: 'viewer1' } }
            : { type: 'irc:message', channel: r.name, message: { type: 'clearchat', targetUsername: login, banDuration: 600 } },
          i: del
            ? `@login=viewer1;room-id=1;target-msg-id=${target};tmi-sent-ts=@T@ :tmi.twitch.tv CLEARMSG #${r.name} :gone`
            : `@ban-duration=600;room-id=1;target-user-id=${uid};tmi-sent-ts=@T@ :tmi.twitch.tv CLEARCHAT #${r.name} :${login}`,
        }
      } else if (r.platform === 'kick') {
        yield {
          c: r.tab,
          f: del
            ? { type: 'kick-moderation', channel: r.name, action: 'delete', messageId: target }
            : { type: 'kick-moderation', channel: r.name, action: 'timeout', username: login, durationSec: 600 },
        }
      } else {
        yield { c: r.tab, f: { type: 'youtube:delete', videoId: r.video, channelId: r.name, messageIds: [target] } }
      }
      continue
    }
    // ---- events: subs, gifts, raids, announcements, superchats
    if (kind < 0.035) {
      const who = pick(SUBNAMES)
      const ev = Math.floor(rnd() * 5)
      if (r.platform === 'twitch') {
        const subType = ['sub', 'resub', 'subgift', 'raid', 'announcement'][ev]
        const sys = [`${who} subscribed at Tier 1.`, `${who} subscribed at Tier 1. They've subscribed for 7 months!`, `${who} gifted a Tier 1 sub to Nia!`, `15 raiders from ${who} have joined!`, ''][ev]
        const content = ev === 1 ? 'seven months in' : ev === 4 ? 'drops are live' : ''
        const esc = sys.replace(/ /g, '\\s')
        const tags = [`msg-id=${subType}`, ev === 3 ? `msg-param-viewerCount=15;msg-param-login=${who.toLowerCase()}` : ev === 2 ? 'msg-param-recipient-user-name=nia;msg-param-recipient-display-name=Nia' : ev === 4 ? 'msg-param-color=PRIMARY' : 'msg-param-sub-plan=1000'].join(';')
        yield {
          c: r.tab,
          f: { type: 'irc:message', channel: r.name, message: { type: 'usernotice', id, username: who.toLowerCase(), displayName: who, userId: '2000', color: '#40FF40', badges: '', subType, systemMessage: sys, content } },
          i: `@badge-info=;badges=;color=#40FF40;display-name=${who};id=${id};login=${who.toLowerCase()};${tags};room-id=1;system-msg=${esc};tmi-sent-ts=@T@;user-id=2000 :tmi.twitch.tv USERNOTICE #${r.name}${content ? ` :${content}` : ''}`,
        }
      } else if (r.platform === 'kick') {
        yield ev % 2
          ? { c: r.tab, f: { type: 'kick-sub-event', channel: r.name, eventType: 'gift', username: who, gifter: who, giftees: ['a', 'b', 'c'], message: `${who} gifted 3 subs` } }
          : { c: r.tab, f: { type: 'kick-sub-event', channel: r.name, eventType: 'renewal', username: who, months: 9, message: `${who} resubscribed for 9 months!` } }
      } else {
        yield { c: r.tab, f: { type: 'youtube:chat', videoId: r.video, channelId: r.name, messages: [{ id, user: who, text: ev % 2 ? 'keep going' : '', type: ev % 2 ? 'superchat' : 'membership', amount: '$5.00', systemMsg: `${who} became a member`, color: '#1E90FF', authorChannelId: `UC${who.toLowerCase().padEnd(22, 'x')}` }] } }
      }
      continue
    }
    // ---- plain chat, 30% with emotes
    const withEmote = rnd() < 0.3
    const { body, named } = text(withEmote, r, mention)
    ring.push(id)
    if (ring.length > 200) ring.shift()
    if (r.platform === 'twitch') {
      // heatsync emotes ride the line as refs; the third parties are read from the room's catalogue
      const hs: Record<string, unknown> = {}
      for (const e of named) if (e.provider === 'heatsync') hs[e.name] = { url: `https://cdn.heatsync.org/emote/${e.name}.webp`, provider: 'heatsync', zeroWidth: false }
      const native = rnd() < 0.1 && !body.startsWith('Kappa') ? 'Kappa ' : ''
      const content = native + body
      const message: Record<string, unknown> = { type: 'privmsg', id, username: login, displayName: display, userId: uid, color, badges: c.i % 3 === 0 ? 'subscriber/12' : '', content }
      if (native) message.emotes = '25:0-4'
      if (Object.keys(hs).length) message.hsEmotes = hs
      const tag = `@badge-info=;badges=${message.badges};color=${color};display-name=${display};${native ? 'emotes=25:0-4;' : ''}first-msg=0;id=${id};room-id=1;tmi-sent-ts=@T@;user-id=${uid}`
      yield { c: r.tab, f: { type: 'irc:message', channel: r.name, message }, i: `${tag} :${login}!${login}@${login}.tmi.twitch.tv PRIVMSG #${r.name} :${content}` }
    } else if (r.platform === 'kick') {
      // kick writes an emote as [emote:id:name]
      const content = body.replace(/\b([A-Z][a-z]\d\dx)\b/g, (_m, nm) => `[emote:${37000 + (nm.charCodeAt(0) % 20)}:${nm}]`)
      yield { c: r.tab, f: { type: 'kick-chat-message', data: { platform: 'kick', channel: r.name, id, username: login, displayName: login, senderId: 5000 + c.i, content, color, badges: c.i % 5 === 0 ? [{ name: 'subscriber', version: '3' }] : [], isVerified: false } } }
    } else {
      yield { c: r.tab, f: { type: 'youtube:chat', videoId: r.video, channelId: r.name, messages: [{ id, user: login, text: body, authorChannelId: `UC${login.padEnd(22, 'x').slice(0, 22)}` }] } }
    }
  }
}

if (import.meta.main) {
  const a = process.argv.slice(2)
  if (a[0] === '--emotes') {
    console.log(JSON.stringify(EMOTES))
  } else {
    const out = a[0]
    const lines = Number(a[1] || 160000)
    const seed = Number(a[2] || 1)
    if (!out) throw new Error('usage: bun scripts/soak-frames.ts out.jsonl [lines] [seed]')
    const w = Bun.file(out).writer()
    const bare = Bun.file(out.replace(/\.jsonl$/, '.bare.jsonl')).writer()
    let k = 0
    for (const f of frames(seed)) {
      w.write(`${JSON.stringify(f)}\n`)
      bare.write(`${JSON.stringify(f.f)}\n`)
      if (++k >= lines) break
    }
    await w.end()
    await bare.end()
    console.log(`${k} lines -> ${out}`)
  }
}
