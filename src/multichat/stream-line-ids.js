// What a stream line needs from its frame: the streamer's own id (validated per
// platform), the stream's title, how a went-live / switched-to row is worded on screen
// and the went-live row a twitch tab's history gets at the stream's start.
// Pure, so the tests import it; the bundle concatenates it with the other modules.

/**
 * The streamer's id on the line's own platform, from a server frame — hostile
 * input, so it is checked against the shape each platform really uses and
 * dropped (empty string) when it does not match. Twitch and kick ids are digits;
 * a youtube channel id is UC plus 22 chars.
 * @param {unknown} platform raw event platform
 * @param {unknown} raw
 * @returns {string}
 */
export function streamEventUserId(platform, raw) {
  const id = typeof raw === 'number' && Number.isSafeInteger(raw) ? String(raw) : raw
  if (typeof id !== 'string') return ''
  if (/^(youtube|yt)$/i.test(String(platform))) return /^UC[A-Za-z0-9_-]{22}$/.test(id) ? id : ''
  return /^\d{1,20}$/.test(id) ? id : ''
}

/**
 * The went-live row a twitch tab's history gets at the stream's own start time:
 * null unless the stream is live, started in the past, and the loaded history
 * reaches back that far (a row older than the oldest line shown would just sit
 * stranded at the top). The id is stable per stream, so a second answer can
 * never double it.
 * @param {string} channel lowercase login
 * @param {{ start: number, game?: string, userId?: unknown }} info start = ms epoch
 * @param {number} oldest time of the oldest line in the tab (0/NaN = none loaded)
 * @param {number} [now]
 */
export function historyWentLiveEvent(channel, info, oldest, now = Date.now()) {
  const start = Number(info?.start)
  if (!channel || !Number.isFinite(start) || start <= 0 || start > now) return null
  if (!Number.isFinite(oldest) || oldest <= 0 || oldest > start) return null
  const game = String(info.game || '').slice(0, 200)
  return {
    type: 'stream-event',
    eventClass: 'event-online',
    text: `[${channel}] \u25C6 ${game ? `went live \u2014 ${game}` : 'went live'}`,
    channel,
    actor: null,
    time: start,
    id: `went-live:${channel}:${start}`,
    color: '',
    userId: streamEventUserId('twitch', info.userId),
    histWentLive: true,
  }
}

const STREAMER_IDS_MAX = 500
const streamerIds = new Map() // 'platform/channel' -> the id a row of that streamer last carried

/**
 * The streamer's id for a stream row: the row's own, else the one an earlier row of the same channel on the same
 * platform carried. A frame without one (the poll's, a switch's) then names the streamer with the same badges, paint
 * and colour as the go-live line beside it, not bare until a lookup answers.
 * @param {string} platform
 * @param {string} channel
 * @param {string} id the row's own, already checked (streamEventUserId)
 * @returns {string}
 */
export function streamerIdFor(platform, channel, id) {
  const key = `${platform}/${String(channel || '').toLowerCase()}`
  if (!id) return streamerIds.get(key) || ''
  streamerIds.delete(key)
  streamerIds.set(key, id)
  if (streamerIds.size > STREAMER_IDS_MAX) streamerIds.delete(streamerIds.keys().next().value)
  return id
}

/** The most characters of a stream's title a row keeps (twitch's own cap is 140). */
const TITLE_MAX = 140

/**
 * The stream's title as a row keeps it: a frame's words (hostile input), one line, capped.
 * @param {unknown} raw
 * @returns {string}
 */
export function streamEventTitle(raw) {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX) : ''
}

/** the words of a went-live / switched row without its `[channel] ◆ ` lead */
const wordsOf = (text) =>
  String(text || '')
    .replace(/^\[[^\]]+\]\s*/, '')
    .replace(/^\u25C6\s*/, '')

// a switch row is worded `switched — game`; rows stored before that read `switched to game`
const SWITCH_WORDS = /^switched(?: to| \u2014) (.+)$/

/**
 * How a went-live / switched row reads, as the terminal draws it: `● went live — game`, the dot and
 * the words green, then ` · ` dim and the stream's title in white; `● switched — game` the same shape in cyan, no title. Null for
 * every other row. Stored rows predate the title field: they draw without one, and the older `switched to game` wording draws as the new one.
 * @param {string} [eventClass]
 * @param {string} [text] the row's text, `[channel] ◆ went live — game`
 * @param {string} [title]
 * @returns {{ kind: 'live'|'switch', glyph: string, what: string, title: string }|null}
 */
export function streamRowLook(eventClass, text, title) {
  const classes = String(eventClass || '').split(/\s+/)
  const online = classes.includes('event-online')
  if (!online && !classes.includes('event-update')) return null
  let what = wordsOf(text)
  if (online) {
    if (!what.startsWith('went live')) return null
  } else {
    const game = SWITCH_WORDS.exec(what)?.[1]
    if (!game) return null
    what = `switched \u2014 ${game}`
  }
  return {
    kind: online ? 'live' : 'switch',
    glyph: '\u25CF',
    what,
    title: online ? streamEventTitle(title) : '',
  }
}

/** A switch into the game a go-live named, this close to it (either order), is the go-live's own echo. */
export const START_ECHO_MS = 2 * 60 * 1000

/** which of the two stream-start rows this is, and the game it names (lowercase) */
const startKind = (m) => {
  if (m?.type !== 'stream-event') return null
  const cls = String(m.eventClass || '')
  const what = wordsOf(m.text)
  if (cls.includes('event-online')) {
    return what.startsWith('went live')
      ? {
          kind: 'online',
          game: what
            .replace(/^went live(?: \u2014 )?/, '')
            .trim()
            .toLowerCase(),
        }
      : null
  }
  if (!cls.includes('event-update')) return null
  const game = SWITCH_WORDS.exec(what)?.[1]
  return game ? { kind: 'update', game: game.trim().toLowerCase() } : null
}

const sameStream = (a, b) =>
  String(a.channel || '').toLowerCase() === String(b.channel || '').toLowerCase() &&
  (a.platform || 'twitch') === (b.platform || 'twitch')

/**
 * Is `sw` (a switch row) just the echo of a went-live row in `rows`: the same channel on the same platform, the same game,
 * inside START_ECHO_MS, and no other went-live / switch row for that channel between the two. The rule is "the line the
 * channel last announced already says this game", so a real switch away and back again, or any switch to a game the stream
 * was not already in, is never one. Order does not matter: the switch may come first.
 * @param {any[]} rows a chat's rows
 * @param {any} sw the switch row
 * @returns {boolean}
 */
export function isStartEcho(rows, sw) {
  const me = startKind(sw)
  if (me?.kind !== 'update' || !me.game) return false
  const mine = (rows || []).filter((m) => m !== sw && sameStream(m, sw) && startKind(m))
  for (const live of mine) {
    const k = startKind(live)
    if (k?.kind !== 'online' || k.game !== me.game) continue
    const lo = Math.min(live.time || 0, sw.time || 0)
    const hi = Math.max(live.time || 0, sw.time || 0)
    if (hi - lo > START_ECHO_MS) continue
    if (!mine.some((m) => m !== live && (m.time || 0) >= lo && (m.time || 0) <= hi)) return true
  }
  return false
}

/**
 * The switch rows in `rows` that a went-live row `live` makes a second line (isStartEcho the other way round): the caller
 * takes them out of the chat so only the went-live line stays.
 * @param {any[]} rows
 * @param {any} live the went-live row
 * @returns {any[]}
 */
export function startEchoRows(rows, live) {
  if (startKind(live)?.kind !== 'online') return []
  const all = [...(rows || []).filter((m) => m !== live), live]
  return all.filter((m) => m !== live && startKind(m)?.kind === 'update' && isStartEcho(all, m))
}
