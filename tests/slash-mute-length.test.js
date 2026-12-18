import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseMuteArgs } from '../src/multichat/slash-registry.js'

// "/mute bob 2h" mutes for two hours, "/mute bob perm" for good, "/mute bob" for a day as before: one reading
// shared with the site (registry parseMuteArgs). A length that does not read is the usage line, never a guess.
const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')

test('a name alone is a day; a length is that long; perm is for good', () => {
  expect(parseMuteArgs('@Bob')).toEqual({ target: 'Bob', sec: 86400, said: '24h' })
  expect(parseMuteArgs('bob 10m')).toEqual({ target: 'bob', sec: 600, said: '10m' })
  expect(parseMuteArgs('bob 2H')).toEqual({ target: 'bob', sec: 7200, said: '2h' })
  expect(parseMuteArgs('bob 3d')).toEqual({ target: 'bob', sec: 259200, said: '3d' })
  expect(parseMuteArgs('bob perm')).toEqual({ target: 'bob', sec: null, said: 'perm' })
  expect(parseMuteArgs('bob FOREVER').sec).toBeNull()
})

test('no name, a length that does not read, a year and a day, or words after it: the usage line', () => {
  for (const bad of ['', '  ', 'bob soon', 'bob 0', 'bob 2h spamming', 'bob 366d', 'bob 9999999999'])
    expect(parseMuteArgs(bad), bad).toBeNull()
  expect(parseMuteArgs('bob 365d').sec).toBe(365 * 86400)
})

test('the composer mutes for the length read, perm sends no expiry, and the toast says the length', () => {
  expect(SRC).toContain('const len = parseMuteArgs(rest)')
  expect(SRC).toContain('const exp = len.sec === null ? null : Date.now() + len.sec * 1000')
  expect(SRC).toContain("t('mc_input_muted', [u + aliasNote, len.said])")
  expect(SRC).toContain("t('mc_input_muted', [username + aliasNote, '24h'])")
  expect(SRC).not.toMatch(/muted\.replace\(/)
})

test('every language has the usage line with its length, and a mute toast that ends in its length', () => {
  const dir = join(import.meta.dir, '..', 'src', '_locales')
  for (const code of readdirSync(dir)) {
    const m = JSON.parse(readFileSync(join(dir, code, 'messages.json'), 'utf8'))
    expect(m.mc_input_usage_mute.message, code).toMatch(/^.*\/mute .* \[10m\|2h\|3d\|perm\]$/)
    expect(m.mc_input_muted.message, code).toContain('$LENGTH$')
    expect(m.mc_input_muted.placeholders.length.content, code).toBe('$2')
    expect(m.mc_input_muted.placeholders.user.content, code).toBe('$1')
  }
})

// the way chrome fills a message: $NAME$ is its placeholder's content, $1 $2 the substitutions
const fill = (entry, subs) =>
  entry.message.replace(/\$(\w+)\$/g, (_, n) =>
    entry.placeholders[n.toLowerCase()].content.replace(/\$(\d)/g, (_m, i) => subs[i - 1]),
  )
const say = (code, ...subs) =>
  fill(
    JSON.parse(readFileSync(join(import.meta.dir, '..', 'src', '_locales', code, 'messages.json'), 'utf8'))
      .mc_input_muted,
    subs,
  )

test('the toast for a typed 10m, for the default, and for perm', () => {
  expect(say('en', 'bob', parseMuteArgs('bob 10m').said)).toBe('muted bob (10m)')
  expect(say('en', 'bob', parseMuteArgs('bob').said)).toBe('muted bob (24h)')
  expect(say('en', 'bob', parseMuteArgs('bob perm').said)).toBe('muted bob (perm)')
})

test('a right-to-left and a full-width language keep their own sentence around the length', () => {
  expect(say('ar', 'bob', '2h')).toBe('تم كتم bob (2h)')
  expect(say('zh_CN', 'bob', '3d')).toBe('已静音 bob（3d）')
})
