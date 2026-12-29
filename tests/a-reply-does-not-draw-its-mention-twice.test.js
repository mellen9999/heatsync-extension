/**
 * nl_kripp 12-29: BazaarInfo answered dongblob's "!b TELL MELLEN TO CALM DOWN" and the ext drew the reply bar AND
 * "@dongblob mellen, breathe." (the desktop and terminal cut the `@dongblob `). One rule (reply-mention.js), run
 * here on the real row shapes: a live twitch irc line (tags), the same line from the background parser and a
 * history/backfill row (login or display name only), a kick reply, and a native-tap reply.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseIrcLine } from '../src/multichat/irc.js'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'reply-mention.js'), 'utf8')
const cut = new Function(`${SRC}\nreturn hsCutReplyMention`)()

beforeEach(() => {
  globalThis.sanitizeColor = (c) => c || '#fff'
  globalThis.t = (k) => k
  globalThis.modLenWords = (s) => `${s}s`
})
afterEach(() => {
  globalThis.sanitizeColor = undefined
  globalThis.t = undefined
  globalThis.modLenWords = undefined
})

const BOT = '@display-name=BazaarInfo;user-id=9;id=b1;reply-parent-msg-id=p1;reply-parent-user-login=dongblob;'
const LINE = (tags, body) => `${tags} :bazaarinfo!bazaarinfo@bazaarinfo.tmi.twitch.tv PRIVMSG #nl_kripp :${body}`

describe('the bot reply of nl_kripp, live irc', () => {
  test('parent given by display name and login: the leading @dongblob is cut', () => {
    const tags = `${BOT}reply-parent-display-name=dongblob`
    const m = parseIrcLine(LINE(tags, '@dongblob mellen, breathe. all is well'), 'nl_kripp')
    expect(m.replyTo.login).toBe('dongblob')
    expect(cut(m.text, m.replyTo)).toBe('mellen, breathe. all is well')
  })
  test('display name in another case than the typed login still cuts', () => {
    const tags = `${BOT}reply-parent-display-name=DongBlob`
    const m = parseIrcLine(LINE(tags, '@dongblob mellen, breathe.'), 'nl_kripp')
    expect(cut(m.text, m.replyTo)).toBe('mellen, breathe.')
  })
  test('a localized display name: the typed login still cuts', () => {
    const tags = `${BOT}reply-parent-display-name=ドン`
    const m = parseIrcLine(LINE(tags, '@dongblob hi'), 'nl_kripp')
    expect(m.replyTo.user).toBe('ドン')
    expect(cut(m.text, m.replyTo)).toBe('hi')
  })
  test('login only (a replayed copy): cuts', () => {
    const m = parseIrcLine(LINE(BOT, '@dongblob hi'), 'nl_kripp')
    expect(cut(m.text, m.replyTo)).toBe('hi')
  })
})

describe('the other shapes a reply row has', () => {
  test('history / backfill: user only', () => {
    expect(cut('@dongblob mellen, breathe.', { user: 'dongblob', text: 'x', id: 'p1' })).toBe('mellen, breathe.')
  })
  test('kick reply: username becomes user', () => {
    expect(cut('@Streamer_K hello there', { user: 'Streamer_K', text: 'x', id: 'k1' })).toBe('hello there')
  })
  test('a youtube handle parent carries its own @', () => {
    expect(cut('@handle hi', { user: '@handle' })).toBe('hi')
  })
})

describe('the rule', () => {
  const r = { user: 'dongblob' }
  test('not a reply: nothing is cut', () => {
    expect(cut('@dongblob hi', null)).toBe('@dongblob hi')
    expect(cut('@dongblob hi', undefined)).toBe('@dongblob hi')
  })
  test('another name, a later name, a name that only starts the same: kept', () => {
    expect(cut('@carol hi', r)).toBe('@carol hi')
    expect(cut('@dongblob ask @carol', r)).toBe('ask @carol')
    expect(cut('hi @dongblob', r)).toBe('hi @dongblob')
    expect(cut('@dongblobx hi', r)).toBe('@dongblobx hi')
  })
  test('only the first word, once', () => {
    expect(cut('@dongblob @dongblob hi', r)).toBe('@dongblob hi')
  })
  test('a line that is only the name keeps it', () => {
    expect(cut('@dongblob', r)).toBe('@dongblob')
    expect(cut('@dongblob   ', r)).toBe('@dongblob   ')
  })
  test('case-insensitive', () => {
    expect(cut('@DONGBLOB hi', { user: 'DongBlob' })).toBe('hi')
  })
  test('no parent name: nothing is cut', () => {
    expect(cut('@ hi', { user: '' })).toBe('@ hi')
    expect(cut('@dongblob hi', {})).toBe('@dongblob hi')
  })
  test('junk in: returned as it came', () => {
    expect(cut(undefined, r)).toBeUndefined()
    expect(cut('', r)).toBe('')
  })
})

describe('the draw', () => {
  const tabs = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-tabs.js'), 'utf8')
  test('computeMessageText draws the cut words, from the row or its leg, and its memo knows which', () => {
    expect(tabs).toMatch(/hsCutReplyMention\(\s*m\.text,\s*m\.replyTo \|\|/)
    expect(tabs).toContain('escapeHtml(said),')
    expect(tabs).toContain("(said === m.text ? '' : '\\u0001')")
    expect(tabs).toContain('class="hs-mc-reply-at" hidden')
  })
})
