// The went-live / switched-to / went-offline rows of the channels open as tabs, read from heatsync's public
// live-status answer (the tab dots' 90s poll) as well as from the room's frames. A room's frame comes only when the
// server can watch that channel, and its "previous game" is empty whenever the worker that took the edit had never
// seen the channel, which noteStreamGame calls a first game: no row. So a channel's switch could reach the desktop
// app (it reads the same answer) and never reach this chat. What changed between two answers is told here, as the
// same stream_event a frame makes, and the existing one-row guards (noteStreamGame, sessionWentLiveSeen, the 60s
// text dedup) keep a frame and a poll from saying one event twice.
//
// Pure: no net, no clock, no DOM. No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).

/** answers in a row a live channel may be left out of before it is called signed off: one short answer is not a stream ending */
const TAB_ROWS_GONE_AFTER = 2
const TAB_ROWS_MAX_KEYS = 512

function createTabRows() {
  // channels a good answer has been read for: the first one only starts the book (already live is no news)
  const seen = new Set()
  // who was live at the last answer, with the game they were on ('' = not known yet)
  const live = new Map()
  // answers in a row each live channel was left out of
  const missed = new Map()
  const keyOf = (platform, channel) => `${platform}/${String(channel || '').toLowerCase()}`

  return {
    /**
     * One live-status answer for one platform: the names asked, the ones live among them, the games it named
     * (name -> game) and the names it could not check (left as they were).
     * @returns {Array<{eventType: string, platform: string, channel: string, game: string, prevGame: string}>}
     */
    answer(platform, asked, liveNames, games, unknown) {
      const out = []
      const liveSet = new Set(liveNames.map((n) => String(n).toLowerCase()))
      for (const raw of asked) {
        const name = String(raw).toLowerCase()
        if (unknown?.has(name)) continue
        const k = keyOf(platform, name)
        const on = liveSet.has(name)
        const game = (games && games[name]) || ''
        if (!seen.has(k)) {
          if (seen.size >= TAB_ROWS_MAX_KEYS) continue
          seen.add(k)
          if (on) live.set(k, game)
          continue
        }
        const old = live.get(k)
        if (old === undefined) {
          if (on) {
            missed.delete(k)
            live.set(k, game)
            out.push({ eventType: 'stream:online', platform, channel: name, game, prevGame: '' })
          }
        } else if (on) {
          missed.delete(k)
          // no game named this time: the one held stays, so it cannot flip back and forth
          if (!game) continue
          // a cold lookup names the game a read later: learned, never a switch
          if (!old) live.set(k, game)
          else if (old !== game) {
            live.set(k, game)
            out.push({ eventType: 'stream:update', platform, channel: name, game, prevGame: old })
          }
        } else {
          const n = (missed.get(k) || 0) + 1
          if (n >= TAB_ROWS_GONE_AFTER) {
            missed.delete(k)
            live.delete(k)
            out.push({ eventType: 'stream:offline', platform, channel: name, game: '', prevGame: '' })
          } else missed.set(k, n)
        }
      }
      return out
    },

    /** a frame said the channel went live or offline: the book follows, so a later answer does not say it again */
    heard(msg) {
      const k = keyOf(msg.platform, msg.channel)
      // only a channel the book already reads (a tab's): a frame before the first answer is that answer's baseline
      if (!seen.has(k)) return
      if (msg.eventType === 'stream:online') {
        live.set(k, msg.game || live.get(k) || '')
        missed.delete(k)
      } else if (msg.eventType === 'stream:offline') {
        live.delete(k)
        missed.delete(k)
      }
    },

    /** only channels still open keep a place in the book */
    keep(isOpen) {
      for (const k of seen) if (!isOpen(k)) seen.delete(k)
      for (const k of live.keys()) if (!isOpen(k)) live.delete(k)
      for (const k of missed.keys()) if (!isOpen(k)) missed.delete(k)
    },
    keyOf,
  }
}

const tabRows = createTabRows()

// the page's one stream-event handler (main.js), set where it is made; a poll-made row goes through it like a frame
let polledStreamEvent = null

/** wrap the stream_event handler: every frame it takes also moves the book, and the poll can reach it */
function keepPolledStreamEvent(handler) {
  polledStreamEvent = handler
  return (msg) => {
    if (msg?.type === 'stream_event' && !msg.polled) tabRows.heard(msg)
    return handler(msg)
  }
}

/**
 * One platform's live-status answer for the open tabs' names: the rows it makes go through the stream_event
 * handler, and each live game it names is learned (never over one a frame already told).
 * @param {'twitch'|'kick'} platform
 * @param {string[]} asked
 * @param {string[]} liveNames
 * @param {Record<string, string>} [games] name -> game
 * @param {string[]} [unknown] names the server could not check: left as they were
 */
function tellTabRows(platform, asked, liveNames, games, unknown) {
  if (!asked?.length || !Array.isArray(liveNames)) return
  const rows = tabRows.answer(
    platform,
    asked,
    liveNames,
    games,
    new Set((unknown || []).map((n) => String(n).toLowerCase())),
  )
  for (const r of rows) polledStreamEvent?.({ type: 'stream_event', polled: true, title: '', ...r })
  for (const n of liveNames) seedStreamGame(platform, n, games?.[String(n).toLowerCase()])
}
