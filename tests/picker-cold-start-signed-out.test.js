import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The empty picker offers "import all of <channel>'s emotes". Signed out it saves the channel's
 * third-party pictures on this device (the list in the worker), so the button is there too.
 * Real code (emoteColdStartChannel), sliced.
 */
const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'emotes.js'), 'utf8')
const from = SRC.indexOf('function emoteColdStartChannel')
const FN = SRC.slice(from, SRC.indexOf('\n}\n', from) + 3)

const ask = (auth, opts, { host = 'www.twitch.tv', kind = 'channel' } = {}) =>
  new Function(
    'hsAuthToken',
    'location',
    'parseYoutubeChannelType',
    'getCurrentChannel',
    `${FN}\nreturn emoteColdStartChannel`,
  )(
    auth,
    { hostname: host, pathname: '/x', search: '' },
    () => kind,
    () => 'somechannel',
  )(opts)

describe('picker cold start', () => {
  test('signed in it offers the import for the room', () => expect(ask(true, {})).toBe('somechannel'))
  test('not yet known (null) it still offers it: only a known signed out hides it', () =>
    expect(ask(null, {})).toBe('somechannel'))
  test('signed out it offers it too: the pictures are kept on this device', () =>
    expect(ask(false, {})).toBe('somechannel'))
  test('a search never offers it', () => expect(ask(true, { search: 'x' })).toBe(''))
  test('a youtube video page never offers it', () =>
    expect(ask(true, {}, { host: 'www.youtube.com', kind: 'video' })).toBe(''))
  test('the cold start is gated through that function', () => {
    expect(SRC).toContain('const channel = emoteColdStartChannel(opts)')
  })
})
