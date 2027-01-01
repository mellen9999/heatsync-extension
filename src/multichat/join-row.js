// One stream start is ONE row, whichever platforms tell it. The first platform to report draws its row at once;
// another platform telling the same person's same news (a go-live, or a switch into the same game) inside
// JOIN_MS adds its mark to that row in place: no second row, no jump, the first title and game stay. Past the
// window the other platform's news is a row of its own. The row keeps the platforms besides its own in `also`.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).

const JOIN_MS = 10 * 60 * 1000 // how long after a row was drawn another platform's telling of it still joins it
const JOIN_SCAN = 400 // how far back a buffer is looked at for the row: it is recent
const JOIN_ORDER = ['twitch', 'kick', 'youtube'] // the one order the marks wear: [T][K][Y]

// the words after the channel (`◆ went live — Doom`): what a switch to the same game says on every platform
const joinBody = (text) => {
  const at = String(text || '').indexOf('◆')
  return at < 0 ? '' : String(text).slice(at)
}

// the platforms a row stands for, in the one order: its own and the ones that joined
function joinedPlatforms(first, also) {
  const mine = streamEventPlatform(first)
  const set = new Set(/** @type {string[]} */ ([mine, ...(Array.isArray(also) ? also.map(streamEventPlatform) : [])]))
  return JOIN_ORDER.filter((p) => set.has(p))
}

// the marks of a row two or more platforms told: [T][K], on any tab (a lone platform's row keeps its setting); `ref` is
// what a youtube mark can link to (yt-mark-ref.js)
/** @param {any} [ref] */
function joinedMarksHtml(first, also, host, ref = null) {
  return joinedPlatforms(first, also)
    .map((p) => platformMarkHtml(p, { enabled: true, host, ref }))
    .join('')
}

// two rows of the one telling: the same words on the same platform (a repeat). Another platform's row of the same
// words is its own row once the window has passed, so a buffer holding the first does not swallow it
const sameRow = (m, evt) =>
  m.type === 'stream-event' &&
  m.text === evt.text &&
  !m.histWentLive &&
  streamEventPlatform(m.platform) === streamEventPlatform(evt.platform)

/**
 * The open row this telling joins, with its platform added (`also`, `_rev` moves so the render rebuilds that one
 * line). `buffers` are the rings the row may be in, `names` the person's channels (the frame's own and the live
 * leg the worker named). false = no row to join: the caller draws a row of its own.
 */
function joinStreamRow(buffers, names, evt, now = Date.now()) {
  const kind = evt.eventClass?.includes('event-online')
    ? 'online'
    : evt.eventClass?.includes('event-update')
      ? 'update'
      : ''
  if (!kind) return false
  const plat = streamEventPlatform(evt.platform)
  const body = joinBody(evt.text)
  const seen = new Set()
  for (const b of buffers) {
    const rows = b?.tail?.(JOIN_SCAN) || []
    for (let i = rows.length - 1; i >= 0; i--) {
      const m = rows[i]
      if (seen.has(m) || m?.type !== 'stream-event' || m.histWentLive) continue
      seen.add(m)
      if (!m.eventClass?.includes(`event-${kind}`) || !names.has(String(m.channel || '').toLowerCase())) continue
      if (!(now - (m.time || 0) < JOIN_MS)) continue
      if (joinedPlatforms(m.platform, m.also).includes(plat)) continue
      if (kind === 'update' && joinBody(m.text) !== body) continue
      m.also = joinedPlatforms(m.platform, [...(m.also || []), plat]).filter(
        (p) => p !== streamEventPlatform(m.platform),
      )
      // the youtube mark of the row links to the channel that told it, when the row's own platform is another
      if (plat === 'youtube' && evt.channel) m.alsoYt = String(evt.channel)
      m._rev = (m._rev | 0) + 1
      return m
    }
  }
  return false
}

// the rings the person's row may sit in: their channels', the live tab's, the chat on screen
function joinBuffers(names) {
  const tabCh = currentTab === 'live' ? null : getChannelById(currentTab)
  const all = [...names, getLiveChannel(), tabCh?.twitch, tabCh?.kick]
  const out = []
  for (const n of all) {
    const k = String(n || '').toLowerCase()
    if (k) out.push(irc?.channels?.get(k), kickChat?.channels?.get(k))
  }
  return out.filter(Boolean)
}

/**
 * A went-live / switched-to a frame tells: does it join a row already drawn. `msg.peer` is the channel of the
 * person's other leg the worker saw live (a streamer whose handles differ). true = it joined (the row is saved with
 * its new mark and the chat on screen redrawn): draw nothing, say nothing.
 */
function joinGoLive(msg, channel, eventClass, text) {
  const names = new Set([channel, String(msg.peer || '').toLowerCase()].filter(Boolean))
  const row = joinStreamRow(joinBuffers(names), names, { eventClass, text, platform: msg.platform, channel })
  if (!row) return false
  saveStreamEvent(row)
  renderMessages(currentTab)
  return true
}

// A go-live and the switch into the game it names are one stream start, however they reach the page (the room's frame, a
// followed channel's line, the poll, history): one line, the went-live one (isStartEcho, stream-line-ids.js). A real
// switch later, or into any other game, is never held back.
const echoRow = (msg, channel, eventClass, text) => ({
  type: 'stream-event',
  eventClass,
  text,
  channel,
  time: Date.now(),
  ...(streamEventPlatform(msg.platform) === 'twitch' ? {} : { platform: streamEventPlatform(msg.platform) }),
})

/**
 * A switch a frame tells that only echoes a go-live already on screen: true = draw nothing. A go-live a frame tells
 * takes the switch rows it makes a second line out of the chats first (the switch came ahead of it).
 */
function echoGoLive(msg, channel, eventClass, text) {
  const names = new Set([channel, String(msg.peer || '').toLowerCase()].filter(Boolean))
  const row = echoRow(msg, channel, eventClass, text)
  if (eventClass.includes('event-update')) return joinBuffers(names).some((b) => isStartEcho(b.getAll(), row))
  if (eventClass.includes('event-online') && dropStartEchoes(joinBuffers(names), row)) renderMessages(currentTab)
  return false
}

/** take the switch rows a went-live row echoes out of these rings and out of storage; how many went */
function dropStartEchoes(buffers, live) {
  let dropped = 0
  for (const b of buffers) {
    const all = b.getAll()
    const gone = startEchoRows(all, live)
    if (!gone.length) continue
    const keep = all.filter((m) => !gone.includes(m))
    b.clear()
    for (const m of keep) b.push(m)
    for (const m of gone) forgetStreamEvent(m)
    dropped += gone.length
  }
  if (dropped) {
    try {
      _dropAllTabCaches()
    } catch {}
  }
  return dropped
}
