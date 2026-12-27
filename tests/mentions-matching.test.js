// mentions.js matcher over the shipped source (setMentionAliases → getMentionTargets → isMention):
// whole words, case, @ forms, own lines, blocked senders, replays, regex-looking names, alias building
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gateRig } from './helpers/ping-gate-rig.js'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'mentions.js'), 'utf8')
const CODE = SRC.slice(SRC.indexOf('function mentionWordHit('), SRC.indexOf('// Browser notifications'))

function make({ me = 'devown', kick = '', nick = null, blocked = [], on = true, ui = null } = {}) {
  const selfSet = []
  const g = {
    currentUsername: me,
    selfKickName: kick,
    selfYoutubeName: () => '',
    authState: { nick },
    isEnabled: () => on,
    senderMayPing: gateRig({ blocked: (u, p) => blocked.includes(`${p}:${(u || '').toLowerCase()}`) }).senderMayPing,
    setSelfHsNames: (u) => selfSet.push(u),
  }
  const api = new Function(...Object.keys(g), `${CODE}\nreturn { isMention, getMentionTargets, setMentionAliases }`)(
    ...Object.values(g),
  )
  if (ui) api.setMentionAliases(ui)
  return { ...api, selfSet }
}
const m = (text, o = {}) => ({ text, user: 'someone', platform: 'twitch', ...o })

describe('who counts as you', () => {
  test('aliases are lowercased, a youtube @ is dropped, self names are told to self-identity', () => {
    const r = make({
      ui: { username: 'Devown', kick_username: 'DevownK', youtube_username: '@DevownYT', twitch_username: 'DevownTW' },
    })
    expect(r.getMentionTargets().sort()).toEqual(['devown', 'devownk', 'devowntw', 'devownyt'].sort())
    expect(r.selfSet.length).toBe(1)
  })
  test('a re-set replaces, never accumulates', () => {
    const r = make({ ui: { username: 'a' } })
    r.setMentionAliases({ kick_username: 'b' })
    expect(r.getMentionTargets()).toEqual(['devown', 'b'])
  })
  test('no account at all: nobody is you', () => {
    expect(make({ me: null }).isMention(m('hello @devown'))).toBe(false)
  })
  test('the irc nick covers a cross-origin tab, and a kick-only session still pings', () => {
    expect(make({ me: null, nick: 'Zed' }).isMention(m('hi @zed'))).toBe(true)
    expect(make({ me: null, kick: 'kicker' }).isMention(m('yo kicker'))).toBe(true)
  })
  test('no duplicate targets', () => {
    expect(make({ kick: 'devown', nick: 'DEVOWN', ui: { username: 'devown' } }).getMentionTargets()).toEqual(['devown'])
  })
})

describe('a name needs 2 to 64 code points to ping', () => {
  test.each(['a', 'w', '1', '李', 'あ', 'ㅋ', '😀'])('%s pings nothing', (n) => {
    const r = make({ me: n })
    for (const t of ['w', 'W', 'is this a bug', '1 2', '今日は李さん', 'あした', 'ㅋㅋㅋ', 'ok 😀 ok', `@${n}`])
      expect(r.isMention(m(t))).toBe(false)
  })
  test('two characters or more still ping as whole words', () => {
    expect(make({ me: '太郎' }).isMention(m('こんにちは太郎さん'))).toBe(true)
    expect(make({ me: 'ab' }).isMention(m('hi ab'))).toBe(true)
    expect(make({ me: 'ab' }).isMention(m('cab'))).toBe(false)
  })
  test('64 code points ping, 65 are dropped', () => {
    expect(make({ me: '😀'.repeat(64) }).isMention(m(`x ${'😀'.repeat(64)} x`))).toBe(true)
    expect(make({ me: '😀'.repeat(65) }).isMention(m(`x ${'😀'.repeat(65)} x`))).toBe(false)
  })
  test("a short name still tells your own line from a stranger's", () => {
    expect(make({ me: 'w', kick: 'devown' }).isMention(m('devown', { user: 'w' }))).toBe(false)
  })
})

describe('what pings', () => {
  const { isMention } = make({ ui: { kick_username: 'mk' } })
  test('whole word, any case', () => {
    expect(isMention(m('hey Devown how are you'))).toBe(true)
    expect(isMention(m('devown, hi'))).toBe(true)
    expect(isMention(m('(devown)'))).toBe(true)
  })
  test('a longer word or a suffix is not you', () => {
    expect(isMention(m('devownial vibes'))).toBe(false)
    expect(isMention(m('notdevown'))).toBe(false)
    expect(isMention(m('devown_x'))).toBe(false)
  })
  test('@ form matches even glued to text (substring on purpose)', () => {
    expect(isMention(m('@devown'))).toBe(true)
    expect(isMention(m('hi@devown'))).toBe(true)
  })
  test('an @ before a longer word is not you, in any script', () => {
    expect(isMention(m('@devownx'))).toBe(false)
    expect(isMention(m('@devown2 hi'))).toBe(false)
    expect(make({ me: 'кир' }).isMention(m('@кирилл'))).toBe(false)
    expect(isMention(m('@devown, hi'))).toBe(true)
  })
  test('a linked kick name pings too', () => {
    expect(isMention(m('yo @mk'))).toBe(true)
  })
  test('your own line never pings you, even as @youtube handle', () => {
    expect(isMention(m('@devown', { user: 'Devown' }))).toBe(false)
    expect(isMention(m('@devown', { user: '@devown' }))).toBe(false)
  })
  test('a blocked sender cannot ping, and only on their own platform', () => {
    const r = make({ blocked: ['twitch:troll'] })
    expect(r.isMention(m('@devown', { user: 'Troll' }))).toBe(false)
    expect(r.isMention(m('@devown', { user: 'Troll', platform: 'kick' }))).toBe(true)
  })
  test('a replay names nobody; a switched-off subsystem names nobody', () => {
    expect(isMention(m('@devown', { replay: true }))).toBe(false)
    expect(make({ on: false }).isMention(m('@devown'))).toBe(false)
  })
  test('a reply to you pings with no name in the text; a reply to someone else does not', () => {
    expect(isMention(m('agreed', { replyTo: { user: 'Devown' } }))).toBe(true)
    expect(isMention(m('agreed', { replyTo: { user: 'other' } }))).toBe(false)
  })
  test('regex characters in a name are literal', () => {
    const r = make({ me: 'a.b+c' })
    expect(r.isMention(m('hi a.b+c!'))).toBe(true)
    expect(r.isMention(m('hi aXb+c'))).toBe(false)
    expect(make({ me: '(((' }).isMention(m('x'))).toBe(false)
  })
  test('a hostile text does not hang the matcher', () => {
    const t0 = performance.now()
    make({ me: 'a'.repeat(30) }).isMention(m(`${'a'.repeat(5000)}!`))
    expect(performance.now() - t0).toBeLessThan(500)
  })
  test('the compiled list follows a target change', () => {
    const r = make({ ui: { username: 'x1' } })
    expect(r.isMention(m('x1'))).toBe(true)
    r.setMentionAliases({ username: 'x2' })
    expect(r.isMention(m('x1'))).toBe(false)
    expect(r.isMention(m('x2'))).toBe(true)
  })
})

describe('names in any script, cut the way the site cuts them', () => {
  const ping = (name, text) => make({ me: name }).isMention(m(text))
  test('latin with a diacritic, bare and @', () => {
    expect(ping('ünal', 'hey ünal')).toBe(true)
    expect(ping('ünal', 'hey @ünal')).toBe(true)
    expect(ping('ünal', 'ÜNAL!')).toBe(true)
  })
  test('cyrillic, case folded', () => {
    expect(ping('Кирилл', 'привет кирилл, как дела')).toBe(true)
    expect(ping('кирилл', 'привет @КИРИЛЛ')).toBe(true)
  })
  test('cjk has no spaces: a name inside a run of cjk pings, as on the site', () => {
    expect(ping('太郎', 'こんにちは太郎さん')).toBe(true)
    expect(ping('太郎', 'hello')).toBe(false)
  })
  test('emoji beside a name is a boundary', () => {
    expect(ping('devown', '🔥devown🔥')).toBe(true)
    expect(ping('ünal', '🎉ünal🎉')).toBe(true)
  })
  test('a name inside a longer ascii word does not ping, digits and underscore join', () => {
    expect(ping('ünal', 'xünal')).toBe(false)
    expect(ping('ünal', 'ünalx')).toBe(false)
    expect(ping('devown', 'devown2')).toBe(false)
    expect(ping('devown', '9devown')).toBe(false)
    expect(ping('devown', 'x_devown')).toBe(false)
  })
  test('a later standalone hit is found past a mid-word one', () => {
    expect(ping('cat', 'concatenate cat')).toBe(true)
    expect(ping('cat', 'concatenate')).toBe(false)
  })
  // the one rule (shared/mention-match.vectors.json): any script's letters join, on the site too
  test('a name inside a longer non-ascii word does not ping', () => {
    expect(ping('кир', 'кирилл')).toBe(false)
  })
})
