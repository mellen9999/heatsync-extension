/**
 * Every leg a send went out on is filed with the server by the extension, not left to a witness.
 *
 * 12-04: a twitch+kick(+youtube) send drew a second [H] row, and the server's origins held ONE leg per
 * send. Kick and youtube legs are filed from their own echo, but twitch relied on the server witnessing
 * the echo against the send's tag, and the tag only left after Promise.all([kick, twitch]): a kick leg
 * with a slow answer (direct post, bridge window) sent it after twitch's echo was already archived, so
 * the twitch leg never got a durable origin. Now the tag leaves with the twitch line, and the own twitch
 * echo is filed like kick's (the same POST, the first writer wins).
 *
 * hs-origins.js runs for real; the send and the echo handler are pinned at source level.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const read = (f) => readFileSync(join(MC, f), 'utf8')

let origins
let posted
let sent
const saved = {}
const GLOBALS = ['safeSendMessage', 'peekSentRefs', 'lawStored', 'document']

beforeAll(async () => {
  for (const k of GLOBALS) saved[k] = globalThis[k]
  globalThis.safeSendMessage = (m) => {
    sent.push(m)
    if (m.type === 'api_fetch' && m.method === 'POST') posted.push(m.body)
    return Promise.resolve({})
  }
  globalThis.document = { getElementById: () => null }
  origins = await import('../src/multichat/hs-origins.js')
})
afterAll(() => {
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete globalThis[k]
    else globalThis[k] = saved[k]
  }
})
beforeEach(() => {
  posted = []
  sent = []
  globalThis.peekSentRefs = undefined
  globalThis.lawStored = (r) => r
})

test('an own twitch echo is filed: platform, channel, message id, send id', () => {
  origins.hsWitnessOwnEcho('twitch', 'ChannelX', 'tw-uuid-1', 's-t1', 'gm')
  expect(posted.map((b) => [b.platform, b.channel, b.message_id, b.send_id, b.origin])).toEqual([
    ['twitch', 'channelx', 'tw-uuid-1', 's-t1', 'heatsync'],
  ])
})

test('the filed twitch leg is stamped at once: the fold does not wait for the server', () => {
  origins.hsWitnessOwnEcho('twitch', 'channelx', 'tw-uuid-2', 's-t2', 'gm')
  const row = { id: 'tw-uuid-2', channel: 'channelx', text: 'gm', time: 1 }
  expect(origins.hsOriginStamp(row)).toBe(true)
  expect(row.hsSendId).toBe('s-t2')
})

test('the emotes the line shipped ride the twitch filing too, as they do for kick', () => {
  globalThis.peekSentRefs = () => ({ text: 'gm KEKW', refs: { KEKW: { id: 'e1' } } })
  origins.hsWitnessOwnEcho('twitch', 'channelx', 'tw-uuid-3', 's-t3', 'gm KEKW')
  expect(posted[0].refs).toEqual({ KEKW: { id: 'e1' } })
  expect(posted[0].text).toBe('gm KEKW')
})

test('one filing per message id, however many times the echo is read', () => {
  origins.hsWitnessOwnEcho('twitch', 'channelx', 'tw-uuid-4', 's-t4', 'gm')
  origins.hsWitnessOwnEcho('twitch', 'channelx', 'tw-uuid-4', 's-t4', 'gm')
  expect(posted).toHaveLength(1)
})

test('the twitch echo handler files the leg instead of only noting it', () => {
  const src = read('main.js')
  const at = src.indexOf("if (isSelf(msg, 'twitch')) {\n      const sid = peekSentId(")
  expect(at).toBeGreaterThan(-1)
  expect(src.slice(at, at + 260)).toContain("hsWitnessOwnEcho('twitch', msg.channel, msg.id, sid, msg.text)")
})

test("the send's twitch tag leaves with the twitch line, not after the kick leg settles", () => {
  const src = read('input.js')
  const start = src.indexOf('const twitchPromise = sendToTwitch')
  const chain = src.slice(start, src.indexOf('Promise.resolve(null)', start))
  expect(start).toBeGreaterThan(-1)
  expect(chain).toContain('sendIrcMessage(twitchName, twitchText, tok, twitchReplyId, twitchNick)')
  expect(chain).toContain('hsTagTwitchSend(restText, twitchName, _sendId, lawStored(shipped.refs))')
  // and nothing re-sends it behind Promise.all
  const gate = src.slice(src.indexOf('Promise.all([kickPromise, twitchPromise])'))
  expect(gate.slice(0, gate.indexOf('keepTempTabAfterSend')).includes('hsTagTwitchSend')).toBe(false)
})
