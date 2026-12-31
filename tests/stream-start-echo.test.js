// One stream start is ONE line: a go-live and the switch into the game it names (itsaident, both 11:06) show only the
// went-live row, in either order, from a frame or from history. A real switch later, away and back, or into any other
// game, still gets its own row. The two rows also name the streamer alike (same id, so the same badges).
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isStartEcho, START_ECHO_MS, startEchoRows, streamerIdFor } from '../src/multichat/stream-line-ids.js'

const src = (...p) => readFileSync(join(import.meta.dir, '..', 'src', ...p), 'utf8')
const T0 = Date.parse('2026-12-31T19:06:00Z')
const live = (game = 'Just Chatting', time = T0, extra = {}) => ({
  type: 'stream-event',
  eventClass: 'event-online',
  text: `[itsaident] ◆ went live — ${game}`,
  channel: 'itsaident',
  time,
  ...extra,
})
const sw = (game = 'Just Chatting', time = T0 + 1500, extra = {}) => ({
  type: 'stream-event',
  eventClass: 'event-update',
  text: `[itsaident] ◆ switched — ${game}`,
  channel: 'itsaident',
  time,
  ...extra,
})

describe('a switch into the go-live game is the go-live echo', () => {
  test('the switch after the go-live, the switch before it, and the old wording are all echoes', () => {
    expect(isStartEcho([live()], sw())).toBe(true)
    expect(isStartEcho([live('Just Chatting', T0 + 2000)], sw('Just Chatting', T0))).toBe(true)
    expect(isStartEcho([live()], { ...sw(), text: '[itsaident] ◆ switched to Just Chatting' })).toBe(true)
  })
  test('a history go-live at the stream start echoes the replayed switch of the same minute', () => {
    expect(isStartEcho([live('Just Chatting', T0, { histWentLive: true })], sw('Just Chatting', T0 + 45_000))).toBe(
      true,
    )
  })
  test('the game compares without case, and a followed row (event-follow) counts the same', () => {
    expect(isStartEcho([live('just chatting', T0, { eventClass: 'event-follow event-online' })], sw())).toBe(true)
  })
  test('a real switch is never an echo: another game, a go-live that named none, another channel or platform', () => {
    expect(isStartEcho([live()], sw('Elden Ring'))).toBe(false)
    expect(isStartEcho([{ ...live(), text: '[itsaident] ◆ went live' }], sw())).toBe(false)
    expect(isStartEcho([live('Just Chatting', T0, { channel: 'other' })], sw())).toBe(false)
    expect(isStartEcho([live('Just Chatting', T0, { platform: 'kick' })], sw())).toBe(false)
    expect(isStartEcho([], sw())).toBe(false)
  })
  test('away and back is two real switches: the back-to-it row has another line between it and the go-live', () => {
    const rows = [live(), sw('Elden Ring', T0 + 30_000)]
    expect(isStartEcho(rows, sw('Just Chatting', T0 + 60_000))).toBe(false)
    expect(isStartEcho(rows, rows[1])).toBe(false)
  })
  test('a switch into the same game long after the go-live is its own row (past the window)', () => {
    expect(isStartEcho([live()], sw('Just Chatting', T0 + START_ECHO_MS + 1))).toBe(false)
  })
  test('a go-live names the echoes to take out: only the switch rows it makes a second line', () => {
    const echo = sw()
    const real = sw('Elden Ring', T0 + 300_000)
    const later = sw('Just Chatting', T0 + 600_000)
    const rows = [echo, real, later]
    expect(startEchoRows(rows, live())).toEqual([echo])
    expect(startEchoRows(rows, sw())).toEqual([])
  })
})

describe('the wiring', () => {
  const JOIN = src('multichat', 'join-row.js')
  const MAIN = src('multichat', 'main.js')
  test('both frame handlers ask echoGoLive right after the join, before a row is drawn', () => {
    expect(
      MAIN.match(/joinGoLive\(msg, channel, eventClass, text\) \|\| echoGoLive\(msg, channel, eventClass, text\)/g)
        ?.length,
    ).toBe(2)
  })
  test('echoGoLive drops a switch that echoes and takes the echoes out when a go-live comes', () => {
    expect(JOIN).toMatch(
      /event-update'\)\) return joinBuffers\(names\)\.some\(\(b\) => isStartEcho\(b\.getAll\(\), row\)\)/,
    )
    expect(JOIN).toContain('dropStartEchoes(joinBuffers(names), row)')
    expect(JOIN).toContain('forgetStreamEvent(m)')
  })
  test('history: the start-time go-live drops the echo, a replayed switch is not added beside one', () => {
    const SETTINGS = src('multichat', 'main-settings.js')
    expect(SETTINGS).toContain('dropStartEchoes(joinBuffers(new Set([ch])), evt)')
    expect(SETTINGS.match(/isStartEcho\(existing, evt\)/g)?.length).toBe(2)
  })
})

describe('the two rows name the streamer alike', () => {
  test('a row with no id of its own borrows the one the channel last carried, per platform', () => {
    expect(streamerIdFor('twitch', 'itsaident', '41234')).toBe('41234')
    expect(streamerIdFor('twitch', 'ItsAident', '')).toBe('41234')
    expect(streamerIdFor('kick', 'itsaident', '')).toBe('')
    expect(streamerIdFor('twitch', 'nobody', '')).toBe('')
  })
  test('the row builder takes the badges from the one source for both kinds', () => {
    const MSGS = src('multichat', 'main-messages.js')
    expect(MSGS).toContain('look ? streamerIdFor(evtPlat, chLc, ownUid) : ownUid')
    expect(MSGS.match(/hsNameBadges\(evt\)/g)?.length).toBe(1)
  })
})
