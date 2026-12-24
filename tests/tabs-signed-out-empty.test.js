// Signed out of heatsync, an empty whispers or mentions tab says what it needs instead of a bare hint or "no messages".
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const mc = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const sliceFn = (src, name, end) =>
  src.slice(src.indexOf(`function ${name}`), src.indexOf(end, src.indexOf(`function ${name}`)))
const t = (k) => k

const WHISPERS = mc('whispers.js')
const whisperText = (g) =>
  new Function(
    'hsAuthToken',
    'currentUsername',
    'authState',
    't',
    `${sliceFn(WHISPERS, 'whisperHint', '// Resolve own color')}; return whisperEmptyText()`,
  )(g.hsAuthToken, g.currentUsername, g.authState, t)

describe('empty whispers tab', () => {
  test('signed out, no twitch login in this browser: says to sign in to twitch, dms need an account', () => {
    expect(whisperText({ hsAuthToken: false, currentUsername: null })).toBe('mc_whisper_need_twitch')
  })
  test('signed out with a twitch login: the twitch commands, and that dms need an account', () => {
    expect(whisperText({ hsAuthToken: false, currentUsername: 'me' })).toBe('mc_whisper_empty_out')
    expect(whisperText({ hsAuthToken: false, currentUsername: null, authState: { nick: 'me' } })).toBe(
      'mc_whisper_empty_out',
    )
  })
  test('signed in: the usual hint, unchanged', () => {
    expect(whisperText({ hsAuthToken: 'tok', currentUsername: 'me' })).toBe('mc_whisper_hint')
    expect(whisperText({ hsAuthToken: 'tok', currentUsername: null })).toBe('mc_whisper_hint_dm')
  })
})

describe('empty mentions tab', () => {
  const MENTIONS = mc('mentions.js')
  const text = (targets) =>
    new Function(
      'getMentionTargets',
      't',
      `${sliceFn(MENTIONS, 'pingNames', '// Browser notifications').replace(
        /function isMention[\s\S]*$/,
        '',
      )}\n${sliceFn(MENTIONS, 'mentionsEmptyText', 'function isMention')}; return mentionsEmptyText()`,
    )(() => targets, t)
  test('no name known: says to sign in to twitch or kick', () => {
    expect(text([])).toBe('mc_mentions_need_name')
    expect(text(['a'])).toBe('mc_mentions_need_name') // too short to ping on
  })
  test('a name known (twitch or kick login, no heatsync): plain empty', () => {
    expect(text(['me'])).toBe('mc_no_messages')
  })
  test('the mentions tab draws it', () => {
    expect(mc('main-live.js')).toMatch(/id === 'mentions'\) \{\s*empty\.textContent = mentionsEmptyText\(\)/)
  })
})
