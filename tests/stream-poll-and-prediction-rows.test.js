// A connected streamer's poll and prediction, as the server fans them out (stream:poll, stream:prediction): the
// worker hands them to the tabs, the multichat draws the server's words on the poll / pred switch, and an opening
// the twitch page already said is not said twice.
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bootSw, disposeAll } from './harness/sw.js'

afterEach(disposeAll)

const src = (...p) => readFileSync(join(import.meta.dir, '..', 'src', ...p), 'utf8')
const AUTH = { name: 'auth', value: 'tok-1', domain: 'heatsync.org' }
const got = async (frame) => {
  const sw = await bootSw({ cookies: [AUTH], tabs: [{ id: 7, url: 'https://www.twitch.tv/kripp' }], sockets: 'open' })
  sw.socket().receive(frame)
  await sw.settle()
  return sw.broadcasts('stream_event').map((m) => m.message)
}

describe('worker -> tabs', () => {
  for (const type of ['stream:poll', 'stream:prediction']) {
    test(`${type} reaches the tabs with its phase and words, the words capped`, async () => {
      const [m] = await got({
        type,
        platform: 'twitch',
        channel: 'kripp',
        phase: 'end',
        id: '1',
        message: 'x'.repeat(900),
      })
      expect(m).toMatchObject({ eventType: type, platform: 'twitch', channel: 'kripp', phase: 'end' })
      expect(m.message.length).toBe(600)
    })
  }
})

describe('one opening, two feeds', () => {
  const said = () => new Function(`${src('multichat', 'room-note.js')}; return openingAlreadySaid`)()
  test('the second feed is quiet for a minute, the same feed and other kinds are not', () => {
    const f = said()
    expect(f('Kripp', 'event-poll', 'page', 0)).toBe(false)
    expect(f('kripp', 'event-poll', 'server', 1000)).toBe(true)
    expect(f('kripp', 'event-pred', 'server', 1000)).toBe(false)
    expect(f('kripp', 'event-poll', 'page', 2000)).toBe(false)
    expect(f('kripp', 'event-poll', 'server', 70000)).toBe(false)
  })
})

describe('the multichat wiring (read from its callers)', () => {
  const main = src('multichat', 'main.js')
  test('each row has its own switch, and both feeds ask before an opening', () => {
    expect(main).toMatch(/poll \? hermesToggles\?\.poll : hermesToggles\?\.pred/)
    expect(main).toContain("openingAlreadySaid(channel, eventClass, 'server')")
    expect(main).toContain("openingAlreadySaid(channel, eventClass, 'page')")
    expect(readFileSync(join(import.meta.dir, '..', 'build.js'), 'utf8')).toContain("'room-note.js'")
  })
})
