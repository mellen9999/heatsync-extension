// emote-ticket-read.js — a line that ends with a ticket (src/lib/emote-ticket.js, filed by a sender signed out of
// heatsync) is read here. The ticket id rides the row (m.ticket, stripped from the text at ingest); this asks the
// server what it holds (one GET per ticket, kept), and feeds the answer into the row's hsEmotes: the law's PICK tier
// (no `nm`), so the sender's santa copy beats the room's plain one, for the words the line really holds.
//
// A live row waits up to TICKET_HOLD_MS for the answer and draws once (isMsgFiltered holds it meanwhile, the way
// hs-origins.js holds your own echo); a late answer repaints the row; a 404, a refusal or a timeout draws plain.
// An old row (history) never waits: it draws as it is and repaints when the answer lands.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES); safeSendMessage,
// scheduleMergedRender, queueImmediateReprocess, resolveSenderEmoteKey, hsMarksNoteKnown and hsMarksRepaint are bundle
// globals, as is the lib's ticketRefsToEmotes. A 200 with empty refs (the hello ticket) is a real answer, kept.

const TICKET_HOLD_MS = 400
const TICKET_LIVE_MS = 10_000 // a row older than this when first seen is history: it never waits
const TICKET_CACHE_MAX = 500
const TICKET_FETCH_MS = 4000

/** ticket id -> { refs: object|null (the server's answer), at } once answered; the promise while it is out */
const ticketAnswers = new Map()
const ticketWaiting = new Map() // ticket id -> rows to repaint when it lands

function ticketKeep(id, value) {
  if (ticketAnswers.size >= TICKET_CACHE_MAX && !ticketAnswers.has(id)) {
    ticketAnswers.delete(ticketAnswers.keys().next().value)
  }
  ticketAnswers.set(id, value)
}

/** adopt an answer on a row: additive by name (an existing ref of the row stays), true when the row gained */
function ticketAdopt(m, refs) {
  const got = ticketRefsToEmotes(refs, m.text || '')
  let gained = false
  if (!got) return false
  for (const n of Object.keys(got)) {
    if (m.hsEmotes && Object.hasOwn(m.hsEmotes, n)) continue
    m.hsEmotes ||= {}
    Object.defineProperty(m.hsEmotes, n, { value: got[n], enumerable: true, writable: true, configurable: true })
    gained = true
  }
  return gained
}

/** a real ticket (even a hello one, with no refs) means its sender uses heatsync: known to this tab (nothing draws it since the flame went) */
function ticketMarkSender(m) {
  const key = typeof resolveSenderEmoteKey === 'function' ? resolveSenderEmoteKey(m) : null
  if (!key || !hsMarksNoteKnown(key)) return false
  hsMarksRepaint(new Set([key.startsWith('twitch:') ? key.slice(7) : key]))
  return true
}

function ticketFetch(id) {
  let timer
  return Promise.race([
    safeSendMessage({ type: 'api_fetch', path: `/api/emote-tickets/${id}`, auth: false }),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), TICKET_FETCH_MS)
    }),
  ])
    .then((res) => {
      const refs = res && res.ok !== false ? (res.data?.refs ?? res.refs) : null
      // a 404 is final (the ticket never existed or has lapsed); a failure is tried again by the next row
      if (refs && typeof refs === 'object') ticketKeep(id, { refs })
      else if (res && res.status === 404) ticketKeep(id, { refs: null })
      else ticketAnswers.delete(id)
      return ticketAnswers.get(id)?.refs ?? null
    })
    .catch(() => {
      ticketAnswers.delete(id)
      return null
    })
    .finally(() => clearTimeout(timer))
}

function ticketLanded(id, refs) {
  const rows = ticketWaiting.get(id)
  ticketWaiting.delete(id)
  let gained = false
  for (const m of rows || []) {
    m.ticketHeldUntil = 0
    if (refs) ticketMarkSender(m)
    if (refs && ticketAdopt(m, refs)) {
      m._renderedHtml = null
      gained = true
    }
    m.ticketDone = true
  }
  if (typeof scheduleMergedRender === 'function') scheduleMergedRender()
  if (gained && typeof queueImmediateReprocess === 'function') queueImmediateReprocess()
}

/**
 * true while this row waits for its ticket's answer; the check itself starts the lookup, adopts a kept answer, and
 * lets go once the answer is in or the wait is over. Cheap and sync for every row without a ticket.
 */
function ticketHeld(m) {
  if (!m?.ticket || m.ticketDone) return false
  const kept = ticketAnswers.get(m.ticket)
  if (kept) {
    m.ticketDone = true
    if (kept.refs) {
      ticketMarkSender(m)
      if (ticketAdopt(m, kept.refs)) m._renderedHtml = null
    }
    return false
  }
  const now = Date.now()
  if (m.ticketHeldUntil === undefined) {
    const live = !m.time || now - m.time < TICKET_LIVE_MS
    m.ticketHeldUntil = live ? now + TICKET_HOLD_MS : 0
    const first = !ticketWaiting.has(m.ticket)
    if (first) ticketWaiting.set(m.ticket, new Set())
    ticketWaiting.get(m.ticket).add(m)
    if (first) {
      const id = m.ticket
      ticketFetch(id).then((refs) => ticketLanded(id, refs))
    }
    if (live) setTimeout(() => scheduleMergedRender?.(), TICKET_HOLD_MS + 20)
  }
  return m.ticketHeldUntil > now
}

// the background's relay strips the line and hands the ticket over on its own; the page's own tap still carries it
// in the text. Either way it rides the row (emote-ticket-read.js resolves it).
function ytRowTicket(msg) {
  return typeof msg.ticket === 'string' && msg.ticket ? msg.ticket : ticketIdOf(msg.text)
}
