/**
 * Runs shared/emote-ticket.vectors.json (the ticket a signed-out sender's line carries) through the extension's
 * port, src/lib/emote-ticket.js, in both forms it ships in: the module, and the bundled copy (exports stripped,
 * one shared scope, as the multichat and background scripts embed it). The same file is copied into every app that
 * reads or sends a ticket. A field this runner does not know is a failure, never a skip.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as mod from '../src/lib/emote-ticket.js'

const ROOT = resolve(import.meta.dir, '..')
const file = JSON.parse(readFileSync(join(ROOT, 'shared', 'emote-ticket.vectors.json'), 'utf8'))
const src = readFileSync(join(ROOT, 'src', 'lib', 'emote-ticket.js'), 'utf8')
const bundled = new Function(
  `${src.replace(/^export\s+(const|function)\s+/gm, '$1 ')}\nreturn { TICKET_SPACE, TICKET_UNITS, encodeTicket, ticketId, parseTicketId, stripWireMarks, withTicket }`,
)()

const STRIP_FIELDS = ['name', 'wire', 'text', 'ticket']
const PUT_FIELDS = ['name', 'wire', 'ticket', 'want']
const unknown = (c, fields) => Object.keys(c).filter((k) => !fields.includes(k))

for (const [label, api] of [
  ['module', mod],
  ['bundled copy', bundled],
]) {
  describe(`emote ticket: the shared vectors (${label})`, () => {
    test('the file has the sections this runner understands, and enough cases to mean something', () => {
      expect(Object.keys(file).sort()).toEqual(['about', 'put', 'space', 'strip'])
      expect(file.strip.length).toBeGreaterThanOrEqual(16)
      expect(file.put.length).toBeGreaterThanOrEqual(6)
      expect(api.TICKET_SPACE).toBe(file.space)
    })

    for (const c of file.strip) {
      test(`strip: ${c.name}`, () => {
        expect(unknown(c, STRIP_FIELDS), 'field(s) this runner does not understand').toEqual([])
        expect(api.stripWireMarks(c.wire)).toEqual({ text: c.text, ticket: c.ticket })
      })
    }

    for (const c of file.put) {
      test(`put: ${c.name}`, () => {
        expect(unknown(c, PUT_FIELDS), 'field(s) this runner does not understand').toEqual([])
        expect(api.withTicket(c.wire, c.ticket)).toBe(c.want)
        // what a sender puts on, a reader takes off again
        expect(api.stripWireMarks(c.want)).toEqual({ text: api.stripWireMarks(c.wire).text, ticket: c.ticket })
      })
    }

    test('a ticket is seven code units, and the id is base 36', () => {
      expect(api.encodeTicket(0).length).toBe(api.TICKET_UNITS)
      expect(api.ticketId(12345)).toBe('9ix')
      expect(api.parseTicketId('9ix')).toBe(12345)
      expect(api.parseTicketId('zzzzz')).toBe(null)
      expect(api.parseTicketId('9IX')).toBe(null)
      expect(() => api.encodeTicket(file.space)).toThrow(RangeError)
    })
  })
}
