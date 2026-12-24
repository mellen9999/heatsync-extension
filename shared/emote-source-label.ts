/**
 * Where an emote really comes from — the words on its hover card ("twitch global", "7tv channel").
 *
 * A pure leaf: no imports, no DOM, no clock. The site and the extension read this one file (the
 * extension keeps a byte copy: scripts/sync-site-copies.sh), so both cards say the same thing.
 * The words themselves ("global", "channel", "sub") are each client's own translation; this file
 * only decides WHICH provider and WHICH scope, never the sentence.
 *
 * Provider, in this order, first answer wins:
 *   1. the picture's own address: a third-party host (cdn.7tv.app, cdn.betterttv.net...) or heatsync's own mirror
 *      of one (/e/7tv/<id>) names its provider, whatever the emote object, a saved copy or a ticket claims. A
 *      saved copy of a 7tv emote is 7tv; a sender's ticket cannot relabel a picture.
 *   2. what the emote object says it is, when that is a real origin (7tv, bttv, ffz, twitch, kick, youtube, emoji).
 *   3. "heatsync", only when the file is literally on heatsync's own servers (an upload: /uploads/, /emotes/ on
 *      heatsync.org, cdn.heatsync.org or relative). A word like "inventory", "extension" or "hs" is a place the
 *      emote was kept, never where it comes from.
 *   4. nothing: '' = unknown, and the card draws no provider. Never a guess, never a fallback to heatsync.
 *
 * Scope: only when the emote object CARRIES it (`scope`: the pool it came out of, stamped where the
 * global and channel sets are built; or a twitch set type in `provider`/`kind`; or a flag the emote holds:
 * a 7tv/bttv personal set, a kick subscribers-only emote). Never guessed from a name, never from "this one
 * reads like a global". Unknown scope = the provider alone.
 *
 * Which scopes exist, by provider: twitch global / sub / follower / bits / channel, 7tv + bttv + ffz
 * global / channel (7tv + bttv also personal), kick global / channel / sub. heatsync, youtube and emoji
 * have none.
 *
 * `emotePicId` is the other half of "never guessed": a copy of an emote that arrived another way (a sender's
 * pick, a saved copy, a twitch tag) has no scope of its own, but the SAME picture in a pool does. The picture
 * is its provider's own id, read off its address: never its name.
 */

export type SourceProvider = '7tv' | 'bttv' | 'ffz' | 'twitch' | 'kick' | 'youtube' | 'emoji' | 'heatsync'
export type SourceScope = 'global' | 'channel' | 'sub' | 'follower' | 'bits' | 'personal'

export interface SourceLabel {
  /** '' = unknown: the caller draws no provider word */
  provider: SourceProvider | ''
  /** '' = unknown: the provider alone */
  scope: SourceScope | ''
}

export interface SourceInput {
  /** the emote's provider, or a twitch set type the site files under it ('subscription', 'follower'...) */
  provider?: string | null
  /** 'global' | 'channel': the pool the emote came out of, when its object says so */
  scope?: string | null
  /** twitch's own set type (`emote_type`): subscriptions, follower, bitstier, globals... */
  kind?: string | null
  /** the address it is drawn from, read only for a saved copy that names no provider of its own */
  url?: string | null
  /** a 7tv or bttv personal set's emote: whoever owns it, not any room's */
  personal?: boolean | null
  /** a kick emote only subscribers may send */
  subscribersOnly?: boolean | null
}

const DIRECT: Readonly<Record<string, SourceProvider>> = {
  '7tv': '7tv',
  bttv: 'bttv',
  ffz: 'ffz',
  twitch: 'twitch',
  kick: 'kick',
  youtube: 'youtube',
  yt: 'youtube',
  emoji: 'emoji',
}

/** the origins heatsync's own address mirrors under /e/<provider>/<id> (server/routes/emote-mirror.ts) */
const MIRRORED: Readonly<Record<string, SourceProvider>> = { '7tv': '7tv', bttv: 'bttv', ffz: 'ffz' }

/** heatsync's own origins (config/env.ts: BASE_URL, CDN_ORIGIN), or no host at all (a path on whichever one served it) */
const OWN = String.raw`(?:(?:https?:)?\/\/(?:cdn\.)?heatsync\.org)?`
const MIRROR_RE = new RegExp(`^${OWN}\\/e\\/(7tv|bttv|ffz)\\/([^/?#]+)`)
/** a file heatsync stores itself: an upload, or a seeded asset */
const HOSTED_RE = new RegExp(`^${OWN}\\/(?:uploads|emotes)\\/`)

/** twitch's set types, by where they are offered: a sub emote is the broadcaster's tier, a follower or bits one is that tier's own */
const TWITCH_KIND: Readonly<Record<string, SourceScope | ''>> = {
  globals: 'global',
  global: 'global',
  subscription: 'sub',
  subscriptions: 'sub',
  follower: 'follower',
  bitstier: 'bits',
  bits: 'bits',
  // offered to everyone who earned them, with no one scope: the provider alone
  limitedtime: '',
  hypetrain: '',
  prime: '',
  rewards: '',
}

/** the provider a picture's address names, or '': a third-party host, or heatsync's own mirror of one */
export function providerOfUrl(url: string | null | undefined): SourceProvider | '' {
  if (!url) return ''
  const mirror = MIRROR_RE.exec(url)
  if (mirror) return MIRRORED[mirror[1]]
  if (url.includes('cdn.7tv.app')) return '7tv'
  if (url.includes('cdn.betterttv.net')) return 'bttv'
  if (url.includes('cdn.frankerfacez.com')) return 'ffz'
  if (url.includes('static-cdn.jtvnw.net')) return 'twitch'
  if (url.includes('kick.com') || url.includes('kick-static')) return 'kick'
  return ''
}

/** true only for a file on heatsync's own servers: the one thing "heatsync" may say */
export function isHeatsyncHosted(url: string | null | undefined): boolean {
  return !!url && HOSTED_RE.test(url)
}

const SCOPED: ReadonlySet<SourceProvider> = new Set(['7tv', 'bttv', 'ffz', 'twitch', 'kick'])

/** the css class suffix for a provider's fill: `src-<this>` */
export function emoteSourceClass(provider: SourceProvider | ''): string {
  return provider ? `src-${provider.replace(/[^a-z0-9]/g, '')}` : ''
}

export function emoteSourceLabel(e: SourceInput | null | undefined): SourceLabel {
  const raw = String(e?.provider ?? '').toLowerCase()
  let scope: SourceScope | '' = ''
  const known = Object.hasOwn(TWITCH_KIND, raw)
  let provider: SourceProvider | '' = providerOfUrl(e?.url) || (Object.hasOwn(DIRECT, raw) ? DIRECT[raw] : '')
  if (!provider && known) provider = 'twitch'
  if (provider === 'twitch' && known) scope = TWITCH_KIND[raw] as SourceScope | ''
  if (!provider && isHeatsyncHosted(e?.url)) provider = 'heatsync'
  if (!SCOPED.has(provider as SourceProvider)) return { provider, scope: '' }
  const kind = String(e?.kind ?? '').toLowerCase()
  if (!scope && provider === 'twitch' && Object.hasOwn(TWITCH_KIND, kind)) scope = TWITCH_KIND[kind] as SourceScope | ''
  const given = String(e?.scope ?? '').toLowerCase()
  // a twitch set type is more exact than the pool it sat in (a sub emote is the broadcaster's own tier)
  if (!scope && (given === 'global' || given === 'channel')) scope = given
  if (!scope && given === 'sub' && (provider === 'twitch' || provider === 'kick')) scope = 'sub'
  if (!scope && given === 'follower' && provider === 'twitch') scope = 'follower'
  if (!scope && given === 'bits' && provider === 'twitch') scope = 'bits'
  if (provider === 'kick' && e?.subscribersOnly === true && scope !== 'global') scope = 'sub'
  // a personal set is the owner's, whatever pool the copy sat in
  if ((provider === '7tv' || provider === 'bttv') && (e?.personal === true || given === 'personal')) scope = 'personal'
  return { provider, scope }
}

const MIRROR_HOST: Readonly<Record<string, string>> = { '7tv': 'cdn.7tv.app', bttv: 'cdn.betterttv.net', ffz: 'cdn.frankerfacez.com' }

const PIC_RE: readonly RegExp[] = [
  /(cdn\.7tv\.app|cdn\.betterttv\.net|cdn\.frankerfacez\.com)\/emote\/([^/?#]+)/,
  /(files\.kick\.com)\/emotes\/(\d+)\//,
  /(static-cdn\.jtvnw\.net)\/emoticons\/v2\/([^/?#]+)/,
]

/** a picture across copies, sizes and names: its provider's host + the provider's own id. '' = nothing to compare */
export function emotePicId(url: string | null | undefined): string {
  if (!url) return ''
  // heatsync's own mirror of a third-party picture is that picture
  const mirror = MIRROR_RE.exec(url)
  if (mirror) return `${MIRROR_HOST[mirror[1]]}/${mirror[2]}`
  for (const re of PIC_RE) {
    const m = re.exec(url)
    if (m) return `${m[1]}/${m[2]}`
  }
  return ''
}
