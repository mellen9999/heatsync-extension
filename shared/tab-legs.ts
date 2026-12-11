// The channels a chat tab holds, one rule for every app (shared/tab-legs.vectors.json; the extension and the desktop
// app run the same file against their own port).
//
// A tab used to hold one channel per platform: the synced entry's `twitch`, `kick` and `youtube`, the PRIMARY legs.
// It may now also carry `more`: an ordered array of extra legs, each an object with exactly one key of twitch | kick |
// youtube whose value is shaped like that platform's primary field (`{"twitch": "xqc"}`). A tab is at most MAX_LEGS
// legs in all, and at most MAX_YOUTUBE_LEGS of them youtube (the poller reads a youtube leg per tab).
//
// An extra leg is always asked for by a person: it is never guessed, healed or judged (shared/kick-leg.ts only ever
// sees a tab's primary kick leg). Phase 0 only carries the data: nothing joins, subscribes to or sends on an extra leg.
//
// In a /m/ link the extra legs follow the primaries as `t2:<login>`, `k2:<slug>`, `y2:<id>` (the digit counts that
// platform's legs, 2 = its second). A parser that only knows t / k / y reads the first three segments and skips
// the codes it does not know, so an old client opens the same link as the tab's primaries.

export type LegPlatform = 'twitch' | 'kick' | 'youtube'
export const LEG_PLATFORMS: readonly LegPlatform[] = ['twitch', 'kick', 'youtube']

/** most legs a tab holds, primaries included */
export const MAX_LEGS = 6
/** most youtube legs a tab holds, primary included */
export const MAX_YOUTUBE_LEGS = 2

/** one extra leg as synced: exactly one platform key */
export type MoreItem = Partial<Record<LegPlatform, string>>
/** a synced tab entry as far as its legs go (`more` is unchecked input until cleaned) */
export interface LegsEntry {
  twitch?: unknown
  kick?: unknown
  youtube?: unknown
  more?: unknown
}
export interface Leg {
  platform: LegPlatform
  /** `${platform}:${normalized}`, what two legs are compared by */
  key: string
  /** the leg as stored (trimmed): what to join, send to or write out */
  value: string
}

const TWITCH = /^[a-zA-Z0-9_]{1,30}$/
const KICK = /^[a-zA-Z0-9_-]{1,30}$/
const YT_BARE = /^@?[\w.-]{1,100}$/
const YT_URL = /^https:\/\/((www|m)\.)?(youtube\.com|youtu\.be)\/[^\s]{1,300}$/i
const YT_CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/
const YT_URL_ID = /\/channel\/(UC[A-Za-z0-9_-]{22})(?![\w-])/
const YT_HANDLE_IN_URL = /@([\w.-]+)/
const YT_BARE_NAME = /^[\w.-]+$/

/** The shapes a leg may take, per platform: the sync check on a primary, and on an extra. */
export function legValueOk(platform: LegPlatform, v: unknown): v is string {
  if (typeof v !== 'string') return false
  if (platform === 'twitch') return TWITCH.test(v)
  if (platform === 'kick') return KICK.test(v)
  return YT_BARE.test(v) || YT_URL.test(v)
}

/**
 * What a youtube leg points at, for telling two apart: the @handle lowercased, a channel id as is (it is case
 * sensitive), anything else the url itself. A pasted handle, a bare handle, a `/@handle/live` url and a share
 * link's `y:handle` are one channel. The site's tab store compares youtube legs with this too.
 */
export function ytLegKey(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!s) return ''
  if (YT_CHANNEL_ID.test(s)) return s
  const handle = s.match(YT_HANDLE_IN_URL)?.[1]
  if (handle) return `@${handle.toLowerCase()}`
  const id = s.match(YT_URL_ID)?.[1]
  if (id) return id
  return YT_BARE_NAME.test(s) ? `@${s.toLowerCase()}` : s
}

/** `${platform}:${normalized}`: logins lowercased, youtube by ytLegKey. */
export function legKey(platform: LegPlatform, value: unknown): string {
  const norm = platform === 'youtube' ? ytLegKey(value) : typeof value === 'string' ? value.trim().toLowerCase() : ''
  return norm ? `${platform}:${norm}` : ''
}

/** the extra legs of a `more` that is probably an array, as written, malformed items already gone */
function moreItems(more: unknown): Array<{ platform: LegPlatform; value: string }> {
  if (!Array.isArray(more)) return []
  const out: Array<{ platform: LegPlatform; value: string }> = []
  for (const item of more) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const keys = Object.keys(item)
    if (keys.length !== 1) continue
    const platform = keys[0] as LegPlatform
    if (!LEG_PLATFORMS.includes(platform)) continue
    const raw = (item as Record<string, unknown>)[platform]
    if (typeof raw !== 'string') continue
    const value = raw.trim()
    if (legValueOk(platform, value)) out.push({ platform, value })
  }
  return out
}

function collect(entry: LegsEntry | null | undefined): { legs: Leg[]; primaries: number } {
  const legs: Leg[] = []
  const seen = new Set<string>()
  let youtube = 0
  let primaries = 0
  const take = (platform: LegPlatform, raw: unknown) => {
    if (legs.length >= MAX_LEGS || typeof raw !== 'string') return
    const value = raw.trim()
    if (!legValueOk(platform, value)) return
    const key = legKey(platform, value)
    if (seen.has(key)) return
    if (platform === 'youtube' && youtube >= MAX_YOUTUBE_LEGS) return
    seen.add(key)
    if (platform === 'youtube') youtube++
    legs.push({ platform, key, value })
  }
  if (entry && typeof entry === 'object') {
    for (const p of LEG_PLATFORMS) take(p, entry[p])
    primaries = legs.length
    for (const m of moreItems(entry.more)) take(m.platform, m.value)
  }
  return { legs, primaries }
}

/**
 * Every leg of a tab, in order: the primaries (twitch, kick, youtube), then `more` as written. An extra that
 * repeats a primary or an earlier extra, a malformed item and anything past the caps is left out.
 */
export function legsOf(entry: LegsEntry | null | undefined): Leg[] {
  return collect(entry).legs
}

/**
 * The canonical `more` for a writer: the extra legs legsOf keeps, as `{platform: value}` items, logins lowercased.
 * Always an array: `[]` is how a tab says it has none (an entry without the key is an older client's).
 */
export function cleanMore(entry: LegsEntry | null | undefined): MoreItem[] {
  const { legs, primaries } = collect(entry)
  return legs.slice(primaries).map((l) => ({ [l.platform]: l.platform === 'youtube' ? l.value : l.value.toLowerCase() }))
}

// ---- the /m/ link form ----

const EXTRA_CODE = /^([tky])[2-9]$/
const CODE_OF: Record<LegPlatform, string> = { twitch: 't', kick: 'k', youtube: 'y' }
const PLATFORM_OF: Record<string, LegPlatform> = { t: 'twitch', k: 'kick', y: 'youtube' }
const LINK_NAME = /^[a-z0-9_-]{1,30}$/
const LINK_YT = /^[a-z0-9_.-]{1,40}$/

/** The platform a link code names when it is an extra's (`t2`..`t9`), else null (`t`, `k`, `y` and the unknown are not). */
export function extraCodePlatform(code: string): LegPlatform | null {
  const m = EXTRA_CODE.exec(code)
  return m ? PLATFORM_OF[m[1]] : null
}

/**
 * A leg's value as a link carries it: a login lowercased, a youtube handle bare and lowercased, a channel id exact.
 * '' when the link grammar cannot hold it (a youtube url with no handle or id). The one reading of a link value;
 * the site and the server both call it for extras.
 */
export function linkValue(platform: LegPlatform, raw: string): string {
  const s = raw.trim().replace(/^@/, '')
  if (platform !== 'youtube') {
    const v = s.toLowerCase()
    return LINK_NAME.test(v) ? v : ''
  }
  if (YT_CHANNEL_ID.test(s)) return s
  const v = s.toLowerCase()
  return LINK_YT.test(v) ? v : ''
}

/** The `t2:x` segments for a tab's extra legs, in order; one the link cannot hold is left out. */
export function extraLinkSegments(entry: LegsEntry | null | undefined): string[] {
  const count: Record<LegPlatform, number> = { twitch: 1, kick: 1, youtube: 1 }
  const segs: string[] = []
  for (const item of cleanMore(entry)) {
    const platform = LEG_PLATFORMS.find((p) => p in item)
    const value = platform && linkValue(platform, ytLinkSource(platform, item[platform] as string))
    if (!platform || !value) continue
    segs.push(`${CODE_OF[platform]}${++count[platform]}:${value}`)
  }
  return segs
}

// a youtube extra may be stored as a url; its link value is the handle or id inside it
function ytLinkSource(platform: LegPlatform, value: string): string {
  if (platform !== 'youtube') return value
  const k = ytLegKey(value)
  return k.startsWith('@') ? k.slice(1) : k
}
