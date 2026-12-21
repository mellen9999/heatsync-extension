/**
 * Where an emote really comes from — the words on its hover card ("twitch global", "7tv channel").
 *
 * A pure leaf: no imports, no DOM, no clock. The site and the extension read this one file (the
 * extension keeps a byte copy: scripts/sync-site-copies.sh), so both cards say the same thing.
 * The words themselves ("global", "channel", "sub") are each client's own translation; this file
 * only decides WHICH provider and WHICH scope, never the sentence.
 *
 * Provider: what the emote object says it is, else what the address it is drawn from says. A saved
 * copy of a 7tv emote lives in a heatsync inventory and used to be called "heatsync" there; its
 * address (cdn.7tv.app) is the truth. "heatsync" is only for what really is heatsync's: an upload,
 * or a picture heatsync hosts with no other origin.
 *
 * Scope: only when the emote object CARRIES it (`scope`: the pool it came out of, stamped where the
 * global and channel sets are built; or a twitch set type in `provider`/`kind`). Never guessed from
 * a name, never from "this one reads like a global". Unknown scope = the provider alone.
 */

export type SourceProvider = '7tv' | 'bttv' | 'ffz' | 'twitch' | 'kick' | 'youtube' | 'emoji' | 'heatsync'
export type SourceScope = 'global' | 'channel' | 'sub'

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
  heatsync: 'heatsync',
}

/** our own: an upload, a saved copy, an imported one. The address decides whose it was before */
const OURS: ReadonlySet<string> = new Set(['inventory', 'upload', 'imported', 'hs', 'custom'])

/** twitch's set types, by where they are offered: a sub emote is the broadcaster's tier, the rest are channel-wide */
const TWITCH_KIND: Readonly<Record<string, SourceScope | ''>> = {
  globals: 'global',
  global: 'global',
  subscription: 'sub',
  subscriptions: 'sub',
  follower: 'channel',
  bitstier: 'channel',
  // offered to everyone who earned them, with no one scope: the provider alone
  limitedtime: '',
  hypetrain: '',
  prime: '',
  rewards: '',
}

/** the provider a picture's address names, or '' */
export function providerOfUrl(url: string | null | undefined): SourceProvider | '' {
  if (!url) return ''
  if (url.includes('cdn.7tv.app')) return '7tv'
  if (url.includes('cdn.betterttv.net')) return 'bttv'
  if (url.includes('cdn.frankerfacez.com')) return 'ffz'
  if (url.includes('static-cdn.jtvnw.net')) return 'twitch'
  if (url.includes('kick.com') || url.includes('kick-static')) return 'kick'
  return ''
}

const SCOPED: ReadonlySet<SourceProvider> = new Set(['7tv', 'bttv', 'ffz', 'twitch', 'kick'])

/** the css class suffix for a provider's fill: `src-<this>` */
export function emoteSourceClass(provider: SourceProvider | ''): string {
  return provider ? `src-${provider.replace(/[^a-z0-9]/g, '')}` : ''
}

export function emoteSourceLabel(e: SourceInput | null | undefined): SourceLabel {
  const raw = String(e?.provider ?? '').toLowerCase()
  let provider: SourceProvider | '' = DIRECT[raw] ?? ''
  let scope: SourceScope | '' = ''
  if (!provider && raw in TWITCH_KIND) {
    provider = 'twitch'
    scope = TWITCH_KIND[raw] as SourceScope | ''
  }
  if (!provider && OURS.has(raw)) provider = providerOfUrl(e?.url) || 'heatsync'
  if (!provider && !raw) provider = providerOfUrl(e?.url)
  if (provider === 'heatsync') provider = providerOfUrl(e?.url) || 'heatsync'
  if (!SCOPED.has(provider as SourceProvider)) return { provider, scope: '' }
  const kind = String(e?.kind ?? '').toLowerCase()
  if (!scope && provider === 'twitch' && kind in TWITCH_KIND) scope = TWITCH_KIND[kind] as SourceScope | ''
  const given = String(e?.scope ?? '').toLowerCase()
  // a twitch set type is more exact than the pool it sat in (a sub emote is the broadcaster's own tier)
  if (!scope && (given === 'global' || given === 'channel' || (given === 'sub' && provider === 'twitch'))) scope = given
  return { provider, scope }
}
