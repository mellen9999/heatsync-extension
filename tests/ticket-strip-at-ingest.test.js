/**
 * Every path that makes a row out of a platform line takes the emote ticket (and the dup-bypass char) off its text
 * and keeps the ticket on the row (msg.ticket, the id string) for the reader that resolves it. The text on a row is
 * what a person wrote: copy, quote, search, filters, echo matching all see that, never the invisible chars.
 * Each path runs its real source: the twitch parser (module), the worker's parser + record converter, kick's
 * ingest, the youtube batch.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { encodeTicket, ticketId, withTicket } from '../src/lib/emote-ticket.js'
import { parseIrcLine } from '../src/multichat/irc.js'
import { _tapToMsg } from '../src/multichat/native-tap.js'
import { KICK_WIRE_LIB, TICKET_LIB } from './helpers/ticket-lib.js'

const SRC = join(import.meta.dir, '..', 'src')
const read = (...p) => readFileSync(join(SRC, ...p), 'utf8')
const slice = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)))

const N = 12345
const ID = ticketId(N)
const DUP = ' \u{E0000}'
const T = encodeTicket(N)

beforeEach(() => {
  globalThis.sanitizeColor = (c) => c || '#fff'
  globalThis.t = (k) => k
})
afterEach(() => {
  globalThis.sanitizeColor = undefined
  globalThis.t = undefined
})

const priv = (body, extra = '') =>
  `@display-name=Bob;user-id=7;id=m1;tmi-sent-ts=1${extra} :bob!bob@bob.tmi.twitch.tv PRIVMSG #chan :${body}`

describe('twitch, live (irc.js parseIrcLine)', () => {
  test('a ticketed line: clean text, the ticket on the row', () => {
    const m = parseIrcLine(priv(`gg okayga${T}`), 'chan')
    expect(m.text).toBe('gg okayga')
    expect(m.ticket).toBe(ID)
  })
  test('a plain line carries no ticket field', () => {
    const m = parseIrcLine(priv('gg okayga'), 'chan')
    expect(m.text).toBe('gg okayga')
    expect('ticket' in m).toBe(false)
  })
  test('a /me with a ticket and the dup-bypass char: the wrapper is read, the body is clean', () => {
    const m = parseIrcLine(priv(withTicket(`\x01ACTION waves${DUP}\x01`, N)), 'chan')
    expect(m.text).toBe('waves')
    expect(m.isAction).toBe(true)
    expect(m.ticket).toBe(ID)
  })
  test('the old repeat form (dup-bypass char after the /me wrapper) reads clean too', () => {
    const m = parseIrcLine(priv(`\x01ACTION waves\x01${DUP}`), 'chan')
    expect(m.text).toBe('waves')
    expect(m.isAction).toBe(true)
  })
  test('the reply-parent text is clean', () => {
    const m = parseIrcLine(
      priv(
        'yo',
        `;reply-parent-display-name=Al;reply-parent-msg-id=p1;reply-parent-msg-body=hey${T.replace(' ', '\\s')}`,
      ),
      'chan',
    )
    expect(m.replyTo.text).toBe('hey')
  })
})

describe("twitch, the worker's two converters (09-irc.js)", () => {
  const bg = read('lib', 'irc-tags.js') + read('background', '09-irc.js')
  const { bgIrcParseLine, bgIrcRecordToExt } = new Function(
    `${TICKET_LIB}\n${slice(bg, 'const BG_IRC_COLOR_RE', '\n\n')}\n${[
      'ircTagUnescape',
      'bgIrcParseTags',
      'bgIrcNameColor',
      'parseTwitchEmotesTag',
      'bgIrcGifsFromTag',
      'bgIrcParseLine',
      'bgIrcRecordToExt',
    ]
      .map((n) => {
        const s = bg.indexOf(`function ${n}(`)
        return bg.slice(s, bg.indexOf('\n}\n', s) + 2)
      })
      .join('\n')}\nreturn { bgIrcParseLine, bgIrcRecordToExt }`,
  )()

  test('the live line: clean text, ticket kept', () => {
    const m = bgIrcParseLine(priv(`gg okayga${T}`), 'chan')
    expect(m.text).toBe('gg okayga')
    expect(m.ticket).toBe(ID)
  })
  test('/me + ticket + dup-bypass char', () => {
    const m = bgIrcParseLine(priv(withTicket(`\x01ACTION waves${DUP}\x01`, N)), 'chan')
    expect(m).toMatchObject({ text: 'waves', isAction: true, ticket: ID })
  })
  test('twitch emote offsets still land on their words (the ticket is at the end)', () => {
    const m = bgIrcParseLine(priv(`Kappa gg${T}`, ';emotes=25:0-4'), 'chan')
    expect(m.text).toBe('Kappa gg')
    expect(Object.keys(m.twitchEmotes)).toEqual(['Kappa'])
  })
  test('the server record (history ring): clean, ticket kept, reply parent clean', () => {
    const m = bgIrcRecordToExt(
      {
        type: 'privmsg',
        id: 'r1',
        username: 'bob',
        content: `\x01ACTION waves${T}\x01`,
        timestamp: 1,
        replyTo: { username: 'al', content: `hey${T}`, messageId: 'p1' },
      },
      'chan',
    )
    expect(m).toMatchObject({ text: 'waves', isAction: true, ticket: ID })
    expect(m.replyTo.text).toBe('hey')
  })
  test('a plain record is untouched', () => {
    const m = bgIrcRecordToExt({ type: 'privmsg', id: 'r2', username: 'bob', content: 'hi', timestamp: 1 }, 'chan')
    expect(m.text).toBe('hi')
    expect('ticket' in m).toBe(false)
  })
})

describe('kick (irc.js ingestChatPayload)', () => {
  const irc = read('multichat', 'irc.js')
  const method = slice(irc, 'ingestChatPayload(d, opts', '\n  ingestModeration(')
  const run = (d) => {
    const got = []
    const self = {
      channels: new Map([['chan', { insertOrdered: (m) => got.push(m) }]]),
      _recentLiveIds: new Set(),
      _touchChannel() {},
      _appendToBg() {},
      emit() {},
    }
    new Function(
      'stripWireMarks',
      'ticketId',
      'kickBadgeString',
      'liveOrd',
      'addUsername',
      'setKnownColor',
      `return function ${method}`,
    )(
      (s) => new Function(`${TICKET_LIB}\nreturn stripWireMarks`)()(s),
      ticketId,
      new Function(`${KICK_WIRE_LIB}\nreturn kickBadgeString`)(),
      () => 0,
      () => {},
      () => {},
    ).call(self, d)
    return got[0]
  }
  test('a ticketed kick line: clean text, ticket kept, the emote token form untouched', () => {
    const m = run({
      id: 'k1',
      channel: 'chan',
      username: 'bob',
      content: `[emote:37226:KEKW] gg${T}`,
      replyTo: { username: 'al', content: `hey${T}`, messageId: 'p1' },
    })
    expect(m.text).toBe('[emote:37226:KEKW] gg')
    expect(m.ticket).toBe(ID)
    expect(m.replyTo.text).toBe('hey')
  })
  test('a plain kick line has no ticket', () => {
    const m = run({ id: 'k2', channel: 'chan', username: 'bob', content: 'hi' })
    expect(m.text).toBe('hi')
    expect('ticket' in m).toBe(false)
  })
})

describe("twitch, the page's own row (native-tap.js _tapToMsg)", () => {
  const tap = (content, extra = {}) =>
    _tapToMsg(
      {
        id: 'm1',
        user: { userDisplayName: 'Bob', userLogin: 'bob', userID: '7' },
        messageParts: [{ content }],
        ...extra,
      },
      'chan',
    )
  test('a ticketed line: clean text, the ticket on the row (the tap can reach the panel before the reader does)', () => {
    const m = tap(`gg okayga${T}`)
    expect(m.text).toBe('gg okayga')
    expect(m.ticket).toBe(ID)
  })
  test('a /me with a ticket and the dup-bypass char: clean body, still an action', () => {
    const m = tap(withTicket(`waves${DUP}`, N), { isAction: true })
    expect(m.text).toBe('waves')
    expect(m.isAction).toBe(true)
    expect(m.ticket).toBe(ID)
  })
  test('a plain line carries no ticket field', () => {
    const m = tap('gg okayga')
    expect(m.text).toBe('gg okayga')
    expect('ticket' in m).toBe(false)
  })
})

describe('the other readers carry the same strip (sources)', () => {
  test('kick: the worker backfill and tap ingest strip; youtube: the batch and the row strip', () => {
    expect(read('background', '05-ws.js')).toContain('stripWireMarks(data.content || data.message || data.text')
    expect(read('background', '05-ws.js')).toContain('text: stripWireMarks(ytMsg.text).text')
    expect(read('background', '10-kick-yt.js')).toContain('stripWireMarks(data.content || data.message || data.text')
    expect(read('multichat', 'social.js')).toContain('text: stripWireMarks(msg.text).text')
    // kick's archive reads (the worker's backfill and the recent-rows mapper)
    expect(read('background', '10-kick-yt.js')).toContain("stripWireMarks(r.message || r.content || '').text")
    expect(read('background', '10-kick-yt.js')).toContain('stripWireMarks(typeof row.text')
  })
  test('the lib is in both bundles', () => {
    expect(read('..', 'build.js')).toMatch(/LIB_ORDER = \[[\s\S]*'emote-ticket\.js'/)
    expect(read('..', 'build.js')).toMatch(/BG_LIB = \[[^\]]*'emote-ticket\.js'/)
  })
})
