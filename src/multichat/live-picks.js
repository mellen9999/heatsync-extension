// live-picks.js — a sender's pick, told live. The server files what a heatsync sender's line was SENT with the
// moment it witnesses the line and tells the room (`chat:refs`); the background puts the pick on the ring's copy of
// the line (09-irc.js bgIrcLivePick) and relays `bg_irc_pick` here. This puts it on the row this tab holds and
// redraws that one row: the law's PICK tier, which outranks the room's own emote of the same word. Without it a
// viewer's only sources were the room and the sender's inventory, so a christmas YEPPERS in a room with another
// YEPPERS drew as the room's until a reload (nl_kripp, 2026-12-07), signed in or not.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES); irc,
// queueImmediateReprocess, scheduleMergedRender, hsMarksKnown, isSelf and lookupPublicEmote are bundle globals.

// A pick travels apart from its line (the server files it when it witnesses the line, a beat after ours), so a row
// that drew first drew the room's picture and then the sender's: the plain copy, then the christmas one. A live line
// of a known heatsync sender, with a word the room draws, therefore waits up to PICK_HOLD_MS for its pick and draws
// once, as what it is (isMsgFiltered holds it meanwhile, the way a ticket's line is held). A line born with its pick
// (bgIrcHeldPick) never waits; a late pick still repaints the row.
const PICK_HOLD_MS = 350
const PICK_LIVE_MS = 10_000
const PICK_WORDS_MAX = 60

/** could a pick still come for this line: twitch, live, someone else's, a sender seen using heatsync, a word the room draws */
function pickMayCome(m) {
  if (!m.id || m.type || (m.platform && m.platform !== 'twitch') || !m.userId || typeof m.text !== 'string')
    return false
  if (m.time && Date.now() - m.time > PICK_LIVE_MS) return false
  // a line already holding a pick of its own (born with it) has nothing to wait for
  if (m.hsEmotes) for (const n in m.hsEmotes) if (!m.hsEmotes[n]?.nm) return false
  if (isSelf(m) || !hsMarksKnown(m.userId)) return false
  const words = m.text.split(/\s+/, PICK_WORDS_MAX)
  return words.some((w) => w && lookupPublicEmote(w))
}

/**
 * true while this line waits for its pick; the check itself starts the wait and lets go once it is over. Cheap and
 * sync for every line that cannot have one.
 */
function pickHeld(m) {
  if (!m || m.pickDone) return false
  if (m.pickHeldUntil === undefined) {
    if (!pickMayCome(m)) {
      m.pickDone = true
      return false
    }
    m.pickHeldUntil = Date.now() + PICK_HOLD_MS
    setTimeout(() => scheduleMergedRender?.(), PICK_HOLD_MS + 20)
  }
  if (Date.now() < m.pickHeldUntil) return true
  m.pickDone = true
  return false
}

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
  const rows = irc?.getMessages ? irc.getMessages(String(msg.channel || '').toLowerCase()) : null
  if (!rows) return
  for (const m of rows) {
    if (!m || m.id !== msg.id) continue
    const wasHeld = m.pickHeldUntil > 0 && !m.pickDone
    m.pickDone = true
    if (livePickAdopt(m, msg.hsEmotes)) {
      m._renderedHtml = null
      if (typeof queueImmediateReprocess === 'function') queueImmediateReprocess()
    }
    // a line that was waiting for this: it draws now, once, with the pick in hand
    if (wasHeld && typeof scheduleMergedRender === 'function') scheduleMergedRender()
    return
  }
}
