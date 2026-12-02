/**
 * One line sent to twitch and kick at once shows once in a merged pane.
 *
 * The desktop app (and the site) send one line to every platform a tab
 * carries. The pane used to fold those legs only when the send was announced
 * to it live (chat:origin_broadcast → isSentEcho); a pane opened after the
 * send, or filled from history, never heard of it and showed the line twice,
 * [T] and [K] (reported 2026-11-11). The fold is the site's rule (docs/send-fold.md): two legs
 * that carry the same send id are one send. Words and names prove nothing: the same words from
 * the same name on another platform, with no id on them, are two lines.
 */
import { afterAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MC = join(import.meta.dir, '..', 'src', 'multichat')
const IRC = readFileSync(join(MC, 'irc.js'), 'utf8')

function fn(src, name) {
  const start = src.indexOf(`function ${name}(`)
  if (start === -1) throw new Error(`"${name}" not found`)
  return src.slice(start, src.indexOf('\n}\n', start) + 2)
}

// merged-tab.js reads these as bundle globals; the real module is imported
// below so the fold runs as shipped (and counts toward coverage)
const SELF = { twitch: ['mellen'], kick: ['mellen_k'], youtube: [] }
globalThis.stripDupBypass = new Function(`const DUP_BYPASS_CHAR = '\\u{E0000}'
${fn(IRC, 'stripDupBypass')}
return stripDupBypass`)()
globalThis._unkickEmotes = (s) => String(s ?? '').replace(/\[emote:\d+:([^\]]+)\]/g, '$1')
globalThis.isSelf = (m, p) => (SELF[p] || []).includes(String(m.user || '').toLowerCase())
const lib = await import('../src/multichat/merged-tab.js')
afterAll(() => {
  for (const k of ['stripDupBypass', '_unkickEmotes', 'isSelf']) delete globalThis[k]
})

const T0 = 1_700_000_000_000
const line = (platform, user, text, dt = 0, extra = {}) => ({ platform, user, text, time: T0 + dt, ...extra })
const send = (id) => ({ hsSendId: id })
const shown = (msgs) => lib.foldSimulcastLegs(msgs).map((m) => `${m.platform}:${m.text}`)

test('your line on twitch and kick is one row, whichever names the platforms know you by', () => {
  expect(
    shown([line('twitch', 'mellen', 'gm chat', 0, send('s1')), line('kick', 'mellen_k', 'gm chat', 900, send('s1'))]),
  ).toEqual(['twitch:gm chat'])
})

test('the fold needs no announcement: legs replayed from history fold the same', () => {
  const history = [
    line('twitch', 'mellen', 'one', 0, send('s1')),
    line('kick', 'mellen_k', 'one', 1200, send('s1')),
    line('twitch', 'someone', 'hi', 1500),
    line('twitch', 'mellen', 'two', 60_000, send('s2')),
    line('kick', 'mellen_k', 'two', 60_700, send('s2')),
  ]
  expect(shown(history)).toEqual(['twitch:one', 'twitch:hi', 'twitch:two'])
})

test('three platforms, one row', () => {
  expect(
    shown([
      line('kick', 'mellen_k', 'yo', 0, send('s1')),
      line('twitch', 'mellen', 'yo', 300, send('s1')),
      line('youtube', 'mellen', 'yo', 2000, send('s1')),
    ]),
  ).toEqual(['kick:yo'])
})

test('what one platform adds to the words does not split the legs', () => {
  const dupMark = 'same again \u{E0000}'
  expect(
    shown([line('twitch', 'mellen', dupMark, 0, send('s1')), line('kick', 'mellen_k', 'same again', 400, send('s1'))]),
  ).toEqual([`twitch:${dupMark}`])
  expect(
    shown([
      line('kick', 'mellen_k', 'nice [emote:39251:KEKW]', 0, send('s2')),
      line('twitch', 'mellen', 'nice KEKW', 400, send('s2')),
    ]),
  ).toEqual(['kick:nice [emote:39251:KEKW]'])
})

test('saying it again on the same platform is a second row', () => {
  expect(shown([line('twitch', 'mellen', 'gg'), line('twitch', 'mellen', 'gg', 1000)])).toEqual([
    'twitch:gg',
    'twitch:gg',
  ])
})

test('a repeat on a platform the row already stands for is a real repeat', () => {
  expect(
    shown([
      line('twitch', 'mellen', 'gg', 0, send('s1')),
      line('kick', 'mellen_k', 'gg', 500, send('s1')),
      line('kick', 'mellen_k', 'gg', 1500, send('s1')),
    ]),
  ).toEqual(['twitch:gg', 'kick:gg'])
})

test('the same words with no send id on them are separate lines, whoever says them', () => {
  expect(shown([line('twitch', 'mellen', 'lol'), line('kick', 'stranger', 'lol', 500)])).toEqual([
    'twitch:lol',
    'kick:lol',
  ])
  expect(shown([line('twitch', 'mellen', 'lol'), line('kick', 'mellen_k', 'lol', 500)])).toEqual([
    'twitch:lol',
    'kick:lol',
  ])
  expect(shown([line('twitch', 'xqc', 'W'), line('kick', 'xqc', 'W', 800)])).toEqual(['twitch:W', 'kick:W'])
})

test('two different send ids never fold, at any distance apart', () => {
  expect(
    shown([line('twitch', 'mellen', 'gm', 0, send('s1')), line('kick', 'mellen_k', 'gm', 300, send('s2'))]),
  ).toEqual(['twitch:gm', 'kick:gm'])
})

test('the buffers keep every leg: the fold never touches the messages', () => {
  const a = line('twitch', 'mellen', 'keep', 0, send('s1'))
  const b = line('kick', 'mellen_k', 'keep', 300, send('s1'))
  lib.foldSimulcastLegs([a, b])
  expect(b.hidden).toBeUndefined()
  expect(Object.keys(b)).toEqual(['platform', 'user', 'text', 'time', 'hsSendId'])
})

test('the append path hands a leg of a send on screen to the render, and nothing else', () => {
  const rows = [{ _hsMsg: line('twitch', 'mellen', 'gm', 0, send('s1')) }]
  expect(lib.mayBeSimulcastLeg(line('kick', 'mellen_k', 'gm', 700, send('s1')), rows)).toBe(true)
  expect(lib.mayBeSimulcastLeg(line('kick', 'mellen_k', 'gm', 700), rows)).toBe(false)
  expect(lib.mayBeSimulcastLeg(line('kick', 'mellen_k', 'gm', 700, send('s2')), rows)).toBe(false)
  expect(lib.mayBeSimulcastLeg(line('twitch', 'mellen', 'gm', 700, send('s1')), rows)).toBe(false)
})
