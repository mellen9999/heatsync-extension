/**
 * A send made from the extension is recorded server-side, so every viewer folds its legs
 * into one row and the send counts: ONE send id per user send; twitch is tagged with
 * chat:origin_tag after the socket write succeeded; kick and youtube go browser →
 * platform (not through the server), so their own echo is witnessed with its real
 * message id (POST /api/chat/origins) — only when the echo is provably ours.
 */
import { afterAll, beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { platformMark } from '../src/lib/palette.js'

const sent = []
globalThis.platformMark = platformMark
globalThis.safeSendMessage = (m) => {
  sent.push(m)
  return Promise.resolve({ ok: true })
}
const lib = await import('../src/multichat/hs-origins.js')
afterAll(() => {
  for (const k of ['platformMark', 'safeSendMessage']) delete globalThis[k]
})
beforeEach(() => {
  sent.length = 0
})

const SEND_ID_RE = /^[A-Za-z0-9-]{1,64}$/ // the server's, record-chat-origin.ts

test('a send id is one fresh token the server accepts', () => {
  const a = lib.hsNewSendId()
  expect(SEND_ID_RE.test(a)).toBe(true)
  expect(lib.hsNewSendId()).not.toBe(a)
})

test('twitch origin_tag: the words, the lowercase login, the send id, through ws_send', () => {
  lib.hsTagTwitchSend('gm chat', 'SomeStreamer', 'abc-123')
  expect(sent).toEqual([
    { type: 'ws_send', data: { type: 'chat:origin_tag', text: 'gm chat', channel: 'somestreamer', sendId: 'abc-123' } },
  ])
})

test('origin_tag carries the refs it is handed, and only when there are some', () => {
  const refs = { catJAM: { p: '7tv', id: '60ae958e229664e8667aea38' } }
  lib.hsTagTwitchSend('gm catJAM', 'x', 'id-1', refs)
  lib.hsTagTwitchSend('gm', 'x', 'id-2', undefined)
  expect(sent[0].data.refs).toEqual(refs)
  expect('refs' in sent[1].data).toBe(false)
})

test('no text or no channel: nothing is sent', () => {
  lib.hsTagTwitchSend('', 'x', 'a')
  lib.hsTagTwitchSend('hi', '', 'a')
  expect(sent).toEqual([])
})

test('witnessing an own kick/youtube echo posts the origin once, with the send id', () => {
  lib.hsWitnessOwnEcho('kick', 'Room', 'k-uuid-1', 'send-1')
  lib.hsWitnessOwnEcho('kick', 'Room', 'k-uuid-1', 'send-1')
  lib.hsWitnessOwnEcho('youtube', 'streamer', 'yt-id-1', 'send-1')
  expect(sent).toEqual([
    {
      type: 'api_fetch',
      path: '/api/chat/origins',
      method: 'POST',
      auth: true,
      body: { platform: 'kick', channel: 'room', message_id: 'k-uuid-1', origin: 'heatsync', send_id: 'send-1' },
    },
    {
      type: 'api_fetch',
      path: '/api/chat/origins',
      method: 'POST',
      auth: true,
      body: { platform: 'youtube', channel: 'streamer', message_id: 'yt-id-1', origin: 'heatsync', send_id: 'send-1' },
    },
  ])
})

test('no message id, no key, or no send id of ours: nothing is posted', () => {
  lib.hsWitnessOwnEcho('kick', 'room', '', 's')
  lib.hsWitnessOwnEcho('youtube', undefined, 'y', 's') // a youtube row with no origins key
  lib.hsWitnessOwnEcho('kick', 'room', 'k2', '') // an echo we did not send
  expect(sent).toEqual([])
})

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const INPUT = read('input.js')

test('the composer mints one send id and every leg shares it', () => {
  expect((INPUT.match(/hsNewSendId\(\)/g) || []).length).toBe(1)
  // the same send id goes to the tracker with the platforms the send went to (a youtube echo pairs only with those)
  expect(INPUT).toContain(
    [
      'trackSentMessage(',
      '    restText,',
      '    _echoHost,',
      '    _synthId,',
      '    _echoCount || 1,',
      '    !!reply?.msgId,',
      '    _sendId,',
      '    shipped,',
      "    [sendToTwitch && 'twitch', sendToKick && 'kick', sendToYoutube && 'youtube'].filter(Boolean),",
      '  )',
    ].join('\n'),
  )
})

test('twitch is tagged only where the socket write succeeded', () => {
  // the refs go out in the shape the server stores ({p,id,a}), never the row's own shape (a url)
  const tags = [...INPUT.matchAll(/hsTagTwitchSend\((.*?)\)\n/g)].map((m) => m[1])
  expect(tags).toEqual([
    'restText, twitchName, _sendId, lawStored(shipped.refs)',
    'restText, targetChannel, _sendId, lawStored(shipped.refs)',
    // a tab's extra channels (sendRestLegs): tagged inside their own write's `r === true` too
    'restText, l.channel, sendId, lawStored(shipped.refs)',
  ])
  // dual path: inside the twitch leg's own `if (r === true)` (it does not wait for kick); twitch-only path: inside `if (result === true)`
  expect(INPUT).toContain('if (r === true) hsTagTwitchSend(restText, twitchName, _sendId, lawStored(shipped.refs))')
  const only = INPUT.indexOf('hsTagTwitchSend(restText, targetChannel, _sendId, lawStored(shipped.refs))')
  expect(INPUT.slice(only - 200, only)).toContain('if (result === true) {')
})

test('kick and youtube echoes are witnessed only when provably ours', () => {
  expect(read('main.js')).toMatch(/isSelf\(msg, 'kick'\)[\s\S]{0,200}hsWitnessOwnEcho\('kick'/)
  expect(read('social.js')).toMatch(
    /isSelf\(ytMsg, 'youtube'\)[\s\S]{0,200}hsWitnessOwnEcho\(\s*'youtube',\s*ytMsg\.originKey/,
  )
})

// 2026-12-06: the ext held a login the server refused, every origin POST came back 401 (77 of them) and the
// room drew its emote picks as plain words. A refused witness says so once, in the panels' own log-in words.
test('a witness refused with 401 shows the log-in notice once, a different failure shows nothing', async () => {
  const toasts = []
  const keep = [globalThis.safeSendMessage, globalThis.showToast, globalThis.t]
  globalThis.showToast = (msg, type) => toasts.push([msg, type])
  globalThis.t = (k) => k
  globalThis.hsAuthToken = true // the notice is for a session that was signed in and got refused
  try {
    globalThis.safeSendMessage = () => Promise.resolve({ ok: false, status: 500, error: '500' })
    lib.hsWitnessOwnEcho('kick', 'Room', 'k-5xx', 'send-5xx')
    await new Promise((r) => setImmediate(r))
    expect(toasts).toEqual([])
    globalThis.safeSendMessage = () => Promise.resolve({ ok: false, status: 401, error: 'Unauthorized' })
    lib.hsWitnessOwnEcho('kick', 'Room', 'k-401-a', 'send-401-a')
    lib.hsWitnessOwnEcho('kick', 'Room', 'k-401-b', 'send-401-b')
    await new Promise((r) => setImmediate(r))
    expect(toasts).toEqual([['mc_social_home_login', 'info']])
  } finally {
    ;[globalThis.safeSendMessage, globalThis.showToast, globalThis.t] = keep
    if (keep[1] === undefined) delete globalThis.showToast
    if (keep[2] === undefined) delete globalThis.t
    delete globalThis.hsAuthToken
  }
})

// 12-06: signed out, the extension makes no origin POST at all (it can only be refused) and says nothing: the line's
// picks ride its ticket instead. Not yet read (null) is not signed out: the POST still goes.
test('signed out: no origin POST and no notice; the stamp stays local; not-yet-read still posts', async () => {
  const posts = []
  const toasts = []
  const keep = [globalThis.safeSendMessage, globalThis.showToast, globalThis.t]
  globalThis.showToast = (msg) => toasts.push(msg)
  globalThis.t = (k) => k
  globalThis.safeSendMessage = (m) => {
    posts.push(m.path)
    return Promise.resolve({ ok: false, status: 401, error: 'Unauthorized' })
  }
  try {
    globalThis.hsAuthToken = false
    lib.hsWitnessOwnEcho('kick', 'Room', 'k-out-1', 'send-out-1')
    await new Promise((r) => setImmediate(r))
    expect(posts).toEqual([])
    expect(toasts).toEqual([])
    globalThis.hsAuthToken = null
    lib.hsWitnessOwnEcho('kick', 'Room', 'k-null-1', 'send-null-1')
    await new Promise((r) => setImmediate(r))
    expect(posts).toEqual(['/api/chat/origins'])
    expect(toasts).toEqual([]) // refused, but never believed signed in: nothing to say
  } finally {
    ;[globalThis.safeSendMessage, globalThis.showToast, globalThis.t] = keep
    if (keep[1] === undefined) delete globalThis.showToast
    if (keep[2] === undefined) delete globalThis.t
    delete globalThis.hsAuthToken
  }
})

// 12-26: the tag never depends on the server's word or on being signed in: a signed-out own echo keeps its
// chat's letter and still carries the send id for the fold.
test('signed out: the own echo keeps its platform tag but still carries the send id for the fold', () => {
  const keep = globalThis.hsAuthToken
  globalThis.hsAuthToken = false
  try {
    lib.hsWitnessOwnEcho('twitch', 'room', 'so-1', 'send-so')
    const m = { id: 'so-1', platform: 'twitch', text: 'gm' }
    lib.hsOriginStamp(m)
    expect(lib.hsRowTag(m)).toBe('twitch')
    expect(m.hsSendId).toBe('send-so')
    expect(sent).toEqual([])
    // the server's own word later (another device, a seed) changes nothing about the letter
    lib.hsOriginNote('twitch', 'so-1', 'send-so')
    expect(lib.hsOriginStamp(m)).toBe(true)
    expect(lib.hsRowTag(m)).toBe('twitch')
  } finally {
    globalThis.hsAuthToken = keep
  }
})

test('signed in: an accepted claim and a refused one (401) both keep the chat letter and the send id', async () => {
  const keep = [globalThis.safeSendMessage, globalThis.hsAuthToken]
  globalThis.hsAuthToken = true
  try {
    globalThis.safeSendMessage = () => Promise.resolve({ ok: true })
    lib.hsWitnessOwnEcho('kick', 'room', 'si-ok', 'send-ok')
    await new Promise((r) => setImmediate(r))
    const ok = { id: 'si-ok', platform: 'kick', text: 'gm' }
    expect(lib.hsOriginStamp(ok)).toBe(true)
    expect(lib.hsRowTag(ok)).toBe('kick')

    globalThis.safeSendMessage = () => Promise.resolve({ ok: false, status: 401, error: 'Unauthorized' })
    lib.hsWitnessOwnEcho('kick', 'room', 'si-401', 'send-401')
    await new Promise((r) => setImmediate(r))
    const no = { id: 'si-401', platform: 'kick', text: 'gm' }
    lib.hsOriginStamp(no)
    expect(lib.hsRowTag(no)).toBe('kick')
    expect(no.hsSendId).toBe('send-401') // still folds by send id
  } finally {
    ;[globalThis.safeSendMessage, globalThis.hsAuthToken] = keep
  }
})
