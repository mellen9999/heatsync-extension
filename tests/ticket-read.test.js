/**
 * A line that ends with a ticket (filed by a sender signed out of heatsync) draws the picks it files.
 *
 * Real code: src/lib/emote-ticket.js (ticketRefsToEmotes), src/multichat/emote-ticket-read.js (the resolve, the hold, the
 * repaint), the law's own read (emote-law-read.js over the shared law, preloaded). Stubs: the background's api_fetch.
 */
import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TICKET_LIB } from './helpers/ticket-lib.js'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'emote-ticket-read.js'), 'utf8')
const SANTA = { p: '7tv', id: 'santa1', a: false }
const flush = () => new Promise((r) => setTimeout(r, 0))

let calls
let answer // what the stub answers with, or a function
let renders
let reprocess
let read

function load() {
  calls = []
  renders = 0
  reprocess = 0
  const safeSendMessage = (msg) => {
    calls.push(msg)
    return Promise.resolve(typeof answer === 'function' ? answer(msg) : answer)
  }
  const scheduleMergedRender = () => {
    renders++
  }
  const queueImmediateReprocess = () => {
    reprocess++
  }
  read = new Function(
    'safeSendMessage',
    'scheduleMergedRender',
    'queueImmediateReprocess',
    `${TICKET_LIB}\n${SRC}\nreturn { ticketHeld, ticketAnswers, TICKET_HOLD_MS, TICKET_CACHE_MAX, ticketRefsToEmotes }`,
  )(safeSendMessage, scheduleMergedRender, queueImmediateReprocess)
}

beforeEach(load)
afterEach(() => setSystemTime())

const row = (over = {}) => ({ id: 'm1', text: 'hello gachitip', time: Date.now(), ticket: 'abc12', ...over })
const ok = (refs) => ({ ok: true, data: { refs } })

test('a row without a ticket never waits and asks nothing', () => {
  expect(read.ticketHeld({ text: 'hi', time: Date.now() })).toBe(false)
  expect(calls).toEqual([])
})

test('a live row waits for its answer, then draws once with the pick (no nm), and repaints', async () => {
  answer = ok({ gachitip: SANTA })
  const m = row()
  expect(read.ticketHeld(m)).toBe(true)
  expect(calls).toHaveLength(1)
  expect(calls[0]).toMatchObject({ type: 'api_fetch', path: '/api/emote-tickets/abc12', auth: false })
  await flush()
  expect(read.ticketHeld(m)).toBe(false)
  expect(m.hsEmotes.gachitip).toEqual({
    url: 'https://cdn.7tv.app/emote/santa1/1x.webp',
    provider: '7tv',
    zeroWidth: false,
  })
  expect(m.hsEmotes.gachitip.nm).toBeUndefined()
  expect(m._renderedHtml).toBeNull()
  expect(reprocess).toBe(1)
  expect(renders).toBeGreaterThan(0) // the held row is let out to draw
})

test('the pick beats the room copy of the same word (law pick tier)', async () => {
  answer = ok({ gachitip: SANTA })
  const m = row()
  read.ticketHeld(m)
  await flush()
  const refs = new Map([
    ['gachitip', { ...m.hsEmotes.gachitip, source: m.hsEmotes.gachitip.provider, state: 'global' }],
  ])
  const room = new Map([
    ['gachitip', { url: 'https://cdn.7tv.app/emote/plain1/1x.webp', source: '7tv', state: 'global' }],
  ])
  const ctx = lawReadCtx({
    room,
    platform: 'twitch',
    globals: new Map(),
    tags: null,
    refs,
    sender: null,
    gate: (e) => e,
    unesc: (s) => s,
  })
  expect(lawReadWord('gachitip', ctx, (s) => s).e.url).toContain('santa1')
})

test('one request per ticket: the next row of it is answered from the kept copy', async () => {
  answer = ok({ gachitip: SANTA })
  read.ticketHeld(row({ id: 'a' }))
  await flush()
  const second = row({ id: 'b' })
  expect(read.ticketHeld(second)).toBe(false)
  expect(second.hsEmotes.gachitip.url).toContain('santa1')
  expect(calls).toHaveLength(1)
})

test('two rows in flight on one ticket share the one request and both draw', async () => {
  answer = ok({ gachitip: SANTA })
  const a = row({ id: 'a' })
  const b = row({ id: 'b' })
  read.ticketHeld(a)
  read.ticketHeld(b)
  await flush()
  expect(calls).toHaveLength(1)
  expect(a.hsEmotes.gachitip).toBeDefined()
  expect(b.hsEmotes.gachitip).toBeDefined()
})

test('a 404 draws plain and is kept (no second ask)', async () => {
  answer = { ok: false, status: 404, error: 'not found' }
  const m = row()
  expect(read.ticketHeld(m)).toBe(true)
  await flush()
  expect(read.ticketHeld(m)).toBe(false)
  expect(m.hsEmotes).toBeUndefined()
  expect(read.ticketHeld(row({ id: 'z' }))).toBe(false)
  expect(calls).toHaveLength(1)
})

test('a failure draws plain and is not kept: the next row asks again', async () => {
  answer = { ok: false, status: 500, error: 'boom' }
  const m = row()
  read.ticketHeld(m)
  await flush()
  expect(read.ticketHeld(m)).toBe(false)
  expect(m.hsEmotes).toBeUndefined()
  answer = ok({ gachitip: SANTA })
  const next = row({ id: 'n' })
  read.ticketHeld(next)
  await flush()
  expect(calls).toHaveLength(2)
  expect(next.hsEmotes.gachitip).toBeDefined()
})

test('past the wait the row draws as it is; a late answer repaints it', async () => {
  let release
  answer = (_msg) => new Promise((r) => (release = () => r(ok({ gachitip: SANTA }))))
  const t0 = Date.now()
  setSystemTime(new Date(t0))
  const m = row({ time: t0 })
  expect(read.ticketHeld(m)).toBe(true)
  setSystemTime(new Date(t0 + read.TICKET_HOLD_MS + 5))
  expect(read.ticketHeld(m)).toBe(false) // drawn plain
  expect(m.hsEmotes).toBeUndefined()
  release()
  await flush()
  expect(m.hsEmotes.gachitip.url).toContain('santa1')
  expect(m._renderedHtml).toBeNull()
  expect(reprocess).toBe(1)
})

test('a history row never waits; it repaints when the answer lands', async () => {
  answer = ok({ gachitip: SANTA })
  const m = row({ time: Date.now() - 60_000 })
  expect(read.ticketHeld(m)).toBe(false)
  await flush()
  expect(m.hsEmotes.gachitip).toBeDefined()
  expect(reprocess).toBe(1)
})

test('a copied ticket on a different word draws nothing', async () => {
  answer = ok({ gachitip: SANTA })
  const m = row({ text: 'hello world' })
  read.ticketHeld(m)
  await flush()
  expect(m.hsEmotes).toBeUndefined()
  expect(reprocess).toBe(0)
})

test('a ref the row already holds is kept as it is (additive by name)', async () => {
  answer = ok({ gachitip: SANTA })
  const mine = { url: 'https://cdn.7tv.app/emote/mine/1x.webp', provider: '7tv', zeroWidth: false }
  const m = row({ hsEmotes: { gachitip: mine } })
  read.ticketHeld(m)
  await flush()
  expect(m.hsEmotes.gachitip).toBe(mine)
  expect(reprocess).toBe(0)
})

test('ticketRefsToEmotes: provider urls, heatsync urls, junk skipped, __proto__ is a name', () => {
  const text = 'a b c d e __proto__ f'
  const got = read.ticketRefsToEmotes(
    {
      a: { p: '7tv', id: 'X1' },
      b: { p: 'bttv', id: 'Y2' },
      c: { p: 'ffz', id: '123', a: true, z: true },
      d: { p: 'hs', id: 'h', url: '/emotes/h.webp' },
      e: { p: 'hs', id: 'h', url: 'javascript:alert(1)' },
      f: { p: '7tv', id: '../x' },
      __proto__: undefined,
    },
    text,
  )
  expect(got.a.url).toBe('https://cdn.7tv.app/emote/X1/1x.webp')
  expect(got.b.url).toBe('https://cdn.betterttv.net/emote/Y2/1x.webp')
  expect(got.c).toEqual({ url: 'https://cdn.frankerfacez.com/emote/123/animated/1', provider: 'ffz', zeroWidth: true })
  expect(got.d).toEqual({ url: 'https://heatsync.org/emotes/h.webp', provider: 'heatsync', zeroWidth: false })
  expect(got.e).toBeUndefined()
  expect(got.f).toBeUndefined()
  expect(read.ticketRefsToEmotes(null, text)).toBeNull()
  expect(read.ticketRefsToEmotes([], text)).toBeNull()
})

test("ticketRefsToEmotes: a ref's content warning rides along, and a stub stays a stub (no picture)", () => {
  const got = read.ticketRefsToEmotes(
    {
      lewd: { p: '7tv', id: 'L1', cw_cats: ['sexual'] },
      flag: { p: '7tv', id: 'F1', nsfw: true },
      hid: { p: 'bttv', id: 'H1', cw: 'drugs' },
      fine: { p: '7tv', id: 'C1', cw_cats: [] },
    },
    'lewd flag hid fine',
  )
  expect(got.lewd).toEqual({
    url: 'https://cdn.7tv.app/emote/L1/1x.webp',
    provider: '7tv',
    zeroWidth: false,
    cw_cats: ['sexual'],
  })
  expect(got.flag.cw_cats).toEqual(['sexual'])
  expect(got.hid).toEqual({ url: '', provider: 'bttv', zeroWidth: false, cw: 'drugs' })
  expect(got.fine).toEqual({ url: 'https://cdn.7tv.app/emote/C1/1x.webp', provider: '7tv', zeroWidth: false })
})

test('the kept answers stay under the cap', async () => {
  answer = ok({ gachitip: SANTA })
  for (let i = 0; i < read.TICKET_CACHE_MAX + 20; i++) {
    read.ticketHeld(row({ ticket: `t${i}` }))
    await flush()
  }
  expect(read.ticketAnswers.size).toBeLessThanOrEqual(read.TICKET_CACHE_MAX)
})
