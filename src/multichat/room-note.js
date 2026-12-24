// A connected twitch streamer's poll and prediction, as the server words them (stream:poll, stream:prediction).
// On the streamer's own twitch page the page's feed says the opening too (heatsync-hermes-event), so an opening
// is drawn once, by whichever said it first. A lock and an end only come from the server.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).

const NOTE_MAX = 600 // the server's words, a frame off the wire: capped again here
const OPENING_TWIN_MS = 60000
const openingsSaid = new Map() // 'channel\0event-poll|event-pred' -> { from, at }
const OPENINGS_SAID_MAX = 200

/** true when the other feed already drew this opening; else notes that `from` drew it */
function openingAlreadySaid(channel, eventClass, from, now = Date.now()) {
  const key = `${String(channel).toLowerCase()}\0${eventClass}`
  const said = openingsSaid.get(key)
  if (said && said.from !== from && now - said.at < OPENING_TWIN_MS) return true
  openingsSaid.delete(key)
  openingsSaid.set(key, { from, at: now })
  if (openingsSaid.size > OPENINGS_SAID_MAX) openingsSaid.delete(openingsSaid.keys().next().value)
  return false
}
