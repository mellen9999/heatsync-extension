/**
 * Which followed channels' event lines (went live / switched to / went offline) a person sees, and for which
 * games a "switched to" line shows. The one rule, held in two account settings and applied by the SERVER
 * where follow events are sent (server/lib/follow-event-delivery.ts), so every client obeys it with no
 * filter code of its own. The clients only EDIT the two settings; they share the edit rules below so the
 * site's list, its row menu and any other editor mean the same thing by "show" and "hide".
 *
 *   followEventChannels = { mode, list }
 *     mode 'all'   every follow shows, except the channels in `list`   (new follows show)
 *     mode 'only'  only the channels in `list` show                    (new follows stay hidden)
 *   the list is always the MINORITY: "check all" is `{ all, [] }`, "uncheck all" is `{ only, [] }`, so a person
 *   with 300 follows who hides three channels stores three names, and a new follow needs no write.
 *
 *   followEventGames = string[]   empty = every game (today's behaviour); otherwise a "switched to X" line
 *   shows only when X is one of them, by case-insensitive exact name. "went live" lines never read it.
 *
 * Channel keys follow lib/follow-eventsub's followKey: a twitch login stays bare, any other platform is
 * `platform/login`, always lowercase.
 */

export const FOLLOW_EVENT_CHANNELS_KEY = 'followEventChannels'
export const FOLLOW_EVENT_GAMES_KEY = 'followEventGames'

/** twitch lets a person follow about 2,000 channels; the list may hold all of them and then some */
export const MAX_FOLLOW_EVENT_CHANNELS = 3000
export const MAX_FOLLOW_EVENT_GAMES = 200
export const MAX_FOLLOW_EVENT_GAME_LEN = 100
/** longest channel key: `youtube/` plus a handle */
export const MAX_FOLLOW_EVENT_KEY_LEN = 48
/** the most JSON a stored list may take (settings route cap for these two keys): 3000 keys at their longest */
export const MAX_FOLLOW_EVENT_VALUE_CHARS = MAX_FOLLOW_EVENT_CHANNELS * (MAX_FOLLOW_EVENT_KEY_LEN + 3)

export type FollowEventMode = 'all' | 'only'
export interface FollowEventChannels { mode: FollowEventMode; list: string[] }

export const DEFAULT_FOLLOW_EVENT_CHANNELS: Readonly<FollowEventChannels> = Object.freeze({ mode: 'all', list: [] as string[] })

const BARE_TWITCH = /^[a-z0-9_]{1,25}$/
const OTHER = /^(kick|youtube)\/[^\s/]{1,40}$/

/** `platform` + `channel` as the list holds them, or null when it is not a channel a follow event can name */
export function followEventKey(platform: unknown, channel: unknown): string | null {
  if (typeof channel !== 'string') return null
  const login = channel.trim().toLowerCase().replace(/^@/, '')
  const p = typeof platform === 'string' && platform ? platform.toLowerCase() : 'twitch'
  const key = p === 'twitch' ? login : `${p}/${login}`
  return cleanChannelKey(key)
}

/** one list entry as stored: trimmed, lowercase, and a real key; else null */
export function cleanChannelKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const key = raw.trim().toLowerCase()
  if (key.length > MAX_FOLLOW_EVENT_KEY_LEN) return null
  return BARE_TWITCH.test(key) || OTHER.test(key) ? key : null
}

/** a game name as compared: trimmed, inner runs of space folded, lowercase */
export function gameKey(raw: unknown): string {
  return typeof raw === 'string' ? raw.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase() : ''
}

/** one game name as stored (typed case kept): trimmed, spaces folded; null when empty or too long */
export function cleanGameName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.normalize('NFC').replace(/\s+/g, ' ').trim()
  return name && [...name].length <= MAX_FOLLOW_EVENT_GAME_LEN ? name : null
}

/**
 * The channels setting as it would be kept: keys cleaned and deduped, or null when the value is not a
 * well-formed one (wrong shape, a bad entry, too many). Never throws; the same rule on the site's
 * validator and the server's.
 */
export function normalizeFollowEventChannels(v: unknown): FollowEventChannels | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  if (Object.keys(v).some((k) => k !== 'mode' && k !== 'list')) return null
  const { mode, list } = v as { mode?: unknown; list?: unknown }
  if ((mode !== 'all' && mode !== 'only') || !Array.isArray(list) || list.length > MAX_FOLLOW_EVENT_CHANNELS) return null
  const seen = new Set<string>()
  for (const raw of list) {
    const key = cleanChannelKey(raw)
    if (!key) return null
    seen.add(key)
  }
  return { mode, list: [...seen] }
}

/** the games setting as it would be kept (names cleaned, deduped by lowercase, first spelling kept), or null */
export function normalizeFollowEventGames(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > MAX_FOLLOW_EVENT_GAMES) return null
  const seen = new Map<string, string>()
  for (const raw of v) {
    const name = cleanGameName(raw)
    if (!name) return null
    const k = gameKey(name)
    if (!seen.has(k)) seen.set(k, name)
  }
  return [...seen.values()]
}

// ── editing: what a click means, one place for every editor ───────────────────

/** does this channel's event lines show under `state` */
export function isChannelShown(state: FollowEventChannels, key: string): boolean {
  return state.mode === 'only' ? state.list.includes(key) : !state.list.includes(key)
}

/**
 * `keys` made shown or hidden. `everything` says `keys` is every channel there is (no filter typed): then the
 * answer is the plain mode with an empty list — "check all" / "uncheck all" — which also drops names the
 * follow list does not show (a kick channel hidden from a row menu). Otherwise only those keys move, in
 * whichever list the current mode keeps. A change that would overfill the list is refused (returns null).
 */
export function setChannelsShown(state: FollowEventChannels, keys: readonly string[], shown: boolean, everything = false): FollowEventChannels | null {
  if (everything) return { mode: shown ? 'all' : 'only', list: [] }
  const list = new Set(state.list)
  // 'all' keeps the hidden; 'only' keeps the shown. A key joins the list when its wanted answer differs from the mode's.
  const inList = state.mode === 'all' ? !shown : shown
  for (const k of keys) {
    if (inList) list.add(k)
    else list.delete(k)
  }
  if (list.size > MAX_FOLLOW_EVENT_CHANNELS) return null
  return { mode: state.mode, list: [...list] }
}

/** the games list with one name added (no-op for a name already there, null when full or not a name) */
export function withGame(games: readonly string[], raw: unknown): string[] | null {
  const name = cleanGameName(raw)
  if (!name) return null
  if (games.some((g) => gameKey(g) === gameKey(name))) return [...games]
  if (games.length >= MAX_FOLLOW_EVENT_GAMES) return null
  return [...games, name]
}

export function withoutGame(games: readonly string[], raw: unknown): string[] {
  const k = gameKey(raw)
  return games.filter((g) => gameKey(g) !== k)
}

// ── applying: the server's one decision ──────────────────────────────────────

export interface FollowEventFilters {
  mode: FollowEventMode
  channels: ReadonlySet<string>
  /** gameKey()s; empty = every game */
  games: ReadonlySet<string>
}

export const NO_FOLLOW_EVENT_FILTERS: FollowEventFilters = Object.freeze({ mode: 'all', channels: new Set<string>(), games: new Set<string>() })

/** the two stored settings, in whatever shape the row holds them, as one filter. A value that is not well formed counts as unset (shows everything). */
export function toFollowEventFilters(channels: unknown, games: unknown): FollowEventFilters {
  const c = normalizeFollowEventChannels(channels)
  const g = normalizeFollowEventGames(games)
  if (!c && !g) return NO_FOLLOW_EVENT_FILTERS
  return {
    mode: c?.mode ?? 'all',
    channels: new Set(c?.list ?? []),
    games: new Set((g ?? []).map(gameKey)),
  }
}

export interface FollowEventLike { type: string; platform?: string; channel?: string; game?: string }

/**
 * Does this follow event reach this person. The channel rule applies to every kind of line; the games rule only
 * to a game switch (`follow:stream:update`), so a favourite channel going live still shows whatever it plays.
 */
export function followEventWanted(f: FollowEventFilters, evt: FollowEventLike): boolean {
  const key = followEventKey(evt.platform, evt.channel)
  if (f.mode === 'only' ? !key || !f.channels.has(key) : !!key && f.channels.has(key)) return false
  if (f.games.size > 0 && evt.type === 'follow:stream:update') return f.games.has(gameKey(evt.game))
  return true
}
