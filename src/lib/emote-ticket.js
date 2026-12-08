// The emote ticket: how a line sent by someone signed out of heatsync still carries the pictures they picked.
// A JS port of the site's shared/emote-ticket.ts; shared/emote-ticket.vectors.json is the contract every client
// runs (tests/emote-ticket-vectors.test.js).
//
// Before such a send the extension files its picks with the server (POST /api/emote-tickets) and gets back a
// ticket id. The line goes out with that ticket on its end as a space and three variation selectors from
// U+E0100–U+E01EF: they draw as nothing in every font checked, twitch keeps at most three of them after one
// character, kick keeps them all, and twitch's duplicate check counts them as a change. Every client that reads a
// line takes the ticket off (stripWireMarks), asks the server for its picks, and draws them for the words that
// are in the line. Only the sender can put a ticket in their own line, so nobody can attach pictures to somebody
// else's.
//
// On the wire: [\x01ACTION ]text[ TICKET][ \u{E0000}][\x01]: the ticket sits before the dup-bypass char and inside
// the /me wrapper.
//
// Plain code-point checks, never a /u range regex: a bundler's rewrite of that range broke once.
// Bundled into the multichat and background scripts like the rest of src/lib (build.js LIB_ORDER, BG_LIB): the
// functions are shared globals there, exports are stripped.

import { cwRefOf } from './emote-cw.js'

const TICKET_BASE = 0xe0100
const TICKET_RADIX = 240

/** How many tickets there are. */
export const TICKET_SPACE = TICKET_RADIX ** 3

/** Code units a ticket adds to a line (a space plus three astral chars): what a sender keeps free under a cap. */
export const TICKET_UNITS = 7

const TICKET_DUP = '\u{E0000}'
const isTicketSel = (/** @type {number|undefined} */ cp) =>
  cp !== undefined && cp >= TICKET_BASE && cp < TICKET_BASE + TICKET_RADIX

// the three selectors and their space at the very end of s, as [a, b, c], or null
function ticketTail(/** @type {string} */ s) {
  const at = s.length - TICKET_UNITS
  if (at < 0 || s.charCodeAt(at) !== 32) return null
  const d = [s.codePointAt(at + 1), s.codePointAt(at + 3), s.codePointAt(at + 5)]
  if (!d.every(isTicketSel)) return null
  return d.map((x) => /** @type {number} */ (x) - TICKET_BASE)
}

/**
 * The three chars (with their space) for ticket `n`, 0 ≤ n < TICKET_SPACE.
 * @param {number} n
 */
export function encodeTicket(n) {
  if (!Number.isInteger(n) || n < 0 || n >= TICKET_SPACE) throw new RangeError(`not a ticket: ${n}`)
  const d = [Math.floor(n / TICKET_RADIX / TICKET_RADIX), Math.floor(n / TICKET_RADIX) % TICKET_RADIX, n % TICKET_RADIX]
  return ` ${String.fromCodePoint(...d.map((x) => TICKET_BASE + x))}`
}

/**
 * A ticket as the url and the store name it: base 36, lower case.
 * @param {number} n
 */
export const ticketId = (n) => n.toString(36)

/**
 * The number a ticket id names, or null when it is not one.
 * @param {string} id
 * @returns {number|null}
 */
export function parseTicketId(id) {
  if (typeof id !== 'string' || !/^[0-9a-z]{1,5}$/.test(id)) return null
  const n = Number.parseInt(id, 36)
  return n < TICKET_SPACE ? n : null
}

/**
 * The line as a person wrote it, and its ticket if it carries one. Takes the dup-bypass char too, and works on a
 * body with or without the /me wrapper (the wrapper stays where it was). Anything else is left as it came.
 * @param {string} wire
 * @returns {{text: string, ticket: number|null}}
 */
export function stripWireMarks(wire) {
  if (typeof wire !== 'string') return { text: wire, ticket: null }
  let s = wire
  const action = s.endsWith('\x01') && s.charCodeAt(0) === 1
  if (action) s = s.slice(0, -1)
  if (s.endsWith(TICKET_DUP)) s = s.slice(0, -TICKET_DUP.length).replace(/ $/, '')
  let ticket = null
  const d = ticketTail(s)
  if (d) {
    ticket = (d[0] * TICKET_RADIX + d[1]) * TICKET_RADIX + d[2]
    s = s.slice(0, -TICKET_UNITS)
  }
  return { text: action ? `${s}\x01` : s, ticket }
}

/**
 * The id of the ticket a line carries (see ticketId), or undefined.
 * @param {string} wire
 * @returns {string|undefined}
 */
export function ticketIdOf(wire) {
  const { ticket } = stripWireMarks(wire)
  return ticket === null ? undefined : ticketId(ticket)
}

/**
 * `wire` with ticket `n` put where it belongs: before a dup-bypass char, inside a /me wrapper.
 * @param {string} wire
 * @param {number} n
 */
export function withTicket(wire, n) {
  const t = encodeTicket(n)
  const action = wire.endsWith('\x01') && wire.charCodeAt(0) === 1
  let s = action ? wire.slice(0, -1) : wire
  let dup = ''
  if (s.endsWith(TICKET_DUP)) {
    dup = s.endsWith(` ${TICKET_DUP}`) ? ` ${TICKET_DUP}` : TICKET_DUP
    s = s.slice(0, -dup.length)
  }
  return `${s}${t}${dup}${action ? '\x01' : ''}`
}

/**
 * A ticket's answer ({ [word]: { p, id, url?, z?, a?, cw_cats?, cw? } }) as a row's hsEmotes, for the words the line
 * really holds: `{ url, provider, zeroWidth }` named as each provider names its 1x file, an `hs` one by the url the
 * server resolved, with its content warning (`cw_cats`) when it carries one; a `{ cw }` stub the server sent in a
 * picture's place stays a stub (the row draws the box). No `nm`: a ticket's refs are picks, they read above the room.
 * Anything malformed is skipped; null when nothing is left.
 * @param {unknown} refs
 * @param {string} text the line the ticket came on (clean: marks already stripped)
 * @returns {Record<string, {url: string, provider: string, zeroWidth: boolean, cw_cats?: string[], cw?: string}>|null}
 */
export function ticketRefsToEmotes(refs, text) {
  if (!refs || typeof refs !== 'object' || Array.isArray(refs) || typeof text !== 'string') return null
  const words = new Set(text.split(/\s+/))
  let out = null
  let n = 0
  for (const name of Object.keys(refs)) {
    const r = refs[name]
    if (!words.has(name) || !r || typeof r !== 'object' || typeof r.id !== 'string') continue
    const cw = cwRefOf(r)
    let url = ''
    if (r.p === 'hs') {
      if (typeof r.url === 'string') url = r.url.startsWith('/') ? `https://heatsync.org${r.url}` : r.url
    } else if (r.p === '7tv' && /^[A-Za-z0-9]{1,40}$/.test(r.id)) url = `https://cdn.7tv.app/emote/${r.id}/1x.webp`
    else if (r.p === 'bttv' && /^[A-Za-z0-9]{1,40}$/.test(r.id)) url = `https://cdn.betterttv.net/emote/${r.id}/1x.webp`
    else if (r.p === 'ffz' && /^\d{1,12}$/.test(r.id))
      url = `https://cdn.frankerfacez.com/emote/${r.id}/${r.a === true ? 'animated/' : ''}1`
    const provider = r.p === 'hs' ? 'heatsync' : r.p
    let value = null
    if (cw && 'cw' in cw) value = { url: '', provider, zeroWidth: false, cw: cw.cw }
    else if (/^https:\/\/[^\s"'<>]+$/.test(url) && url.length <= 2048)
      value = { url, provider, zeroWidth: r.z === true, ...cw }
    if (!value) continue
    // a word can be anything, __proto__ included: defined, never assigned
    Object.defineProperty((out ||= {}), name, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    })
    if (++n >= 50) break
  }
  return out
}
