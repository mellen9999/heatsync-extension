/**
 * Does a line have room for its ticket: costed the way each platform counts (send-targets.js sendCost), not raw
 * string length. Real code: ticketedWire, withTicket, sendCost.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TICKET_LIB } from './helpers/ticket-lib.js'

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const read = (f) => readFileSync(join(MC, f), 'utf8')
const { ticketedWire, sendCost } = new Function(
  'safeSendMessage',
  'hsAuthToken',
  'api',
  'selfNamesFor',
  'lawStored',
  `${TICKET_LIB}\n${read('send-targets.js')}\n${read('emote-ticket-send.js')}\nreturn { ticketedWire, sendCost }`,
)()

test('an emoji-heavy kick line still gets its ticket when it fits in graphemes and bytes', () => {
  // 400 emoji = 800 utf-16 units (raw length would refuse), 1600 bytes, 400 graphemes
  const wire = '😀'.repeat(400)
  expect(wire.length + 7).toBeGreaterThan(500)
  const out = ticketedWire(wire, 5, 'kick')
  expect(out).not.toBe(wire)
  expect(sendCost('kick', out)).toBeLessThanOrEqual(500)
})

test('a zwj family line gets its ticket on kick while it fits', () => {
  const wire = '👨‍👩‍👧‍👦'.repeat(60)
  expect(ticketedWire(wire, 5, 'kick')).not.toBe(wire)
})

test('a kick line the ticket would push past 2048 bytes goes without', () => {
  const fam = '👨‍👩‍👧‍👦' // 25 bytes, one grapheme
  const wire = fam.repeat(81) + 'a'.repeat(12) // 2037 bytes: fits plain, 2050 with the ticket's 13
  expect(sendCost('kick', wire)).toBeLessThanOrEqual(500)
  expect(ticketedWire(wire, 5, 'kick')).toBe(wire)
  expect(ticketedWire(fam.repeat(81), 5, 'kick')).not.toBe(fam.repeat(81))
})

test('twitch and youtube keep counting utf-16 units', () => {
  expect(ticketedWire('a'.repeat(493), 5, 'twitch')).not.toBe('a'.repeat(493))
  expect(ticketedWire('a'.repeat(494), 5, 'twitch')).toBe('a'.repeat(494))
  expect(ticketedWire('a'.repeat(193), 5, 'youtube')).not.toBe('a'.repeat(193))
  expect(ticketedWire('a'.repeat(194), 5, 'youtube')).toBe('a'.repeat(194))
})

test('no ticket, no change', () => {
  expect(ticketedWire('hi', null, 'kick')).toBe('hi')
})
