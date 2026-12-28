// The went-live / switched-to / went-offline rows of the channels open as tabs, read from the live-status poll as
// well as from the room's frames: a room's frame can be missing, or come with no previous game. What changed between
// two answers is told as the same stream_event a frame makes; noteStreamGame, sessionWentLiveSeen and the 60s text
// dedup keep a frame and an answer from saying one event twice. No import/export: concatenated into the multichat bundle.

// platform/channel -> { on: live at the last answer, game: its game ('' = not known yet), miss: answers in a row it was left out of }
const tabRows = new Map()
const TAB_ROWS_MAX = 512

// the page's one stream-event handler (main.js), set where it is made: a poll-made row and a followed-channel line for a
// channel open as a tab go through it like the room's own frame, so one change is one row
let roomStreamEvent = null

/** wrap the stream_event handler: every frame it takes also moves the book, and the poll can reach it */
function keepPolledStreamEvent(handler) {
  roomStreamEvent = (msg) => {
    const e =
      msg?.type === 'stream_event' && !msg.polled && tabRows.get(`${msg.platform}/${String(msg.channel).toLowerCase()}`)
    if (e && msg.eventType === 'stream:online') Object.assign(e, { on: true, miss: 0, game: msg.game || e.game })
    else if (e && msg.eventType === 'stream:offline') Object.assign(e, { on: false, miss: 0 })
    return handler(msg)
  }
  return roomStreamEvent
}

/** channels still open keep a place in the book (a Set of platform/channel) */
function keepTabRows(open) {
  for (const k of tabRows.keys()) if (!open.has(k)) tabRows.delete(k)
}

/**
 * One platform's live-status answer for the open tabs' names: the first answer only starts the book, then a go-live,
 * a game change and a sign-off (two answers in a row without it) go through the stream_event handler. A cold lookup
 * names its game a read later: learned, never a switch. A name the server could not check (`unknownKeys`) is left as it was.
 */
function tellTabRows(platform, asked, liveNames, games, unknownKeys) {
  if (!asked?.length || !Array.isArray(liveNames)) return
  const liveSet = new Set(liveNames.map((n) => String(n).toLowerCase()))
  for (const raw of asked) {
    const channel = String(raw).toLowerCase()
    if (unknownKeys?.includes(`${platform}:${channel}`)) continue
    const k = `${platform}/${channel}`
    const on = liveSet.has(channel)
    const game = games?.[channel] || ''
    const e = tabRows.get(k)
    const say = (eventType, g, prevGame) =>
      roomStreamEvent?.({
        type: 'stream_event',
        polled: true,
        vetted: true,
        title: '',
        eventType,
        platform,
        channel,
        game: g,
        prevGame,
      })
    if (!e) {
      if (tabRows.size < TAB_ROWS_MAX) tabRows.set(k, { on, game, miss: 0 })
    } else if (on) {
      e.miss = 0
      if (!e.on) {
        Object.assign(e, { on, game })
        say('stream:online', game, '')
      } else if (game) {
        const prev = e.game
        e.game = game
        if (prev && prev !== game) say('stream:update', game, prev)
      }
    } else if (e.on && ++e.miss >= 2) {
      Object.assign(e, { on: false, miss: 0 })
      say('stream:offline', '', '')
    }
    if (on) seedStreamGame(platform, channel, game)
  }
}
