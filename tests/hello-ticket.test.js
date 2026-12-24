/**
 * Someone signed out of heatsync is still known to use it: the first line they send each day carries a hello ticket (no picks),
 * the server answers it 200 {refs: {}}, and every viewer marks the sender known (nothing draws that now: the flame is gone). Real code: emote-ticket-send.js,
 * emote-ticket-read.js, name-marks-data.js, the batch parse in the background handler. Stubs: storage, the background.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TICKET_LIB } from './helpers/ticket-lib.js'

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const SEND = readFileSync(join(MC, 'emote-ticket-send.js'), 'utf8')
const READ = readFileSync(join(MC, 'emote-ticket-read.js'), 'utf8')
const strip = (s) => s.replace(/^export \{[\s\S]*?\}\s*$/m, '')
const DATA =
  strip(readFileSync(join(MC, 'name-marks.js'), 'utf8')) + readFileSync(join(MC, 'name-marks-data.js'), 'utf8')
const later = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms))
const flush = () => new Promise((r) => setTimeout(r, 0))

function sendRig({
  signedOut = true,
  answer = () => ({ ok: true, data: { id: 'a1' } }),
  stored = {},
  broken = false,
} = {}) {
  const asked = []
  const store = { ...stored }
  const chrome = {
    storage: {
      local: {
        get: async (k) => {
          if (broken) throw new Error('storage is gone')
          return Object.fromEntries([k].flat().map((x) => [x, store[x]]))
        },
        set: async (o) => Object.assign(store, o),
      },
    },
  }
  const api = new Function(
    'safeSendMessage',
    'hsAuthToken',
    'api',
    'selfNamesFor',
    'lawStored',
    'CHAT_MAX_LEN',
    `${TICKET_LIB}\n${SEND}\nreturn { signedOutTicket, hsSignedOutKnown }`,
  )(
    (m) => {
      asked.push(m.body)
      return Promise.resolve(answer(asked.length))
    },
    signedOut ? false : 'tok',
    chrome,
    (p) => [`me_${p}`],
    (x) => x,
    { twitch: 500, kick: 500, youtube: 200 },
  )
  return { ...api, asked, store }
}
const legs = { twitch: true }
const none = { refs: undefined, picked: [] }

test('the first line signed out mints a hello (refs {}, hello true) and stamps the day', async () => {
  const r = sendRig()
  expect(await r.signedOutTicket(none, legs)).toBe(parseInt('a1', 36))
  expect(r.asked).toEqual([{ refs: {}, hello: true }])
  expect(r.store.hs_hello_day['twitch:me_twitch']).toBe(new Date().toISOString().slice(0, 10))
})

test('once per day: the second line asks nothing', async () => {
  const r = sendRig()
  await r.signedOutTicket(none, legs)
  expect(await r.signedOutTicket(none, legs)).toBeNull()
  expect(r.asked).toHaveLength(1)
})

test('a new identity (another platform) says hello on its own', async () => {
  const r = sendRig()
  await r.signedOutTicket(none, legs)
  expect(await r.signedOutTicket(none, { kick: true })).not.toBeNull() // the held hello ticket, no second ask
  expect(r.store.hs_hello_day['kick:me_kick']).toBeDefined()
})

test('a line with picks carries the pick ticket, no hello, and counts as the day', async () => {
  const r = sendRig()
  const shipped = { refs: { Foo: { p: '7tv', id: 'ABC' } }, picked: ['Foo'] }
  expect(await r.signedOutTicket(shipped, legs)).not.toBeNull()
  expect(r.asked).toHaveLength(1)
  expect(r.asked[0].hello).toBeUndefined()
  expect(await r.signedOutTicket(none, legs)).toBeNull()
  expect(r.asked).toHaveLength(1)
})

test('yesterday is not today', async () => {
  const r = sendRig({ stored: { hs_hello_day: { 'twitch:me_twitch': '2020-01-01' } } })
  expect(await r.signedOutTicket(none, legs)).not.toBeNull()
})

test('a timeout sends plain and is not stamped: the next line tries again', async () => {
  const r = sendRig({ answer: () => later(3000, { ok: true, data: { id: 'a1' } }) })
  expect(await r.signedOutTicket(none, legs)).toBeNull()
  expect(r.store.hs_hello_day).toBeUndefined()
}, 6000)

test('a refusal sends plain, unstamped', async () => {
  const r = sendRig({ answer: () => ({ ok: false, status: 429 }) })
  expect(await r.signedOutTicket(none, legs)).toBeNull()
  expect(r.store.hs_hello_day).toBeUndefined()
})

test('signed in: no hello, no ask, nothing stored', async () => {
  const r = sendRig({ signedOut: false })
  expect(await r.signedOutTicket(none, legs)).toBeNull()
  expect(r.asked).toHaveLength(0)
  expect(r.store.hs_hello_day).toBeUndefined()
})

const picked = { refs: { Foo: { p: '7tv', id: 'ABC' } }, picked: ['Foo'] }

test('share_emotes off: a line with picks and a first line of the day both file nothing and stamp nothing', async () => {
  const r = sendRig({ stored: { hs_share_emotes: false } })
  expect(await r.signedOutTicket(picked, legs)).toBeNull()
  expect(await r.signedOutTicket(none, legs)).toBeNull()
  expect(r.asked).toHaveLength(0)
  expect(r.store.hs_hello_day).toBeUndefined()
})

test('share_emotes back on: the next line files again', async () => {
  const r = sendRig({ stored: { hs_share_emotes: false } })
  await r.signedOutTicket(picked, legs)
  r.store.hs_share_emotes = true
  expect(await r.signedOutTicket(picked, legs)).not.toBeNull()
  expect(r.asked).toHaveLength(1)
})

test('a switch that cannot be read counts as off: nothing is filed', async () => {
  const r = sendRig({ broken: true })
  expect(await r.signedOutTicket(picked, legs)).toBeNull()
  expect(r.asked).toHaveLength(0)
})

function viewRig(answer) {
  const repainted = []
  const calls = []
  const api = new Function(
    'safeSendMessage',
    'scheduleMergedRender',
    'queueImmediateReprocess',
    'resolveSenderEmoteKey',
    'document',
    'getSenderEmotes',
    'cleanup',
    `${TICKET_LIB}\n${DATA.replace(/^cleanup\.addListener[\s\S]*$/m, '')}\n${READ}\nreturn { ticketHeld, hsMarksKnown, hsMarksNoteKnown }`,
  )(
    (m) => {
      calls.push(m)
      return Promise.resolve(answer)
    },
    () => {},
    () => {},
    (m) => (m.userId ? `twitch:${m.userId}` : null),
    {
      getElementById: () => {
        repainted.push(1)
        return null
      },
    }, // hsMarksRepaint looks for the rows
    () => null,
    { addListener() {} },
  )
  return { ...api, repainted, calls }
}

test('a 200 with empty refs marks the sender known, once, and repaints their rows', async () => {
  const v = viewRig({ ok: true, data: { refs: {} } })
  const m = { text: 'hi', time: Date.now(), ticket: 'a1', userId: '77' }
  expect(v.hsMarksKnown('77')).toBe(false)
  v.ticketHeld(m)
  await flush()
  expect(v.hsMarksKnown('77')).toBe(true)
  expect(v.repainted).toHaveLength(1)
  expect(m.hsEmotes).toBeUndefined()
  // the kept answer marks a later row from another sender too, with no second ask
  const m2 = { text: 'yo', time: Date.now(), ticket: 'a1', userId: '88' }
  expect(v.ticketHeld(m2)).toBe(false)
  expect(v.hsMarksKnown('88')).toBe(true)
  expect(v.calls).toHaveLength(1)
})

test('a 404 ticket marks nobody', async () => {
  const v = viewRig({ ok: false, status: 404 })
  v.ticketHeld({ text: 'hi', time: Date.now(), ticket: 'zz', userId: '5' })
  await flush()
  expect(v.hsMarksKnown('5')).toBe(false)
})

test('present marks known, and a later answer without it never un-knows', () => {
  const v = viewRig(null)
  expect(v.hsMarksNoteKnown('twitch:9')).toBe(true)
  expect(v.hsMarksKnown('9')).toBe(true)
  expect(v.hsMarksNoteKnown('twitch:9')).toBe(false)
  expect(v.hsMarksKnown('9')).toBe(true)
})

test('the batch parse keeps present beside sets, and the panel feeds it to the marks', () => {
  const bg = readFileSync(join(import.meta.dir, '..', 'src', 'background', '07-handle-message.js'), 'utf8')
  expect(bg).toContain('hb?.present')
  expect(bg).toContain('present: presentOut')
  const ms = readFileSync(join(MC, 'main-state.js'), 'utf8')
  expect(ms).toContain('resp?.present')
  expect(ms).toContain('hsMarksNoteKnown(k)')
})
