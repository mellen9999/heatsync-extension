// emote-ticket-send.js — a send from an extension signed out of heatsync files its picks with the server first, and
// every leg's line ends with the ticket it hands back (src/lib/emote-ticket.js: the wire form, the shared vectors).
// Anyone reading the line (the extension, the site, the desktop app) asks the server for the picks and draws them,
// so a signed-out sender's emotes reach everyone, with no inventory and no origin POST (those need a login).
//
// Never blocks and never fails a send: the register is capped at TICKET_REGISTER_MS, and a refusal, a timeout or a
// 429 sends the line plain, as it went before. Signed in is untouched (no ticket: the server stamps the line).
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES); hsAuthToken, lawStored,
// safeSendMessage and CHAT_MAX_LEN (send-targets.js) are bundle globals, as are the lib's parseTicketId,
// withTicket and TICKET_UNITS.

const TICKET_REGISTER_MS = 1500 // the add wait's own cap (input.js EMOTE_ADD_SEND_WAIT_MS): a cold catalog lookup is ~0.6s, plus the background hop
const TICKET_KEEP_MS = 90 * 60_000 // under the server's 2h
const TICKET_ASKS_MAX = 20
/** refs (as JSON) -> { at, ask: Promise<number|null> } */
const ticketAsks = new Map()
const TICKET_MAX_REFS = 40

/** true only when the login is KNOWN gone (hsAuthToken === false), never while it is still being read (null) */
function hsSignedOutKnown() {
  return typeof hsAuthToken !== 'undefined' && hsAuthToken === false
}

/**
 * The refs a ticket carries: this line's picks (the emotes a viewer cannot read back from the room), as the server
 * stores them ({name: {p, id, a?}}), or undefined when the line has none.
 * @param {{refs?: object, picked?: string[]}} shipped what lawShip made of the line
 */
function ticketRefsOf(shipped) {
  if (!shipped?.refs || !shipped.picked?.length) return undefined
  // a name can be anything, __proto__ included: entries in, never `=`
  const picks = Object.fromEntries(
    shipped.picked
      .filter((n) => shipped.refs[n])
      .slice(0, TICKET_MAX_REFS)
      .map((n) => [n, shipped.refs[n]]),
  )
  return lawStored(picks)
}

/**
 * File picks with the server (through the background: heatsync.org has no CORS for a page). Resolves to the ticket
 * number, or null when the server said no, did not answer in time, or answered with something that is no ticket.
 * @returns {Promise<number|null>}
 */
async function registerEmoteTicket(refs) {
  // The ask is kept past the cap: a late answer is still a good ticket (the server holds it 2h), so the next line with
  // these very picks takes it at once, and a repeat while it is in flight joins it, never asks twice.
  const key = JSON.stringify(refs)
  let held = ticketAsks.get(key)
  if (!held || Date.now() - held.at > TICKET_KEEP_MS) {
    const ask = safeSendMessage({
      type: 'api_fetch',
      path: '/api/emote-tickets',
      method: 'POST',
      auth: false,
      body: { refs },
    })
      .then((res) => (!res || res.ok === false ? null : parseTicketId(res.data?.id ?? res.id)))
      .catch(() => null)
      .then((id) => {
        if (id === null && ticketAsks.get(key)?.ask === ask) ticketAsks.delete(key) // a refusal is asked again next time
        return id
      })
    held = { at: Date.now(), ask }
    ticketAsks.delete(key) // re-filed last: the oldest is the first dropped
    ticketAsks.set(key, held)
    if (ticketAsks.size > TICKET_ASKS_MAX) ticketAsks.delete(ticketAsks.keys().next().value)
  }
  let timer
  try {
    return await Promise.race([
      held.ask,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), TICKET_REGISTER_MS)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The refs to file for this send, or undefined: only when signed out (known), and only when the line has picks.
 * Sync, so a send with nothing to file never waits.
 */
function signedOutTicketRefs(shipped) {
  return hsSignedOutKnown() ? ticketRefsOf(shipped) : undefined
}

/**
 * `wire` as one platform's line with the ticket on its end (before a dup-bypass char, inside a /me wrapper), or `wire`
 * as it is when there is no ticket or the line has no room for it under the platform's cap.
 * @param {string} wire
 * @param {number|null} ticket
 * @param {'twitch'|'kick'|'youtube'} platform
 */
function ticketedWire(wire, ticket, platform) {
  if (ticket === null || ticket === undefined) return wire
  return wire.length + TICKET_UNITS <= CHAT_MAX_LEN[platform] ? withTicket(wire, ticket) : wire
}
