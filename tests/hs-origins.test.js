/**
 * The server's word on a message id (seed + live chat:origin) gives the row its send id, the key the fold joins
 * legs by, and nothing more: [H] is a row folded from 2+ legs of one send, never an id alone (origin-tag-rule.test.js).
 * Keyed by id, never by text.
 */
import { afterAll, beforeEach, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { platformMark, platformMarksHtml } from '../src/lib/palette.js'

// a logo's letters ride on data-mark; a letter mark is its text
const letters = (pb) => pb.dataset.mark ?? pb.textContent
const asked = []
let reply = { ok: true, origins: [] }
globalThis.platformMark = platformMark
globalThis.platformMarksHtml = platformMarksHtml
globalThis.platformBadgesEnabled = true
globalThis.hostPlatform = 'twitch'
globalThis.safeSendMessage = (m) => {
  asked.push(m)
  return Promise.resolve(reply)
}
const win = new Window()
globalThis.document = win.document
const lib = await import('../src/multichat/hs-origins.js')
const { platformMarkHtml } = await import('../src/lib/palette.js')
afterAll(() => {
  for (const k of [
    'platformMark',
    'platformMarksHtml',
    'platformBadgesEnabled',
    'hostPlatform',
    'safeSendMessage',
    'document',
  ])
    delete globalThis[k]
})

beforeEach(() => {
  asked.length = 0
})

test('an id known before its row arrives: the row takes its send id', () => {
  lib.hsOriginNote('kick', 'k-1', 'send_a')
  const m = { platform: 'kick', id: 'k-1', channel: 'room1', text: 'hi' }
  expect(lib.hsOriginStamp(m)).toBe(true)
  expect(m.hsSendId).toBe('send_a')
})

test('twitch rows carry no platform and still match; yt aliases fold', () => {
  lib.hsOriginNote('twitch', 't-1', '')
  expect(lib.hsOriginStamp({ id: 't-1', channel: 'room2' })).toBe(true)
  lib.hsOriginNote('yt', 'y-1', '')
  expect(lib.hsOriginStamp({ platform: 'youtube', id: 'y-1', channel: 'room3' })).toBe(true)
})

test('never by text, never across platforms', () => {
  lib.hsOriginNote('twitch', 't-2', 's')
  expect(lib.hsOriginStamp({ platform: 'twitch', text: 'same words', channel: 'room4' })).toBe(false)
  expect(lib.hsOriginStamp({ platform: 'kick', id: 't-2', channel: 'room4' })).toBe(false)
  expect(lib.hsOriginStamp({ platform: 'twitch', id: 'other', text: 'same words', channel: 'room4' })).toBe(false)
})

test('an own echo typed on another host still matches by its transport id', () => {
  lib.hsOriginNote('twitch', 't-3', '')
  expect(lib.hsOriginStamp({ platform: 'twitch', sentHost: 'kick', id: 't-3', channel: 'room5' })).toBe(true)
})

test('the first row of a channel asks for its seed once; the answer stamps later rows and repaints', async () => {
  reply = {
    ok: true,
    data: {
      origins: [
        { message_id: 'seed-1', origin: 'heatsync', send_id: 'send_s' },
        { message_id: 'seed-2', origin: 'other' },
      ],
    },
  }
  const host = document.createElement('div')
  host.id = 'hs-mc-messages'
  document.body.append(host)
  const row = document.createElement('div')
  row._hsMsg = { platform: 'kick', id: 'seed-1', channel: 'seedroom' }
  row.innerHTML = platformMarkHtml('kick')
  host.append(row)
  lib.hsOriginStamp(row._hsMsg) // first row of seedroom: asks
  lib.hsOriginStamp({ platform: 'kick', id: 'x', channel: 'seedroom' }) // same channel: does not ask again
  await new Promise((r) => setTimeout(r, 0))
  expect(asked).toEqual([{ type: 'api_fetch', path: '/api/chat/origins?platform=kick&channel=seedroom&limit=500' }])
  await new Promise((r) => setTimeout(r, 0))
  expect(row._hsMsg.hsSendId).toBe('send_s')
  expect(letters(row.querySelector('.hs-mc-platform-badge'))).toBe('[K]') // one leg here: still its own chat's letter
  expect(lib.hsOriginStamp({ platform: 'kick', id: 'seed-2', channel: 'seedroom' })).toBe(false)
  host.remove()
})

test('a failed seed is retried on a later row, not hammered', async () => {
  reply = { ok: false, error: 'offline' }
  lib.hsOriginStamp({ platform: 'kick', id: 'a', channel: 'flaky' })
  await new Promise((r) => setTimeout(r, 0))
  lib.hsOriginStamp({ platform: 'kick', id: 'b', channel: 'flaky' })
  await new Promise((r) => setTimeout(r, 0))
  expect(asked).toHaveLength(1)
})

test('a live origin gives the row on screen its send id, and no other row; the letter stays its chat', () => {
  const host = document.createElement('div')
  host.id = 'hs-mc-messages'
  document.body.append(host)
  const mk = (id, plat) => {
    const d = document.createElement('div')
    d._hsMsg = { platform: plat, id, channel: 'liveroom' }
    d.innerHTML = platformMarkHtml(plat)
    host.append(d)
    return d
  }
  const a = mk('live-1', 'twitch')
  const b = mk('live-2', 'twitch')
  lib.hsOriginLive({ platform: 'twitch', id: 'live-1', sendId: 'send_l' })
  const pb = a.querySelector('.hs-mc-platform-badge')
  expect(letters(pb)).toBe('[T]')
  expect(a._hsMsg.hsSendId).toBe('send_l')
  expect(b._hsMsg.hsSendId).toBeUndefined()
  // the server says the send reached 2+ chats but names none: the one chat the line was seen on, never a guess
  a._hsMsg.hsMulti = true
  lib.hsOriginRepaint()
  expect([...a.querySelectorAll('.hs-mc-platform-badge')].map((p) => p.dataset.mark)).toEqual(['[T]'])
  expect(letters(b.querySelector('.hs-mc-platform-badge'))).toBe('[T]')
  host.remove()
})

test('the chats the server names are the logos a row wears, twitch first; two rooms of one platform are one logo', () => {
  const host = document.createElement('div')
  host.id = 'hs-mc-messages'
  document.body.append(host)
  const mk = (id, plat) => {
    const d = document.createElement('div')
    d._hsMsg = { platform: plat, id, channel: 'chatsroom' }
    d.innerHTML = platformMarkHtml(plat)
    host.append(d)
    return d
  }
  const kickRow = mk('chats-1', 'kick')
  const twoRooms = mk('chats-2', 'twitch')
  lib.hsOriginLive({ platform: 'kick', id: 'chats-1', sendId: 's_c1', legs: 2, chats: ['twitch', 'kick'] })
  expect([...kickRow.querySelectorAll('.hs-mc-platform-badge')].map((p) => p.dataset.mark)).toEqual(['[T]', '[K]'])
  // legs is the count (two twitch rooms = 2), chats the platforms: one twitch logo
  lib.hsOriginLive({ platform: 'twitch', id: 'chats-2', sendId: 's_c2', legs: 2, chats: ['twitch'] })
  expect([...twoRooms.querySelectorAll('.hs-mc-platform-badge')].map((p) => p.dataset.mark)).toEqual(['[T]'])
  // an older server sends no chats: nothing changes, and a name that is no platform is ignored
  lib.hsOriginLive({ platform: 'twitch', id: 'chats-2', sendId: 's_c2', chats: ['mixer', 7] })
  expect([...twoRooms.querySelectorAll('.hs-mc-platform-badge')].map((p) => p.dataset.mark)).toEqual(['[T]'])
  host.remove()
})

test('a send known to have reached twitch and kick wears both logos, side by side, twitch first', () => {
  const host = document.createElement('div')
  host.id = 'hs-mc-messages'
  document.body.append(host)
  const d = document.createElement('div')
  d._hsMsg = { platform: 'kick', id: 'multi-1', channel: 'room', hsMulti: true, hsLegs: ['twitch'] }
  d.innerHTML = `<span class="hs-mc-ts">1:00</span>${platformMarkHtml('kick')}<span class="hs-mc-user">amy</span>`
  host.append(d)
  lib.hsOriginRepaint()
  expect([...d.querySelectorAll('.hs-mc-platform-badge')].map((p) => p.dataset.mark)).toEqual(['[T]', '[K]'])
  // the marks stand where the first stood: before the name, after the stamp
  expect(d.children[1].dataset.mark).toBe('[T]')
  expect(d.children[3].className).toContain('hs-mc-user')
  expect(lib.hsRowMarks({ platform: 'heatsync' })).toEqual([])
  expect(lib.hsRowMarks({ platform: 'yt' })).toEqual(['youtube'])
  host.remove()
})

test('the set is bounded', () => {
  for (let i = 0; i < 20_050; i++) lib.hsOriginNote('twitch', `cap-${i}`, '')
  expect(lib.hsOriginStamp({ id: 'cap-0', channel: 'caproom' })).toBe(false)
  expect(lib.hsOriginStamp({ id: 'cap-20049', channel: 'caproom' })).toBe(true)
})

// ── youtube: the origins key is the @handle (or UC id) in the tab's URL, never a video id,
// display name or config id; the room is joined with it; rows carry it for the seed.
test('the youtube origins key: handle without @, lowercase; legacy UC id; nothing else', () => {
  expect(lib.hsYtOriginsKey('https://www.youtube.com/@Strm_m9/live')).toBe('strm_m9')
  expect(lib.hsYtOriginsKey('https://www.youtube.com/@some.name-1')).toBe('some.name-1')
  expect(lib.hsYtOriginsKey('https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv/live')).toBe(
    'ucabcdefghijklmnopqrstuv',
  )
  expect(lib.hsYtOriginsKey('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(null)
  expect(lib.hsYtOriginsKey('')).toBe(null)
  expect(lib.hsYtOriginsKey(null)).toBe(null)
})

test('a youtube tab joins the room under its origins key, once, and rows are seeded under that key', async () => {
  asked.length = 0
  reply = { ok: true, data: { origins: [{ message_id: 'yt-9', origin: 'heatsync', send_id: 's9' }] } }
  expect(lib.hsYtOriginRoom('tabA', 'https://www.youtube.com/@Streamer/live')).toBe('streamer')
  lib.hsYtOriginRoom('tabA', 'https://www.youtube.com/@Streamer/live') // the watchdog re-subscribes on a timer
  expect(asked).toEqual([{ type: 'ws_send', data: { type: 'channel:join', platform: 'youtube', channel: 'streamer' } }])
  expect(lib.hsYtOriginRoom('tabB', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(null)
  expect(lib.hsYtOriginKeyOf('tabA')).toBe('streamer')
  expect(lib.hsYtOriginKeyOf('tabB')).toBe(undefined)

  asked.length = 0
  // a youtube row's channel is a twitch/kick hint or 'youtube': the seed must use originKey instead
  const row = { platform: 'youtube', id: 'yt-9', channel: 'somekickname', originKey: 'streamer' }
  lib.hsOriginStamp(row)
  await new Promise((r) => setTimeout(r, 0))
  expect(asked).toEqual([{ type: 'api_fetch', path: '/api/chat/origins?platform=youtube&channel=streamer&limit=500' }])
  lib.hsOriginStamp(row) // the answer is in: the row has its send id
  expect(row.hsSendId).toBe('s9')
  asked.length = 0
  lib.hsOriginStamp({ platform: 'youtube', id: 'yt-10', channel: 'youtube' }) // no key: nothing to ask
  await new Promise((r) => setTimeout(r, 0))
  expect(asked).toEqual([])
})

// ── reconnect: an origin missed during a drop is recovered by re-seeding what was seeded
test('after a reconnect every already-seeded channel is asked again; a channel never seeded is not', async () => {
  reply = { ok: true, data: { origins: [] } }
  lib.hsOriginStamp({ platform: 'kick', id: 'r1', channel: 'resa' })
  lib.hsOriginStamp({ platform: 'twitch', id: 'r2', channel: 'resb' })
  await new Promise((r) => setTimeout(r, 0))
  asked.length = 0
  reply = { ok: true, data: { origins: [{ message_id: 'missed-1', origin: 'heatsync', send_id: 'sm' }] } }
  lib.hsOriginsReseed()
  await new Promise((r) => setTimeout(r, 0))
  const paths = asked.map((a) => a.path)
  expect(paths).toContain('/api/chat/origins?platform=kick&channel=resa&limit=500')
  expect(paths).toContain('/api/chat/origins?platform=twitch&channel=resb&limit=500')
  expect(paths.filter((p) => p.includes('channel=resa'))).toHaveLength(1)
  expect(paths.some((p) => p.includes('neverseen'))).toBe(false)
  expect(lib.hsOriginStamp({ platform: 'twitch', id: 'missed-1', channel: 'resb' })).toBe(true)
})
