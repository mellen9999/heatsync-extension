// live-picks.js — a sender's pick, told live. The server files what a heatsync sender's line was SENT with the
// moment it witnesses the line and tells the room (`chat:refs`); the background puts the pick on the ring's copy of
// the line (09-irc.js bgIrcLivePick) and relays `bg_irc_pick` here. This puts it on the row this tab holds and
// redraws that one row: the law's PICK tier, which outranks the room's own emote of the same word. Without it a
// viewer's only sources were the room and the sender's inventory, so a christmas YEPPERS in a room with another
// YEPPERS drew as the room's until a reload (nl_kripp, 2026-12-07), signed in or not.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES); irc and
// queueImmediateReprocess are bundle globals.

/** adopt a pick on a row: it replaces what the row holds under that name unless it is the same picture; true when the row changed */
function livePickAdopt(m, hs) {
  let changed = false
  for (const n of Object.keys(hs)) {
    const have = m.hsEmotes && Object.hasOwn(m.hsEmotes, n) ? m.hsEmotes[n] : null
    if (have && have.url === hs[n].url && !!have.gone === !!hs[n].gone && !have.nm) continue
    if (!m.hsEmotes) m.hsEmotes = {}
    // defined, never assigned: a word called __proto__ is a name
    Object.defineProperty(m.hsEmotes, n, { value: hs[n], enumerable: true, writable: true, configurable: true })
    changed = true
  }
  return changed
}

/** one `bg_irc_pick` {channel, id, hsEmotes} */
function hsLivePick(msg) {
  if (!msg?.id || !msg.hsEmotes || typeof msg.hsEmotes !== 'object') return
  const ch = String(msg.channel || '').toLowerCase()
  // twitch's rows, then kick's (a kick line's pick is told the same way)
  for (const src of [typeof irc !== 'undefined' ? irc : null, typeof kickChat !== 'undefined' ? kickChat : null]) {
    const rows = src?.getMessages ? src.getMessages(ch) : null
    if (!rows) continue
    for (const m of rows) {
      if (!m || m.id !== msg.id) continue
      if (livePickAdopt(m, msg.hsEmotes)) {
        m._renderedHtml = null
        if (typeof queueImmediateReprocess === 'function') queueImmediateReprocess()
      }
      return
    }
  }
}
