/**
 * a row's badge area never draws an empty chip, empty brackets or a picture with no source: whatever
 * the badge data is (missing, half-formed, art not loaded yet, art that fails the url check), the
 * answer is the role's word, the picture, or nothing. Runs the real renderBadges + its tables.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'twitch-api.js'), 'utf8')
const a = SRC.indexOf('const BADGE_STYLES = {')
const b = SRC.indexOf('function badgeBgStyle')
const c = SRC.indexOf('function badgesToString')
const d = SRC.indexOf('function renderThirdPartyBadges')
if (a < 0 || b <= a || c <= b || d <= c) throw new Error('badge carve markers not found')

const make = ({ text = false, url = () => null } = {}) =>
  new Function(
    'HS_MOD_GREEN',
    'HS_PLAT_COLORS',
    'textBadgesEnabled',
    'resolveBadgeImageUrl',
    'noteBadgeMiss',
    'ffzBadgeKeys',
    'badgeBgStyle',
    'resolveBadgeTitle',
    'kickRoleBadgeUrl',
    'escapeHtml',
    'safeUrl',
    'badgeSrcsetAttr',
    `${SRC.slice(a, b)}\n${SRC.slice(c, d)}; return renderBadges`,
  )(
    '#0a0',
    { twitch: '#a0f' },
    text,
    url,
    () => {},
    new Set(),
    () => '',
    () => null,
    () => null,
    (s) => String(s),
    (u) => (/^https:\/\//.test(String(u)) ? u : null),
    () => '',
  )

const ODD = [
  '',
  ',',
  ',,',
  '/',
  '/1',
  'x/',
  'badge/1',
  'subscriber',
  'subscriber/',
  'subscriber/undefined',
  'subscriber/0',
  'moderator/1,,vip/1',
  'enchantedbigboiboxers/1',
  'first-msg/1',
  'verified/1,founder/2,og/1,sub_gifter/3,bits/100',
  [{ setID: '', version: '' }, { name: '' }, null, 5],
  new Set(['', 'subscriber']),
]

// the one thing none of these may ever hold
const bad = (html) =>
  /\(\s*\)|\[\s*\]|>\s*<\/span>|>\s*<\/img>|src=""|alt=""|>\s*undefined\s*<|>\s*null\s*</.test(html) ||
  /<span[^>]*class="hs-mc-badge"[^>]*>\s*<\/span>/.test(html)

describe('the badge area draws no empty brackets, chip or picture', () => {
  for (const platform of ['twitch', 'kick', 'youtube']) {
    for (const [mode, opts] of [
      ['words, no art', { text: true }],
      ['art not loaded yet', {}],
      ['art that fails the url check', { url: () => 'javascript:void(0)' }],
      ['art that is an empty string', { url: () => '' }],
    ]) {
      test(`${platform}, ${mode}`, () => {
        const render = make(opts)
        for (const badges of ODD) expect(bad(render(badges, 'chan', platform))).toBe(false)
      })
    }
  }

  test('a known role with no art falls back to its word, not to nothing and not to a hole', () => {
    expect(make()('subscriber/3', 'chan', 'kick')).toContain('>sub</span>')
    expect(make({ url: () => 'javascript:void(0)' })('subscriber/3', 'chan', 'kick')).toContain('>sub</span>')
  })

  test('a role with art draws the picture, and a source is always set', () => {
    const html = make({ url: () => 'https://cdn.example/b.png' })('moderator/1', 'chan', 'twitch')
    expect(html).toContain('src="https://cdn.example/b.png"')
  })
})
