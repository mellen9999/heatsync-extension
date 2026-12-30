// One stream start is ONE row, whichever platforms tell it (multichat join-row.js). The first platform to report
// draws its row at once; another platform telling the same person's same go-live (or the same switch) inside ten
// minutes adds its mark to that row in place — no second row, the first title stays. Past ten minutes the other
// platform's telling is a row of its own. The worker names the leg that was live already (`peer`) for a person
// whose handles differ.
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bootSw, disposeAll } from './harness/sw.js'

afterEach(disposeAll)

const src = (...p) => readFileSync(join(import.meta.dir, '..', 'src', ...p), 'utf8')
const AUTH = { name: 'auth', value: 'tok-1', domain: 'heatsync.org' }

function rows() {
  return new Function(
    `const streamEventPlatform = (p) => { const v = String(p || '').toLowerCase(); return v === 'youtube' || v === 'yt' ? 'youtube' : v === 'kick' ? 'kick' : 'twitch' }
const platformMarkHtml = (p) => '[' + p[0].toUpperCase() + ']'
${src('multichat', 'join-row.js')}
return { joinStreamRow, joinedPlatforms, joinedMarksHtml, sameRow, JOIN_MS }`,
  )()
}
const ring = (...items) => ({ tail: (n) => items.slice(-n) })
const live = (platform, extra = {}) => ({
  type: 'stream-event',
  eventClass: 'event-follow event-online',
  text: '[peanut] ◆ went live — Just Chatting',
  channel: 'peanut',
  platform,
  time: 1_000_000,
  ...extra,
})
const told = (platform, text = '[peanut] ◆ went live — Just Chatting', eventClass = 'event-follow event-online') => ({
  eventClass,
  text,
  platform,
})
const names = (...n) => new Set(n)

describe('the row', () => {
  test('a second platform inside ten minutes joins the first row, in place, and the first title stays', () => {
    const { joinStreamRow, JOIN_MS } = rows()
    const first = live('kick', { title: 'kick title' })
    const buf = ring(first)
    const got = joinStreamRow(
      [buf],
      names('peanut'),
      { ...told(undefined), title: 'twitch title' },
      1_000_000 + JOIN_MS - 1,
    )
    expect(got).toBe(first)
    expect(first.also).toEqual(['twitch'])
    expect(first.title).toBe('kick title')
    expect(first._rev).toBe(1)
  })

  test('its platform already on the row, the other kind of news, another person: no join', () => {
    const { joinStreamRow } = rows()
    const first = live('kick')
    const now = 1_000_500
    expect(joinStreamRow([ring(first)], names('peanut'), told('kick'), now)).toBe(false)
    expect(
      joinStreamRow(
        [ring(first)],
        names('peanut'),
        told(undefined, '[peanut] ◆ switched to Dune', 'event-update'),
        now,
      ),
    ).toBe(false)
    expect(joinStreamRow([ring(first)], names('walnut'), told(undefined), now)).toBe(false)
    expect(first.also).toBeUndefined()
  })

  test('ten minutes on the other platform is a row of its own, and a row of its own is not swallowed as a repeat', () => {
    const { joinStreamRow, sameRow, JOIN_MS } = rows()
    const first = live('kick')
    expect(joinStreamRow([ring(first)], names('peanut'), told(undefined), 1_000_000 + JOIN_MS)).toBe(false)
    expect(sameRow(first, { ...told(undefined) })).toBe(false)
    expect(sameRow(first, { ...told('kick') })).toBe(true)
  })

  test('a switch joins only the same words; the worker names the leg of a person with another handle', () => {
    const { joinStreamRow } = rows()
    const sw = live('kick', {
      eventClass: 'event-follow event-update',
      text: '[as_exgold] ◆ switched to Dune',
      channel: 'as_exgold',
    })
    const now = 1_000_900
    const other = told(undefined, '[asmongold] ◆ switched to Stonewards', 'event-follow event-update')
    expect(joinStreamRow([ring(sw)], names('asmongold', 'as_exgold'), other, now)).toBe(false)
    const same = told(undefined, '[asmongold] ◆ switched to Dune', 'event-follow event-update')
    expect(joinStreamRow([ring(sw)], names('asmongold'), same, now)).toBe(false)
    expect(joinStreamRow([ring(sw)], names('asmongold', 'as_exgold'), same, now)).toBe(sw)
    expect(sw.also).toEqual(['twitch'])
  })

  test('the marks come in one order whoever told first, and a lone platform has none to add', () => {
    const { joinedPlatforms, joinedMarksHtml } = rows()
    expect(joinedPlatforms('kick', ['twitch'])).toEqual(['twitch', 'kick'])
    expect(joinedPlatforms(undefined, ['youtube', 'kick'])).toEqual(['twitch', 'kick', 'youtube'])
    expect(joinedMarksHtml('kick', ['twitch'], 'twitch')).toBe('[T][K]')
  })
})

describe('worker -> tabs', () => {
  test('a second platform going live for the same person says it is a real go-live and names the leg already live', async () => {
    const sw = await bootSw({ cookies: [AUTH], tabs: [{ id: 7, url: 'https://www.twitch.tv/vorbo' }], sockets: 'open' })
    sw.socket().receive({
      type: 'follow:stream:online',
      platform: 'kick',
      channel: 'peanut',
      game: 'Just Chatting',
      title: 'k',
    })
    await sw.settle()
    sw.socket().receive({
      type: 'follow:stream:online',
      platform: 'twitch',
      channel: 'peanut',
      game: 'Just Chatting',
      title: 't',
    })
    await sw.settle()
    const [first, second] = sw.broadcasts('follow_stream_event').map((m) => m.message)
    expect(first).toMatchObject({ platform: 'kick', fresh: true, peer: '' })
    expect(second).toMatchObject({ platform: 'twitch', fresh: true, peer: 'peanut' })
  })
})
