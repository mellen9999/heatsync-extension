/**
 * kick's verified mark: the server sends it as a flag (`isVerified`) beside the badge list, not as an
 * entry in it, and the extension dropped it. It rides the badge string now as `verified/1` (once), and
 * a kick row draws it as one tick chip, in the palette it already has.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..', 'src')
const WIRE = readFileSync(join(SRC, 'lib', 'kick-send-wire.js'), 'utf8')
const { kickBadgeString } = new Function(`${WIRE.replace(/^export\s+/gm, '')}
  return { kickBadgeString }`)()

describe('the verified flag', () => {
  test('a true flag adds the mark once, after the list', () => {
    expect(kickBadgeString([{ name: 'moderator', version: '1' }], true)).toBe('moderator/1,verified/1')
    expect(kickBadgeString([], true)).toBe('verified/1')
    expect(kickBadgeString(undefined, true)).toBe('verified/1')
  })
  test("a list that already has the mark (kick's own tap) does not get a second", () => {
    expect(kickBadgeString([{ type: 'verified', text: 'Verified' }], true)).toBe('verified/1')
  })
  test('only a real true: no flag, false, a string, a number add nothing', () => {
    for (const v of [undefined, false, null, 'true', 1, 0, {}]) {
      expect(kickBadgeString([{ name: 'vip', version: '1' }], v)).toBe('vip/1')
    }
  })
  test('the three readers pass the flag with the list', () => {
    expect(readFileSync(join(SRC, 'multichat/irc.js'), 'utf8')).toContain('kickBadgeString(d.badges, d.isVerified)')
    expect(readFileSync(join(SRC, 'background/05-ws.js'), 'utf8')).toContain(
      'kickBadgeString(data.badges, data.isVerified)',
    )
    expect(readFileSync(join(SRC, 'background/10-kick-yt.js'), 'utf8')).toContain(
      'kickBadgeString(data.badges, data.isVerified)',
    )
  })
})

describe('the tick on a kick row', () => {
  const API = readFileSync(join(SRC, 'multichat/twitch-api.js'), 'utf8')
  const a = API.indexOf('function renderBadges')
  const b = API.indexOf('function renderThirdPartyBadges')
  const BADGE_STYLES = { verified: { label: '✓', bg: 'var(--hs-bg)', fg: 'var(--hs-green)' } }
  const make = (textBadgesEnabled) =>
    new Function(
      'badgesToString',
      'textBadgesEnabled',
      'resolveBadgeImageUrl',
      'noteBadgeMiss',
      'ffzBadgeKeys',
      'badgeBgStyle',
      'resolveBadgeTitle',
      'kickRoleBadgeUrl',
      'escapeHtml',
      'safeUrl',
      'BADGE_STYLES',
      'badgeChipText',
      `${API.slice(a, b)}; return renderBadges`,
    )(
      (s) => s,
      textBadgesEnabled,
      () => null,
      () => {},
      new Set(),
      () => '',
      () => null,
      () => null,
      (s) => String(s),
      (u) => u,
      BADGE_STYLES,
      () => 'vrfd',
    )
  test('a kick row draws one tick, with the setting on or off', () => {
    for (const mode of [false, true]) {
      const html = make(mode)('verified/1', 'somechannel', 'kick')
      expect(html).toContain('>✓</span>')
      expect(html).not.toContain('vrfd')
    }
  })
  test("twitch's same-named badge keeps its own chip text", () => {
    expect(make(false)('verified/1', 'somechannel', 'twitch')).toContain('>vrfd</span>')
  })
})
