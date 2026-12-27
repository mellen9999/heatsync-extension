/**
 * Runs shared/send-fold.vectors.json (the site's docs/send-fold.md): one send is one row on every
 * client, for every viewer, on twitch + kick + youtube. The file's header (`about`) is the contract.
 *
 * Every step is mapped onto the extension's own ingestion path and runs the real code, carved or
 * imported, never re-implemented (tests/helpers/send-fold-device.js):
 *   place    trackSentMessage (the sender's tracked entry; the extension draws no placeholder row)
 *   echo     twitch / kick / youtube: the handler's own-echo block, then the pane's append
 *   origin   hsOriginLive (the chat:origin frame)         seed  hsOriginsReseed (GET /api/chat/origins)
 *   tag      trackSentMessage + retroFoldOwnEchoes (chat:origin_broadcast to the account's other devices)
 *   history  twitch / kick: the hydration path (peekOwnSentHost, claimHydratedEcho, stampSentHost)
 *   replay   youtube's backlog: ingestReplayYtMsg's id dedup, no own-echo block
 *   look     the pane now
 * `sid` on an echo is the platform carrying the send id on the wire. A youtube line carries it as the
 * server relay's `_sendId`. A twitch client-nonce is not read: the extension learns a twitch leg's id
 * from chat:origin and its own tracked send, so the field is checked and not forwarded.
 *
 * Declared differences: see PENDING_IN_COMPOSER, ARRIVAL_ORDER and OWN_LINE_WAITS below.
 * A kind, a field, a persona or a value this runner does not know is a failure, never a skip.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { append, device, H, msgFor, settle, setupDevices, teardownDevices, wire } from './helpers/send-fold-device.js'

const DIR = join(import.meta.dir, '..', 'shared')
const file = JSON.parse(readFileSync(join(DIR, 'send-fold.vectors.json'), 'utf8'))

// The two differences this client declares (docs/send-fold.md, "declared differences"), applied only in check():
// the extension shows an unanswered send in the composer and draws no row for it, and draws live lines in the
// order they arrived. Every row with a leg must still match, and the count must too.
const PENDING_IN_COMPOSER = true
const ARRIVAL_ORDER = true
// A third: a line of yours that nothing explains yet, on another device of yours, waits up to HS_HOLD_MS for the
// server's word before it is drawn (hs-origins.js, tests/own-line-waits-for-its-origin.test.js). The contract's
// rows are what is on screen once that wait is over, so a look on such a device is taken after it.
const OWN_LINE_WAITS = true

const T0 = 1_800_000_000_000
const PERSONAS = ['sender', 'other-device', 'viewer', 'anon']
const LEGS = ['twitch', 'kick', 'youtube']
const MARKS = { '[H]': 'H', '[T]': 'T', '[K]': 'K', '[Y]': 'Y' }
const CASE = ['name', 'about', 'room', 'who', 'account', 'steps', 'rows']
const STEP = {
  place: ['at', 'in', 'send', 'words'],
  echo: ['at', 'in', 'leg', 'send', 'by', 'sid', 'said', 'words'],
  origin: ['at', 'in', 'leg', 'send', 'by', 'legs'],
  tag: ['at', 'in', 'send', 'by', 'words'],
  seed: ['at', 'in', 'send', 'by', 'sees', 'legs'],
  history: ['at', 'in', 'rows'],
  replay: ['at', 'in', 'rows'],
  look: ['at', 'in', 'rows'],
}
const LINE = ['leg', 'send', 'by', 'sid', 'said', 'words']
const ROW = ['mark', 'legs', 'who', 'words']
const ACCOUNTS = {
  merged: { twitch: ['devown'], kick: ['devown_k'], youtube: ['@devown_yt'] },
  plain: { twitch: ['devown'], kick: ['devown'], youtube: ['@devown'] },
}
const STRANGER = { twitch: 'viewer', kick: 'viewer', youtube: '@viewer' }
const MINE = new Set(['devown', 'devown_k', 'devown_yt'])

const known = (obj, allowed, where) => {
  for (const k of Object.keys(obj))
    if (!allowed.includes(k)) throw new Error(`${where}: field "${k}" is not one this runner understands`)
}

let caseNo = 0

function line(c, no, s) {
  const by = s.by || 'me'
  if (by !== 'me' && by !== 'stranger') throw new Error(`${c.name}: by "${by}"`)
  if (!LEGS.includes(s.leg)) throw new Error(`${c.name}: leg "${s.leg}"`)
  if (!c.room.includes(s.leg)) throw new Error(`${c.name}: the room does not carry ${s.leg}`)
  const n = s.send ?? 1
  const pre = by === 'me' ? '' : 's'
  const names = ACCOUNTS[c.account || 'merged']
  return {
    id: `${s.leg}-c${no}-${pre}${n}`,
    sid: `sid-c${no}-${pre}${n}`,
    user: by === 'me' ? names[s.leg][0] : STRANGER[s.leg],
    words: s.words || 'hi',
  }
}

function build(c) {
  known(c, CASE, c.name)
  if (!PERSONAS.includes(c.who)) throw new Error(`${c.name}: persona "${c.who}" is not one this runner understands`)
  if (c.account && !(c.account in ACCOUNTS)) throw new Error(`${c.name}: account "${c.account}"`)
  for (const p of c.room) if (!LEGS.includes(p)) throw new Error(`${c.name}: room platform "${p}"`)
  const kind = c.who === 'sender' ? 'sender' : c.who === 'other-device' ? 'other' : 'viewer'
  const host = c.room.find((p) => LEGS.includes(p))
  const d = device({ kind, host, names: ACCOUNTS[c.account || 'merged'] })
  H.cur = d
  wire(d)
  d.filed = []
  d.seen = new Set() // `${leg}:${id}`: a line delivered twice is one line (irc _seenId, youtube's replay id dedup)
  d.serverOrigins = d.filed
  d.sends = {} // per send: the legs filed, the legs named, the highest count announced
  return d
}

// a youtube line the poller tagged carries its send id as `_sendId` on the youtube:chat relay (the server also
// announces it as chat:origin: yt-relay.ts witnessYoutubeOrigin -> record-chat-origin.ts recordChatOrigin ->
// announceOrigin). Both name the poller's own message id, the id the relay hands the page as `id`
const msgOf = (leg, l, time, tagged) => {
  const m = msgFor(leg, l.id, l.user, l.words, time - T0, T0)
  if (tagged && leg === 'youtube') m._sendId = l.sid
  return m
}

// the server posted these legs of a send: it names each with how many chats the send went to (`legs` when the case
// says, else the legs filed so far in the case). when the count rises (or on a seed, always) it names the earlier
// legs again with the new count; `top` only ever rises, a lower number arriving late is delivered and changes nothing
function announce(c, no, d, s, legs, count, always, live) {
  const g = `${s.send ?? 1}${s.by === 'stranger' ? 's' : 'm'}`
  d.sends[g] ||= { filed: new Set(), named: new Set(), top: 0 }
  const send = d.sends[g]
  for (const p of legs) send.filed.add(p)
  const n = count ?? send.filed.size
  const earlier = [...send.named].filter((p) => !legs.includes(p))
  const rose = n > send.top
  send.top = Math.max(send.top, n)
  for (const p of legs) send.named.add(p)
  for (const p of rose || always ? [...legs, ...earlier] : legs) {
    const l = line(c, no, { leg: p, send: s.send, by: s.by })
    const was = d.filed.find((f) => f.message_id === l.id)
    if (was) was.legs = n
    else d.filed.push({ platform: p, message_id: l.id, send_id: l.sid, origin: 'heatsync', legs: n })
    if (live) H.origins.hsOriginLive({ platform: p, channel: 'room', id: l.id, sendId: l.sid, legs: n })
  }
}

// the wait is over: its timer asks the pane for a render
function waitOver(d, at) {
  setSystemTime(new Date(at + H.origins.HS_HOLD_MS + 1))
  d.renderAsked = true
}

async function step(c, no, d, s) {
  if (!STEP[s.in]) throw new Error(`${c.name}: step kind "${s.in}" is not one this runner understands`)
  known(s, STEP[s.in], `${c.name} ${s.in}`)
  setSystemTime(new Date(T0 + s.at))
  switch (s.in) {
    case 'place': {
      if (c.who !== 'sender') throw new Error(`${c.name}: only the sending device has a placeholder`)
      const sid = `sid-c${no}-${s.send ?? 1}`
      d.inp.trackSentMessage(
        s.words || 'hi',
        d.host || c.room[0],
        'synth',
        c.room.length,
        false,
        sid,
        undefined,
        c.room,
      )
      return
    }
    case 'echo': {
      const l = line(c, no, s)
      const m = msgOf(s.leg, l, T0 + (s.said ?? s.at), s.sid)
      if (d.seen.has(`${s.leg}:${l.id}`)) return
      d.seen.add(`${s.leg}:${l.id}`)
      const buf = d.bufs[s.leg]
      buf.push(m)
      buf.sort((a, b) => a.time - b.time)
      if (d.ingest[s.leg](m)) append(d, m)
      await settle(d)
      return
    }
    case 'origin': {
      line(c, no, s)
      announce(c, no, d, s, [s.leg], s.legs, false, true)
      await settle(d)
      return
    }
    case 'tag': {
      const l = line(c, no, { leg: c.room[0], send: s.send, by: s.by, words: s.words })
      d.inp.trackSentMessage(l.words, 'heatsync')
      d.inp.retroFoldOwnEchoes()
      await settle(d)
      return
    }
    case 'seed': {
      for (const p of s.sees) line(c, no, { leg: p, send: s.send, by: s.by })
      announce(c, no, d, s, s.sees, s.legs, true, false)
      H.origins.hsOriginsReseed()
      await settle(d, true)
      return
    }
    case 'history':
    case 'replay': {
      for (const r of s.rows) known(r, LINE, `${c.name} ${s.in} row`)
      for (const r of s.rows) {
        const l = line(c, no, r)
        const m = msgOf(r.leg, l, T0 + (r.said ?? s.at), r.sid)
        if (s.in === 'replay' && r.leg !== 'youtube') throw new Error(`${c.name}: a replay is youtube's backlog`)
        if (s.in === 'history' && r.leg === 'youtube') throw new Error(`${c.name}: youtube's backlog is a replay`)
        if (d.seen.has(`${r.leg}:${l.id}`)) continue
        d.seen.add(`${r.leg}:${l.id}`)
        if (s.in === 'history') {
          const host = d.inp.peekOwnSentHost(m, r.leg)
          if (host) {
            if (d.inp.claimHydratedEcho(m.text, r.leg, m.time)) m.hidden = true
            H.origins.stampSentHost(m, host)
          }
        }
        if (s.in === 'replay') d.ingest.youtube(m) // the backlog passes the same own-echo block a live line does
        d.bufs[r.leg].push(m)
        d.bufs[r.leg].sort((a, b) => a.time - b.time)
      }
      d.renderAsked = true
      await settle(d)
      return
    }
    case 'look':
      if (OWN_LINE_WAITS && d.kind === 'other') waitOver(d, T0 + s.at)
      await settle(d, true)
      check(d, s.rows, `${c.name} at ${s.at}`)
  }
}

const who = (m) => {
  const u = String(m.user || '')
    .toLowerCase()
    .replace(/^@/, '')
  return MINE.has(u) ? 'me' : u === 'viewer' ? 'stranger' : `?${u}`
}

function seen(d, wordsToo) {
  return d.pane.children.map((r) => {
    const m = r._hsMsg
    const legs = [...new Set([m.platform || 'twitch', ...H.merged.foldedLegsOf(m).map((l) => l.platform)])].sort()
    const mark = MARKS[r.badge.textContent]
    return { mark, legs, who: who(m), ...(wordsToo && { words: m.text }) }
  })
}

function check(d, rows, where) {
  for (const r of rows) known(r, ROW, `${where} row`)
  if (PENDING_IN_COMPOSER) rows = rows.filter((r) => r.legs.length)
  const wordsToo = rows.some((r) => 'words' in r)
  const want = rows.map((r) => ({ ...r, legs: [...r.legs].sort() }))
  const got = seen(d, wordsToo)
  if (ARRIVAL_ORDER) {
    const key = (r) => JSON.stringify(r)
    got.sort((a, b) => key(a).localeCompare(key(b)))
    want.sort((a, b) => key(a).localeCompare(key(b)))
  }
  expect(got, where).toEqual(want)
}

export async function runCase(c) {
  const no = ++caseNo
  setSystemTime(new Date(T0))
  const d = build(c)
  let last = -1
  for (const s of c.steps) {
    if (s.at < last) throw new Error(`${c.name}: steps go forward in time (${s.at} after ${last})`)
    last = s.at
    await step(c, no, d, s)
  }
  if (OWN_LINE_WAITS && d.kind === 'other') waitOver(d, T0 + last)
  await settle(d, true)
  check(d, c.rows, `${c.name} at the end`)
}

beforeAll(setupDevices)
afterAll(teardownDevices)
afterEach(() => setSystemTime())

describe('send-fold.vectors.json', () => {
  test('is a version this runner knows', () => expect(file.version).toBe(2))
  test('has the cases the law needs', () => expect(file.cases.length).toBeGreaterThanOrEqual(60))
  test('names every case once', () => expect(new Set(file.cases.map((c) => c.name)).size).toBe(file.cases.length))
  for (const c of file.cases) test(c.name, () => runCase(c))
})

// the runner must go red when the fold is broken, or a green run says nothing
describe('a broken fold turns the vectors red', () => {
  afterEach(() => {
    H.noFold = false
    globalThis.hsOriginStamp = H.origins.hsOriginStamp
  })
  const BREAKS = {
    'no fold pass at all': () => {
      H.noFold = true
    },
    'no row is ever known as a send': () => {
      globalThis.hsOriginStamp = () => false
    },
  }
  for (const [what, brk] of Object.entries(BREAKS)) {
    test(what, async () => {
      brk()
      let red = 0
      for (const c of file.cases) {
        try {
          await runCase(c)
        } catch {
          red++
        }
      }
      expect(red, 'the vectors stayed green with a broken fold').toBeGreaterThan(20)
    })
  }
})
