// a kick chatter in a merged tab, signed out: a block or mute made from their row is theirs alone. It is kept on this
// device, keyed by platform, so it hides that kick person and never the same-named stranger on the twitch or youtube leg
// (and the reverse); only a person heatsync knows is linked on both is hidden on both. Real source: src/lib/user-key.js.
import { expect, test } from 'bun:test'
import { canonPlatform, userKey, userSetMatches } from '../src/lib/user-key.js'

const hides = (set, name, platform, alias) => userSetMatches(set, name, platform, alias)

test('blocking kick "bob" hides kick bob and not twitch bob or youtube @bob', () => {
  const set = new Set([userKey('Bob', 'kick')])
  expect(hides(set, 'bob', 'kick')).toBe(true)
  expect(hides(set, 'bob', 'twitch')).toBe(false)
  expect(hides(set, '@bob', 'youtube')).toBe(false)
})

test('blocking twitch "bob" does not hide kick bob', () => {
  const set = new Set([userKey('bob', 'twitch')])
  expect(hides(set, 'bob', 'twitch')).toBe(true)
  expect(hides(set, 'bob', 'kick')).toBe(false)
})

test('a youtube block written from either spelling of the platform hides youtube rows of both', () => {
  expect(canonPlatform('yt')).toBe('youtube')
  const set = new Set([userKey('@fan', 'yt')])
  expect(hides(set, 'fan', 'youtube')).toBe(true)
  expect(hides(set, 'fan', 'yt')).toBe(true)
})

test('a kick chatter heatsync knows is the same person as a twitch name hides on both legs, by the alias the caller passes', () => {
  const set = new Set([userKey('kickbob', 'kick')])
  expect(hides(set, 'bobontwitch', 'twitch', [userKey('kickbob', 'kick')])).toBe(true)
  expect(hides(set, 'bobontwitch', 'twitch')).toBe(false)
})

test('a block made before keys named a platform (bare name) still hides that name on every leg: kept as it was', () => {
  const set = new Set(['bob'])
  for (const p of ['twitch', 'kick', 'youtube']) expect(hides(set, 'Bob', p)).toBe(true)
})
