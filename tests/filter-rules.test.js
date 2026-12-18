import { beforeEach, expect, test } from 'bun:test'
import { compileFilterRules, evaluateFilterRules, setRegexEngine } from '../src/multichat/filter-rules.js'

// helpers
function makeMsg(overrides = {}) {
  return {
    text: 'hello world',
    user: 'testuser',
    badges: '',
    platform: 'twitch',
    isFirstMsg: false,
    isAction: false,
    bits: null,
    replyTo: null,
    ...overrides,
  }
}

function rule(overrides = {}) {
  return {
    id: Math.random().toString(36).slice(2),
    enabled: true,
    scope: 'all',
    match: { type: 'keyword', value: 'hello', caseSensitive: false },
    action: 'highlight',
    color: '#ff0000',
    ...overrides,
  }
}

// the overlay hands the rules the bundled engine before anything compiles (filter-rules-ui.js)
setRegexEngine(globalThis.hsUserRegex)

// reset state between tests
beforeEach(() => {
  compileFilterRules([])
})

// ── compile ───────────────────────────────────────────────────────────────────

test('compileFilterRules: empty array clears rules', () => {
  compileFilterRules([rule()])
  compileFilterRules([])
  const res = evaluateFilterRules(makeMsg({ text: 'hello' }), null)
  expect(res.hide).toBe(false)
  expect(res.highlight).toBe(null)
})

test('compileFilterRules: null/undefined treated as empty', () => {
  compileFilterRules(null)
  expect(evaluateFilterRules(makeMsg(), null).hide).toBe(false)
  compileFilterRules(undefined)
  expect(evaluateFilterRules(makeMsg(), null).hide).toBe(false)
})

test('compileFilterRules: disabled rules are skipped', () => {
  compileFilterRules([rule({ enabled: false, action: 'hide' })])
  const res = evaluateFilterRules(makeMsg({ text: 'hello world' }), null)
  expect(res.hide).toBe(false)
})

test('compileFilterRules: rules with empty value are skipped', () => {
  compileFilterRules([rule({ match: { type: 'keyword', value: '' } })])
  const res = evaluateFilterRules(makeMsg({ text: 'hello' }), null)
  expect(res.highlight).toBe(null)
})

test('compileFilterRules: rules with unknown match type are skipped', () => {
  compileFilterRules([rule({ match: { type: 'bogus', value: 'x' } })])
  const res = evaluateFilterRules(makeMsg({ text: 'x' }), null)
  expect(res.highlight).toBe(null)
})

// ── keyword match ──────────────────────────────────────────────────────────────

test('keyword: matches substring within word boundaries', () => {
  compileFilterRules([rule({ match: { type: 'keyword', value: 'hello' } })])
  const res = evaluateFilterRules(makeMsg({ text: 'hello world' }), null)
  expect(res.highlight).toBe('#ff0000')
})

test('keyword: case-insensitive by default', () => {
  compileFilterRules([rule({ match: { type: 'keyword', value: 'HELLO' } })])
  const res = evaluateFilterRules(makeMsg({ text: 'hello world' }), null)
  expect(res.highlight).toBe('#ff0000')
})

test('keyword: case-sensitive when set', () => {
  compileFilterRules([rule({ match: { type: 'keyword', value: 'HELLO', caseSensitive: true } })])
  const res = evaluateFilterRules(makeMsg({ text: 'hello world' }), null)
  expect(res.highlight).toBe(null)
})

// a hide rule for "here" let "I was here🥹" through on real youtube (e2e s25, 11-17): only a
// space and a few marks counted as the edge of a word
test('keyword: a word ends where letters and digits end, whatever comes next', () => {
  compileFilterRules([rule({ match: { type: 'keyword', value: 'here' } })])
  const hit = (text) => evaluateFilterRules(makeMsg({ text }), null).highlight === '#ff0000'
  for (const text of [
    'I was here🥹',
    '🥹here',
    '(here)',
    'here-ish',
    'here/there',
    '«here»',
    'here…',
    'HERE!!',
    'here',
  ])
    expect([text, hit(text)]).toEqual([text, true])
  for (const text of ['there', 'hereby', 'here2', 'here_now', 'whereabouts', 'herè', 'ここhereです'])
    expect([text, hit(text)]).toEqual([text, false])
})

test('keyword: a keyword that starts or ends with a mark or an emoji needs no edge on that side', () => {
  const hit = (value, text) => {
    compileFilterRules([rule({ match: { type: 'keyword', value } })])
    return evaluateFilterRules(makeMsg({ text }), null).highlight === '#ff0000'
  }
  expect(hit('🥹', 'here🥹🥹')).toBe(true)
  expect(hit('!drop', 'type!drop now')).toBe(true)
  expect(hit('!drop', '!dropped')).toBe(false) // the far end is a letter: it still has to end there
  expect(hit('c++', 'c++ is fine')).toBe(true)
  expect(hit('c++', 'abc++')).toBe(false)
  expect(hit('привет', 'ну привет!')).toBe(true)
  expect(hit('привет', 'приветик')).toBe(false)
  expect(hit('a.b', 'axb')).toBe(false) // the keyword is text, never a pattern
})

test('keyword: no match on unrelated text', () => {
  compileFilterRules([rule({ match: { type: 'keyword', value: 'goodbye' } })])
  const res = evaluateFilterRules(makeMsg({ text: 'hello world' }), null)
  expect(res.highlight).toBe(null)
})

// ── regex match ───────────────────────────────────────────────────────────────

test('regex: matches user-supplied pattern', () => {
  compileFilterRules([rule({ match: { type: 'regex', value: 'hel+o' } })])
  const res = evaluateFilterRules(makeMsg({ text: 'hello world' }), null)
  expect(res.highlight).toBe('#ff0000')
})

// a pattern that repeats a repeated part is a real regex on the counted engine: it answers, it cannot stall.
// The shapes are built from pieces here, never written out whole.
const grp = (inner, rep) => `(${inner})${rep}`
test('regex: a repeated repeat answers like a regex, on a long line', () => {
  const run = (value, text) => {
    compileFilterRules([rule({ match: { type: 'regex', value }, action: 'hide' })])
    return evaluateFilterRules(makeMsg({ text })).hide
  }
  const long = `${'a'.repeat(300)}!`
  for (const [inner, rep] of [
    ['a+', '+'],
    ['a|a', '+'],
    ['a+', '{30}'],
    ['a|ab', '{20}'],
  ]) {
    const p = `${grp(inner, rep)}$`
    expect(run(p, long), `${inner} ${rep} on a long line`).toBe(false)
  }
  expect(run(`${grp('a+', '+')}$`, 'baaa')).toBe(true)
  expect(run(`${grp('a|ab', '{2}')}$`, 'xabab')).toBe(true)
})

test('regex: a pattern the engine will not run matches nothing until it is fixed, not even its own text, and an overlong one too', () => {
  compileFilterRules([rule({ match: { type: 'regex', value: '(a)\\1' }, action: 'hide' })])
  expect(evaluateFilterRules(makeMsg({ text: 'aa' })).hide).toBe(false)
  expect(evaluateFilterRules(makeMsg({ text: 'see (a)\\1 here' })).hide).toBe(false)
  compileFilterRules([rule({ match: { type: 'expr', value: 'regex:"(a)\\1" || contains:zzz' }, action: 'hide' })])
  expect(evaluateFilterRules(makeMsg({ text: 'see (a)\\1 here' })).hide).toBe(false)
  compileFilterRules([rule({ match: { type: 'regex', value: 'a'.repeat(600) }, action: 'hide' })])
  expect(evaluateFilterRules(makeMsg({ text: 'hello world' })).hide).toBe(false)
  expect(evaluateFilterRules(makeMsg({ text: 'a'.repeat(600) })).hide).toBe(false)
})

test('regex: no engine handed in matches nothing, and never runs the pattern natively', () => {
  setRegexEngine(null)
  try {
    compileFilterRules([rule({ match: { type: 'regex', value: 'hello' }, action: 'hide' })])
    expect(evaluateFilterRules(makeMsg({ text: 'hello' })).hide).toBe(false)
  } finally {
    setRegexEngine(globalThis.hsUserRegex)
  }
})

test('regex: case-insensitive by default', () => {
  compileFilterRules([rule({ match: { type: 'regex', value: 'HELLO' } })])
  const res = evaluateFilterRules(makeMsg({ text: 'hello world' }), null)
  expect(res.highlight).toBe('#ff0000')
})

// ── user match ────────────────────────────────────────────────────────────────

test('user: exact case-insensitive match', () => {
  compileFilterRules([rule({ match: { type: 'user', value: 'TestUser' } })])
  const res = evaluateFilterRules(makeMsg({ user: 'testuser' }), null)
  expect(res.highlight).toBe('#ff0000')
})

test('user: no match on different user', () => {
  compileFilterRules([rule({ match: { type: 'user', value: 'other' } })])
  const res = evaluateFilterRules(makeMsg({ user: 'testuser' }), null)
  expect(res.highlight).toBe(null)
})

test('user: case-sensitive match', () => {
  compileFilterRules([rule({ match: { type: 'user', value: 'TestUser', caseSensitive: true } })])
  expect(evaluateFilterRules(makeMsg({ user: 'TestUser' }), null).highlight).toBe('#ff0000')
  expect(evaluateFilterRules(makeMsg({ user: 'testuser' }), null).highlight).toBe(null)
})

// ── badge match ───────────────────────────────────────────────────────────────

test('badge: matches when badge present in comma-separated list', () => {
  compileFilterRules([rule({ match: { type: 'badge', value: 'moderator' } })])
  const res = evaluateFilterRules(makeMsg({ badges: 'moderator/1,subscriber/12' }), null)
  expect(res.highlight).toBe('#ff0000')
})

test('badge: no match when badge absent', () => {
  compileFilterRules([rule({ match: { type: 'badge', value: 'vip' } })])
  const res = evaluateFilterRules(makeMsg({ badges: 'moderator/1' }), null)
  expect(res.highlight).toBe(null)
})

test('badge: case-insensitive badge name', () => {
  compileFilterRules([rule({ match: { type: 'badge', value: 'MODERATOR' } })])
  const res = evaluateFilterRules(makeMsg({ badges: 'moderator/1' }), null)
  expect(res.highlight).toBe('#ff0000')
})

// ── msgtype match ─────────────────────────────────────────────────────────────

test('msgtype: first-message matches isFirstMsg=true', () => {
  compileFilterRules([rule({ match: { type: 'msgtype', value: 'first-message' } })])
  expect(evaluateFilterRules(makeMsg({ isFirstMsg: true }), null).highlight).toBe('#ff0000')
  expect(evaluateFilterRules(makeMsg({ isFirstMsg: false }), null).highlight).toBe(null)
})

test('msgtype: action matches isAction=true', () => {
  compileFilterRules([rule({ match: { type: 'msgtype', value: 'action' } })])
  expect(evaluateFilterRules(makeMsg({ isAction: true }), null).highlight).toBe('#ff0000')
  expect(evaluateFilterRules(makeMsg({ isAction: false }), null).highlight).toBe(null)
})

test('msgtype: reply matches when replyTo present', () => {
  compileFilterRules([rule({ match: { type: 'msgtype', value: 'reply' } })])
  expect(evaluateFilterRules(makeMsg({ replyTo: { user: 'someone', text: 'hi' } }), null).highlight).toBe('#ff0000')
  expect(evaluateFilterRules(makeMsg({ replyTo: null }), null).highlight).toBe(null)
})

test('msgtype: cheer matches when bits > 0', () => {
  compileFilterRules([rule({ match: { type: 'msgtype', value: 'cheer' } })])
  expect(evaluateFilterRules(makeMsg({ bits: 100 }), null).highlight).toBe('#ff0000')
  expect(evaluateFilterRules(makeMsg({ bits: null }), null).highlight).toBe(null)
})

// ── hide action ───────────────────────────────────────────────────────────────

test('hide: returns hide=true on match', () => {
  compileFilterRules([rule({ action: 'hide', match: { type: 'keyword', value: 'badword' } })])
  const res = evaluateFilterRules(makeMsg({ text: 'badword incoming' }), null)
  expect(res.hide).toBe(true)
})

test('hide: short-circuits — no highlight collected after hide', () => {
  compileFilterRules([
    rule({ action: 'hide', match: { type: 'keyword', value: 'bad' } }),
    rule({ action: 'highlight', color: '#00ff00', match: { type: 'keyword', value: 'bad' } }),
  ])
  const res = evaluateFilterRules(makeMsg({ text: 'bad word' }), null)
  expect(res.hide).toBe(true)
  expect(res.highlight).toBe(null)
})

test('no match: hide=false, highlight=null', () => {
  compileFilterRules([rule({ action: 'hide', match: { type: 'keyword', value: 'xyz' } })])
  const res = evaluateFilterRules(makeMsg({ text: 'hello world' }), null)
  expect(res.hide).toBe(false)
  expect(res.highlight).toBe(null)
})

// ── scope bucketing ───────────────────────────────────────────────────────────

test('scope: all-scope rule fires regardless of channelKey', () => {
  compileFilterRules([rule({ scope: 'all' })])
  expect(evaluateFilterRules(makeMsg({ text: 'hello world' }), null).highlight).toBe('#ff0000')
  expect(evaluateFilterRules(makeMsg({ text: 'hello world' }), 'xqc').highlight).toBe('#ff0000')
})

test('scope: channel-scoped rule only fires for matching channelKey', () => {
  compileFilterRules([rule({ scope: 'xqc' })])
  expect(evaluateFilterRules(makeMsg({ text: 'hello world' }), 'xqc').highlight).toBe('#ff0000')
  expect(evaluateFilterRules(makeMsg({ text: 'hello world' }), 'other').highlight).toBe(null)
  expect(evaluateFilterRules(makeMsg({ text: 'hello world' }), null).highlight).toBe(null)
})

test('scope: all-scope + channel-scope both apply on matching channel', () => {
  compileFilterRules([
    rule({ id: 'a1', scope: 'all', action: 'highlight', color: '#ff0000' }),
    rule({ id: 'a2', scope: 'xqc', action: 'highlight', color: '#00ff00' }),
  ])
  // all-scope fires for non-matching channel (first highlight wins)
  expect(evaluateFilterRules(makeMsg({ text: 'hello' }), 'other').highlight).toBe('#ff0000')
  // both fire for matching channel — first (all-scope) wins
  expect(evaluateFilterRules(makeMsg({ text: 'hello' }), 'xqc').highlight).toBe('#ff0000')
})

// ── first highlight wins (not last) ──────────────────────────────────────────

test('highlight: first matching rule wins', () => {
  compileFilterRules([
    rule({ id: 'r1', color: '#ff0000', match: { type: 'keyword', value: 'hello' } }),
    rule({ id: 'r2', color: '#00ff00', match: { type: 'keyword', value: 'hello' } }),
  ])
  const res = evaluateFilterRules(makeMsg({ text: 'hello' }), null)
  expect(res.highlight).toBe('#ff0000')
})

// ── additive: no side effects ─────────────────────────────────────────────────

test('additive: evaluateFilterRules has no side-effects on outside state', () => {
  compileFilterRules([rule({ action: 'hide', match: { type: 'keyword', value: 'test' } })])
  // Calling evaluateFilterRules multiple times is idempotent
  const m = makeMsg({ text: 'test' })
  const r1 = evaluateFilterRules(m, null)
  const r2 = evaluateFilterRules(m, null)
  expect(r1.hide).toBe(r2.hide)
  expect(r1.highlight).toBe(r2.highlight)
})

// ── highlight sounds ────────────────────────────────────────────────────────────

test('sound: valid sound on highlight rule is returned on match', () => {
  compileFilterRules([rule({ sound: 'ping' })])
  const res = evaluateFilterRules(makeMsg({ text: 'hello' }), null)
  expect(res.highlight).toBe('#ff0000')
  expect(res.sound).toBe('ping')
})

test('sound: invalid/unknown sound compiles to null', () => {
  compileFilterRules([rule({ sound: 'airhorn' })])
  expect(evaluateFilterRules(makeMsg({ text: 'hello' }), null).sound).toBe(null)
  compileFilterRules([rule({ sound: 123 })])
  expect(evaluateFilterRules(makeMsg({ text: 'hello' }), null).sound).toBe(null)
})

test('sound: hide rule never carries a sound', () => {
  compileFilterRules([rule({ action: 'hide', sound: 'ping', color: undefined })])
  const res = evaluateFilterRules(makeMsg({ text: 'hello' }), null)
  expect(res.hide).toBe(true)
  expect(res.sound).toBe(null)
})

test('sound: highlight rule without a sound returns null', () => {
  compileFilterRules([rule()])
  expect(evaluateFilterRules(makeMsg({ text: 'hello' }), null).sound).toBe(null)
})

test('sound: no-match result always has a null sound key', () => {
  compileFilterRules([rule({ match: { type: 'keyword', value: 'nope' } })])
  const res = evaluateFilterRules(makeMsg({ text: 'hello' }), null)
  expect(res).toHaveProperty('sound')
  expect(res.sound).toBe(null)
})

test('sound: first matching highlight wins for both color and sound', () => {
  compileFilterRules([
    rule({ match: { type: 'keyword', value: 'hello' }, color: '#111111', sound: 'blip' }),
    rule({ match: { type: 'keyword', value: 'world' }, color: '#222222', sound: 'chime' }),
  ])
  const res = evaluateFilterRules(makeMsg({ text: 'hello world' }), null)
  expect(res.highlight).toBe('#111111')
  expect(res.sound).toBe('blip')
})

test('sound: all four presets are accepted', () => {
  for (const s of ['ping', 'blip', 'knock', 'chime']) {
    compileFilterRules([rule({ sound: s })])
    expect(evaluateFilterRules(makeMsg({ text: 'hello' }), null).sound).toBe(s)
  }
})

// ── boolean expression engine (match type 'expr') ─────────────────────────────

function exprRule(value, action = 'hide') {
  return rule({ match: { type: 'expr', value, caseSensitive: false }, action, color: '#00ff00' })
}
function hides(value, msg) {
  compileFilterRules([exprRule(value, 'hide')])
  return evaluateFilterRules(msg, null).hide
}

test('expr: bare flag matches first-message', () => {
  expect(hides('first', makeMsg({ isFirstMsg: true }))).toBe(true)
  expect(hides('first', makeMsg({ isFirstMsg: false }))).toBe(false)
})

test('expr: field term user:name', () => {
  expect(hides('user:bob', makeMsg({ user: 'Bob' }))).toBe(true)
  expect(hides('user:bob', makeMsg({ user: 'alice' }))).toBe(false)
})

test('expr: AND requires both', () => {
  expect(hides('user:bob && contains:lol', makeMsg({ user: 'bob', text: 'haha lol' }))).toBe(true)
  expect(hides('user:bob && contains:lol', makeMsg({ user: 'bob', text: 'nope' }))).toBe(false)
})

test('expr: OR requires either', () => {
  expect(hides('user:bob || user:sue', makeMsg({ user: 'sue' }))).toBe(true)
  expect(hides('user:bob || user:sue', makeMsg({ user: 'zed' }))).toBe(false)
})

test('expr: NOT negates', () => {
  expect(hides('first && !badge:subscriber', makeMsg({ isFirstMsg: true, badges: 'moderator/1' }))).toBe(true)
  expect(hides('first && !badge:subscriber', makeMsg({ isFirstMsg: true, badges: 'subscriber/12' }))).toBe(false)
})

test('expr: precedence — || is lower than &&', () => {
  // "user:zed || user:bob && contains:x" == user:zed OR (user:bob AND contains:x)
  const e = 'user:zed || user:bob && contains:x'
  expect(hides(e, makeMsg({ user: 'zed', text: 'anything' }))).toBe(true) // left OR branch
  expect(hides(e, makeMsg({ user: 'bob', text: 'has x here' }))).toBe(true) // right AND branch
  expect(hides(e, makeMsg({ user: 'bob', text: 'no match' }))).toBe(false) // bob but no x
})

test('expr: parentheses override precedence', () => {
  const e = '(user:bob || user:sue) && first'
  expect(hides(e, makeMsg({ user: 'sue', isFirstMsg: true }))).toBe(true)
  expect(hides(e, makeMsg({ user: 'sue', isFirstMsg: false }))).toBe(false)
})

test('expr: quoted value with spaces', () => {
  expect(hides('contains:"first time"', makeMsg({ text: 'my first time here' }))).toBe(true)
  expect(hides('contains:"first time"', makeMsg({ text: 'firsttime' }))).toBe(false)
})

test('expr: regex term runs on the engine', () => {
  expect(hides('regex:"^!"', makeMsg({ text: '!command' }))).toBe(true)
  expect(hides('regex:"^!"', makeMsg({ text: 'hi' }))).toBe(false)
  const nested = `${grp('a+', '+')}$`
  expect(hides(`regex:"${nested}"`, makeMsg({ text: `${'a'.repeat(300)}!` }))).toBe(false)
  expect(hides(`regex:"${nested}"`, makeMsg({ text: 'ba' }))).toBe(true)
})

test('expr: bits comparison', () => {
  expect(hides('bits > 100', makeMsg({ bits: 200 }))).toBe(true)
  expect(hides('bits > 100', makeMsg({ bits: 50 }))).toBe(false)
  expect(hides('bits >= 100', makeMsg({ bits: 100 }))).toBe(true)
  expect(hides('bits == 0', makeMsg({ bits: null }))).toBe(true)
})

test('expr: badge term', () => {
  expect(hides('badge:vip', makeMsg({ badges: 'vip/1,subscriber/6' }))).toBe(true)
  expect(hides('badge:vip', makeMsg({ badges: 'subscriber/6' }))).toBe(false)
})

test('expr: operators are case-insensitive words', () => {
  expect(hides('user:bob AND first', makeMsg({ user: 'bob', isFirstMsg: true }))).toBe(true)
  expect(hides('user:bob OR user:sue', makeMsg({ user: 'sue' }))).toBe(true)
  expect(hides('NOT first', makeMsg({ isFirstMsg: false }))).toBe(true)
})

test('expr: malformed expressions are dropped (fail-safe, never hide)', () => {
  const bad = [
    'user:', // missing value
    'user:bob &&', // dangling operator
    '&& user:bob', // leading operator
    '(user:bob', // unbalanced paren
    'user:bob)', // trailing paren
    'contains:"unterminated', // unterminated string
    'bogusfield:x', // unknown field
    'randomword', // bare non-flag word
    '()', // empty parens
    'bits > notanumber', // non-numeric bits
    '', // empty
  ]
  for (const e of bad) {
    expect(hides(e, makeMsg({ user: 'bob', text: 'x', isFirstMsg: true }))).toBe(false)
  }
})

test('expr: deep nesting does not crash (depth guard drops it)', () => {
  const deep = `${'('.repeat(200)}first${')'.repeat(200)}`
  // Must not throw; over-deep → dropped → no hide.
  expect(hides(deep, makeMsg({ isFirstMsg: true }))).toBe(false)
})

test('expr: overlong expression is rejected', () => {
  expect(hides(`${'contains:x || '.repeat(60)}first`, makeMsg({ isFirstMsg: true }))).toBe(false)
})

test('expr: highlight action returns color', () => {
  compileFilterRules([exprRule('user:bob && first', 'highlight')])
  const res = evaluateFilterRules(makeMsg({ user: 'bob', isFirstMsg: true }), null)
  expect(res.highlight).toBe('#00ff00')
})

// ── youtube rows: @handle authors and list-shaped badges ──────────────────────

test('user rule matches a youtube @handle author with or without the @', () => {
  compileFilterRules([rule({ match: { type: 'user', value: 'drdisrespect' } })])
  expect(evaluateFilterRules(makeMsg({ user: '@DrDisrespect', platform: 'youtube' }), null).highlight).toBe('#ff0000')
  compileFilterRules([rule({ match: { type: 'user', value: '@drdisrespect' } })])
  expect(evaluateFilterRules(makeMsg({ user: '@DrDisrespect', platform: 'youtube' }), null).highlight).toBe('#ff0000')
})

test('badge rule matches youtube list badges (owner / moderator / mod alias)', () => {
  const yt = (badges) => makeMsg({ platform: 'youtube', badges })
  compileFilterRules([rule({ match: { type: 'badge', value: 'moderator' } })])
  expect(evaluateFilterRules(yt([{ type: 'moderator', label: 'Mod' }]), null).highlight).toBe('#ff0000')
  compileFilterRules([rule({ match: { type: 'badge', value: 'mod' } })])
  expect(evaluateFilterRules(yt([{ type: 'moderator', label: 'Mod' }]), null).highlight).toBe('#ff0000')
  compileFilterRules([rule({ match: { type: 'badge', value: 'owner' } })])
  expect(evaluateFilterRules(yt([{ type: 'moderator' }]), null).highlight).toBeNull()
  expect(evaluateFilterRules(yt([{ type: 'owner' }]), null).highlight).toBe('#ff0000')
})

// ── the whole line is read ──────────────────────────────────────────────────

// Rules read the first 256 characters only. A word late in a long line, the pasted spam a hide
// rule is written for, got past it: 13 times "pon cocoteo en la radio" with no gap, where the
// only whole word "radio" is the last one, stayed on screen under a hide rule for "radio"
// (kick), and a twitch line with the emote name at character 280 did too (e2e s25 + s26, 11-18).
const SPAM = 'pon cocoteo en la radio'.repeat(13)

test('keyword: a word past character 256 of a long line is still found', () => {
  expect(SPAM.length).toBeGreaterThan(256)
  expect(SPAM.lastIndexOf('radio')).toBeGreaterThan(256)
  compileFilterRules([rule({ match: { type: 'keyword', value: 'radio' }, action: 'hide' })])
  expect(evaluateFilterRules(makeMsg({ text: SPAM })).hide).toBe(true)
  // the glued ones are another word and stay one
  expect(evaluateFilterRules(makeMsg({ text: SPAM.slice(0, -5) })).hide).toBe(false)
  const late = `${'заводи бурмалду '.repeat(30)}honeymad`
  compileFilterRules([rule({ match: { type: 'keyword', value: 'honeymad' }, action: 'highlight' })])
  expect(evaluateFilterRules(makeMsg({ text: late })).highlight).toBe('#ff0000')
})

test('regex: a full-length message is read to its end (500 characters on twitch and kick)', () => {
  const text = `${'x '.repeat(247)}badone`
  expect(text.length).toBe(500)
  compileFilterRules([rule({ match: { type: 'regex', value: 'bad(one|two)$' }, action: 'hide' })])
  expect(evaluateFilterRules(makeMsg({ text })).hide).toBe(true)
})

test('regex: text longer than any real message is cut where the cap says, a keyword reads on', () => {
  const text = `${'x '.repeat(400)}badone`
  compileFilterRules([rule({ match: { type: 'regex', value: 'badone' }, action: 'hide' })])
  expect(evaluateFilterRules(makeMsg({ text })).hide).toBe(false)
  compileFilterRules([rule({ match: { type: 'keyword', value: 'badone' }, action: 'hide' })])
  expect(evaluateFilterRules(makeMsg({ text })).hide).toBe(true)
})

test('expr: contains and regex read the whole line too', () => {
  const text = `${'x '.repeat(200)}late word`
  expect(text.indexOf('late')).toBeGreaterThan(256)
  expect(hides('contains:"late word"', makeMsg({ text }))).toBe(true)
  expect(hides('regex:"late.word"', makeMsg({ text }))).toBe(true)
})
