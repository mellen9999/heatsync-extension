/**
 * A signed-out send files its picks with the server and waits a bounded time for the ticket. dongblob, 2026-12-08:
 * the server answered a cold 7tv lookup in 554ms (201) but the ext had given up at 800ms, so the line went out plain
 * and the minted ticket was never read. The ask now outlives the wait: its late answer is the next line's ticket for
 * the same picks, and a repeat while it is in flight joins it.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'emote-ticket-send.js'), 'utf8')

function rig(answer) {
  const asked = []
  const api = new Function(
    'safeSendMessage',
    'parseTicketId',
    `${SRC}\nreturn { registerEmoteTicket, ms: TICKET_REGISTER_MS }`,
  )(
    (m) => {
      asked.push(m.body.refs)
      return answer(asked.length)
    },
    (id) => (Number.isInteger(id) && id > 0 ? id : null),
  )
  return { ...api, asked }
}
const later = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms))
const refs = { GLITCHCOQ: { p: '7tv', id: '01KW1013ZYXXAXVP32KQHMS5WA' } }

test('an answer inside the wait is the ticket', async () => {
  const r = rig(() => later(5, { ok: true, data: { id: 1234 } }))
  expect(await r.registerEmoteTicket(refs)).toBe(1234)
})

test('the wait covers a cold lookup plus the background hop (server 554ms)', () => {
  expect(rig(() => null).ms).toBeGreaterThanOrEqual(1200)
})

test('a late answer is kept: the same picks on the next line take it without asking again', async () => {
  const r = rig(() => later(r.ms + 80, { ok: true, data: { id: 77 } }))
  expect(await r.registerEmoteTicket(refs)).toBeNull() // the line goes plain this once
  await later(120)
  expect(await r.registerEmoteTicket(refs)).toBe(77)
  expect(r.asked.length).toBe(1)
})

test('a repeat while the ask is in flight joins it', async () => {
  const r = rig(() => later(20, { ok: true, data: { id: 5 } }))
  const [a, b] = await Promise.all([r.registerEmoteTicket(refs), r.registerEmoteTicket(refs)])
  expect([a, b, r.asked.length]).toEqual([5, 5, 1])
})

test('a refusal is not kept: the next line asks again', async () => {
  const r = rig((n) => Promise.resolve(n === 1 ? { ok: false, status: 422 } : { ok: true, data: { id: 9 } }))
  expect(await r.registerEmoteTicket(refs)).toBeNull()
  expect(await r.registerEmoteTicket(refs)).toBe(9)
  expect(r.asked.length).toBe(2)
})

test('other picks are their own ask', async () => {
  const r = rig((n) => Promise.resolve({ ok: true, data: { id: n } }))
  expect(await r.registerEmoteTicket(refs)).toBe(1)
  expect(await r.registerEmoteTicket({ Other: { p: 'bttv', id: '6337e2d9e6cf26500b422eec' } })).toBe(2)
})
