/**
 * the kick mod wire: a timeout longer than kick's 7 days is refused whole with the site server's words (a mod
 * who typed 14d must not get 7d and a green toast), and a refusal kick gives that has no words of ours reads
 * as plain words with its status, never kick's raw body.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const WIRE = readFileSync(join(import.meta.dir, '..', 'src', 'lib', 'kick-mod-wire.js'), 'utf8').replace(
  /^export\s+/gm,
  '',
)
const { kickModRequest, kickModAnswer } = new Function(`${WIRE}\nreturn { kickModRequest, kickModAnswer }`)()
const T = { slug: 'chan', username: 'troll', sessionToken: 's%20t' }

describe('timeout length', () => {
  test("7 days is the most: 10080 goes out, 10081 and a 14-day ask are refused in the server's words", () => {
    const ok = kickModRequest({ ...T, action: 'timeout', durationMin: 10080 })
    expect(JSON.parse(ok.init.body).duration).toBe(10080)
    for (const m of [10081, 20160, 129600]) {
      expect(kickModRequest({ ...T, action: 'timeout', durationMin: m })).toEqual({
        error: 'kick timeouts max out at 7 days',
      })
    }
  })
  test('shorter asks are unchanged: a minute at least, a missing or odd length is 10 minutes', () => {
    const dur = (durationMin) => JSON.parse(kickModRequest({ ...T, action: 'timeout', durationMin }).init.body).duration
    expect(dur(1)).toBe(1)
    expect(dur(0)).toBe(10)
    expect(dur('x')).toBe(10)
    expect(dur(undefined)).toBe(10)
    expect(dur(5.9)).toBe(5)
  })
  test('a ban is never held to the timeout cap', () => {
    expect(kickModRequest({ ...T, action: 'ban', durationMin: 99999 }).init.method).toBe('POST')
  })
})

describe('a refusal with no words of ours', () => {
  const reply = (status, text) => ({ ok: false, status, text: async () => text, json: async () => ({}) })
  test('400 / 422 read as kick refusing it, with the status, not its body', async () => {
    for (const status of [400, 422]) {
      const a = await kickModAnswer(reply(status, '{"message":"some words","secret":"x"}'), false)
      expect(a).toEqual({ ok: false, status, error: `kick refused it (${status})` })
    }
  })
  test('mapped statuses keep their words', async () => {
    expect((await kickModAnswer(reply(404, ''), false)).error).toBe('user or message not found on kick')
    expect((await kickModAnswer(reply(429, ''), false)).error).toBe('kick rate limited — wait a moment')
    expect((await kickModAnswer(reply(403, ''), false)).error).toBe(
      "you're not a mod on kick here (or your kick session expired)",
    )
  })
  test('a web route refusal and a success are as before', async () => {
    expect((await kickModAnswer(reply(400, 'x'), true)).error).toBe('kick refused it (400)')
    expect(await kickModAnswer({ ok: true, status: 204, json: async () => null, text: async () => '' }, false)).toEqual(
      {
        ok: true,
      },
    )
    expect(
      await kickModAnswer(
        { ok: true, status: 200, json: async () => ({ data: { a: 1 } }), text: async () => '' },
        true,
      ),
    ).toEqual({ ok: true, data: { a: 1 } })
  })
})
