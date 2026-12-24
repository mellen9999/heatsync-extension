// emote-ticket-send.js — a send from an extension signed out of heatsync files its picks with the server first, and
// every leg's line ends with the ticket it hands back (src/lib/emote-ticket.js: the wire form, the shared vectors).
// Anyone reading the line (the extension, the site, the desktop app) asks the server for the picks and draws them,
// so a signed-out sender's emotes reach everyone, with no inventory and no origin POST (those need a login).
//
// Never blocks and never fails a send: the register is capped at TICKET_REGISTER_MS, and a refusal, a timeout or a
// 429 sends the line plain, as it went before. Signed in is untouched (no ticket: the server stamps the line).
//
// The hello ticket: a person signed out who sends no pick still shows up as a heatsync user. The first line they send
// each day (per chat identity they send as) carries a ticket with no picks (POST body {refs: {}, hello: true}); the
// server answers it 200 {refs: {}} and every viewer knows the sender uses heatsync. A line with picks carries a ticket
// already, so it counts as the day's hello.
//
// The off switch: hs_share_emotes (settings-schema.js, this device only). Off, a signed-out send files nothing, says no
// hello and the line leaves exactly as typed. It is read from storage at each send, never from the settings cache (a
// send in the page's first moments would see the default), and a read that fails counts as off.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES); hsAuthToken, lawStored, api,
// safeSendMessage, CHAT_MAX_LEN and sendCost (send-targets.js) are bundle globals, as are the lib's parseTicketId
// and withTicket.

const TICKET_REGISTER_MS = 1500 // the add wait's own cap (input.js EMOTE_ADD_SEND_WAIT_MS): a cold catalog lookup is ~0.6s, plus the background hop
const TICKET_KEEP_MS = 90 * 60_000 // under the server's 2h
/** refs (as JSON) -> { at, ask: Promise<number|null> } */
const ticketAsks = new Map()
const TICKET_MAX_REFS = 40

const HELLO_DAY_KEY = 'hs_hello_day' // { "<platform>:<name>": "YYYY-MM-DD" } in chrome.storage.local
const SHARE_EMOTES_KEY = 'hs_share_emotes' // false = file nothing
const HELLO_DAY_MAX = 12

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
async function registerEmoteTicket(refs, extra) {
  // The ask outlives the wait: its late answer is the next line's ticket for these picks (the server holds it 2h), and a
  // repeat while it is in flight joins it. A refusal is dropped, so the next line asks again.
  const key = JSON.stringify(refs) + (extra ? JSON.stringify(extra) : '')
  let held = ticketAsks.get(key)
  if (!held || Date.now() - held.at > TICKET_KEEP_MS) {
    const ask = safeSendMessage({
      type: 'api_fetch',
      path: '/api/emote-tickets',
      method: 'POST',
      auth: false,
      body: { refs, ...extra },
    })
      .then((res) => (res?.ok === false ? null : parseTicketId(res?.data?.id ?? res?.id)))
      .catch(() => null)
      .then((id) => {
        if (id === null) ticketAsks.delete(key)
        return id
      })
    ticketAsks.set(key, (held = { at: Date.now(), ask }))
    if (ticketAsks.size > 20) ticketAsks.delete(ticketAsks.keys().next().value)
  }
  let timer
  try {
    return await Promise.race([held.ask, new Promise((r) => (timer = setTimeout(r, TICKET_REGISTER_MS, null)))])
  } finally {
    clearTimeout(timer)
  }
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
  const ticketed = withTicket(wire, ticket)
  // the ticketed line is costed the way the platform counts it (send-targets.js sendCost: kick = graphemes + 2048 bytes)
  return sendCost(platform, ticketed) <= CHAT_MAX_LEN[platform] ? ticketed : wire
}

/** the chat identities a line goes out as: ['twitch:name', ...], one per leg being sent to */
function helloIdentities(legs) {
  const out = []
  for (const p of ['twitch', 'kick', 'youtube']) {
    if (legs?.[p]) out.push(`${p}:${(typeof selfNamesFor === 'function' && selfNamesFor(p)[0]) || ''}`)
  }
  return out
}

// the promise-returning storage (api is the browser alias: firefox's chrome.* is callback-only)
const helloStore = () => (typeof api !== 'undefined' ? api : chrome).storage.local
const helloToday = () => new Date().toISOString().slice(0, 10)

/** the share switch and the day's hello stamps, in one read: { share, stamps }. A failed read shares nothing. */
async function helloState() {
  try {
    const got = await helloStore().get([SHARE_EMOTES_KEY, HELLO_DAY_KEY])
    const v = got?.[HELLO_DAY_KEY]
    return {
      share: got?.[SHARE_EMOTES_KEY] !== false,
      stamps: v && typeof v === 'object' && !Array.isArray(v) ? v : {},
    }
  } catch (_) {
    return { share: false, stamps: {} }
  }
}

/** file a hello with the server: the ticket number, or null (refused, slow, no answer). Shares the pick path's wait. */
const registerHelloTicket = () => registerEmoteTicket({}, { hello: true })

/** the line has gone out with a ticket: every identity it went as has said hello today */
async function noteHelloSent(ids, stamps) {
  try {
    const next = { ...stamps }
    for (const id of ids) next[id] = helloToday()
    // keep the newest few: a person sends as a handful of identities
    const keep = Object.entries(next)
      .sort((a, b) => (a[1] < b[1] ? 1 : -1))
      .slice(0, HELLO_DAY_MAX)
    await helloStore().set({ [HELLO_DAY_KEY]: Object.fromEntries(keep) })
  } catch (_) {}
}

/**
 * The ticket for a signed-out send (null at once when signed in or not yet known, and null with the share switch
 * off): this line's picks when it has any, else a hello when an identity it goes as has not said hello today, else
 * null. Never throws, never waits past the register cap.
 * @param {{refs?: object, picked?: string[]}} shipped
 * @param {{twitch?: boolean, kick?: boolean, youtube?: boolean}} legs
 * @returns {Promise<number|null>}
 */
async function signedOutTicket(shipped, legs) {
  if (!hsSignedOutKnown()) return null
  const { share, stamps } = await helloState()
  if (!share) return null
  const ids = helloIdentities(legs)
  const refs = ticketRefsOf(shipped)
  const due = ids.some((id) => stamps[id] !== helloToday())
  if (!refs && !due) return null
  const ticket = refs ? await registerEmoteTicket(refs) : await registerHelloTicket()
  if (ticket !== null) await noteHelloSent(ids, stamps)
  return ticket
}
