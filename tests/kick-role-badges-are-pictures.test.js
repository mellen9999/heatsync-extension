/**
 * kick's role badges (broadcaster, moderator, vip, og, founder, staff, sub gifter) were text chips in
 * the extension; the site draws them as pictures. Same pictures, from heatsync.org (the files the site
 * serves under /badges/kick/): no kick.com request, no new host. The subscriber stays on the channel's
 * own tier art.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'twitch-api.js'), 'utf8')
const a = SRC.indexOf('const KICK_ROLE_ART')
const fnStart = SRC.indexOf('function resolveBadgeImageUrl')
const end = SRC.indexOf('\n}\n', fnStart) + 3
if (a < 0 || fnStart < a || end < fnStart) throw new Error('badge resolver markers moved')

function make(kickUrls = new Map(), twitchUrls = new Map()) {
  return new Function(
    'kickBadgeUrls',
    'twitchBadgeUrls',
    'findNearestKickBadgeVersion',
    'findNearestChannelBadgeVersion',
    `${SRC.slice(a, end)}; return { resolveBadgeImageUrl, kickRoleBadgeUrl }`,
  )(
    kickUrls,
    twitchUrls,
    () => null,
    () => null,
  )
}

describe('kick role badges', () => {
  const roles = ['broadcaster', 'moderator', 'vip', 'og', 'founder', 'staff', 'sub_gifter']
  test('each role is a heatsync.org picture, on any channel, with or without one', () => {
    const { resolveBadgeImageUrl } = make()
    for (const r of roles) {
      expect(resolveBadgeImageUrl(true, 'somechannel', r, '1')).toBe(`https://heatsync.org/badges/kick/${r}.svg`)
      expect(resolveBadgeImageUrl(true, '', r, '1')).toBe(`https://heatsync.org/badges/kick/${r}.svg`)
    }
  })
  test('owner is the broadcaster picture', () => {
    expect(make().resolveBadgeImageUrl(true, 'c', 'owner', '1')).toBe(
      'https://heatsync.org/badges/kick/broadcaster.svg',
    )
  })
  test("the subscriber still takes the channel's own tier art, and none without it", () => {
    const urls = new Map([['c:subscriber/3', 'https://files.kick.com/x/3.png']])
    const { resolveBadgeImageUrl } = make(urls)
    expect(resolveBadgeImageUrl(true, 'c', 'subscriber', '3')).toBe('https://files.kick.com/x/3.png')
    expect(resolveBadgeImageUrl(true, 'c', 'subscriber', '9')).toBeNull()
  })
  test('a name that is not a role is never turned into a file name', () => {
    const { resolveBadgeImageUrl, kickRoleBadgeUrl } = make()
    for (const n of ['verified', '../x', '__proto__', 'constructor', 'toString', '', 'Broadcaster', 'moderator/1']) {
      expect(kickRoleBadgeUrl(n)).toBeNull()
      expect(resolveBadgeImageUrl(true, 'c', n, '1')).toBeNull()
    }
  })
  test("twitch's same-named badges are untouched", () => {
    const tw = new Map([['moderator/1', 'https://static-cdn.jtvnw.net/mod.png']])
    expect(make(new Map(), tw).resolveBadgeImageUrl(false, '', 'moderator', '1')).toBe(
      'https://static-cdn.jtvnw.net/mod.png',
    )
  })
  test('a picture row has no slot fill behind it', () => {
    const render = SRC.slice(SRC.indexOf('function renderBadges'), SRC.indexOf('function renderThirdPartyBadges'))
    expect(render).toContain('badgeBgStyle(name, isFFZ, isKick)')
  })
})

describe('the slot fill (badgeBgStyle)', () => {
  const a2 = SRC.indexOf('function badgeBgStyle')
  const body = SRC.slice(a2, SRC.indexOf('\n}\n', a2) + 3)
  const bg = new Function('BADGE_STYLES', 'kickRoleBadgeUrl', `${body}; return badgeBgStyle`)(
    { moderator: { bg: 'green' }, subscriber: { bg: 'black' } },
    (n) => (n === 'moderator' ? 'u' : null),
  )
  test('a kick role picture gets no fill, on the first render and on the late patch alike', () => {
    expect(bg('moderator', false, true)).toBe('')
  })
  test("twitch's moderator and kick's subscriber keep theirs", () => {
    expect(bg('moderator', false, false)).toBe('background:green;')
    expect(bg('moderator', true)).toBe('background:green;padding:1px;')
    expect(bg('subscriber', false, true)).toBe('background:black;')
  })
  test('the late patch passes the platform', () => {
    const cos = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'cosmetics.js'), 'utf8')
    expect(cos).toContain('badgeBgStyle(name, isFFZ, isKick)')
  })
})
