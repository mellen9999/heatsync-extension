// who pings you across kick, twitch and youtube with no heatsync account: the names this browser knows (the twitch
// irc nick, the kick session's own name) ping on every leg; a youtube-only viewer's name too (the chip or a
// confirmed send). Real source: src/multichat/mentions.js + self-identity.js, run against stubs.
import { beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const ment = read('mentions.js')
const upto = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)))
// the matcher, the names and isMention, without the notification plumbing under them
const MENTIONS = upto(ment, 'function mentionWordHit', '// Browser notifications')
const SELF = read('self-identity.js')

function world() {
  const scope = {
    currentUsername: null,
    authState: undefined,
    isEnabled: () => true,
    senderMayPing: () => true,
    t: (k) => k,
    safeSendMessage: async () => ({}),
    api: { storage: { local: { get: async () => ({}) } } },
    ytSelfName: () => '',
    escapeHtml: (s) => s,
    document: { getElementById: () => null },
    hsCurrentUsername: null,
  }
  const keys = Object.keys(scope)
  const api = new Function(
    ...keys,
    `${SELF}\n${MENTIONS}\nreturn { isMention, getMentionTargets, mentionsEmptyText, setMentionAliases, setSelfKickName, setSelfYtName, isSelf, setScope: (k, v) => { eval(k + ' = v') } }`,
  )(...keys.map((k) => scope[k]))
  return api
}

let w
beforeEach(() => {
  w = world()
})

const line = (user, text, platform, extra = {}) => ({ user, text, platform, ...extra })

test('signed out with a kick session: "@you" on a twitch line pings, and the kick leg pings the same', () => {
  w.setSelfKickName('KickMe')
  expect(w.isMention(line('twitchfan', 'gg @kickme nice', 'twitch'))).toBe(true)
  expect(w.isMention(line('kickfan', 'kickme you there', 'kick'))).toBe(true)
  expect(w.isMention(line('kickfan', 'kickmeister is here', 'kick'))).toBe(false) // a word, not a prefix
})

test('your own kick line never pings you, whichever leg shows it', () => {
  w.setSelfKickName('kickme')
  expect(w.isMention(line('kickme', 'note to @kickme', 'kick'))).toBe(false)
  expect(w.isMention(line('KickMe', 'note to @kickme', 'twitch'))).toBe(false)
})

test('a reply to your kick line pings you with no @ in the words (the reply carries who it answers)', () => {
  w.setSelfKickName('kickme')
  expect(w.isMention(line('kickfan', 'yeah agreed', 'kick', { replyTo: { user: 'kickme', text: 'hot take' } }))).toBe(
    true,
  )
})

test('no name known (no twitch or kick login, no account): nothing can ping and the empty tab says what gives it a name', () => {
  expect(w.getMentionTargets()).toEqual([])
  expect(w.isMention(line('a', 'hello @anyone', 'kick'))).toBe(false)
  expect(w.mentionsEmptyText()).toBe('mc_mentions_need_name')
})

test('a heatsync account lists every platform name: a twitch, kick or youtube handle each pings on every leg', () => {
  w.setMentionAliases({ username: 'hsme', twitch_username: 'twme', kick_username: 'kme', youtube_username: '@ytme' })
  for (const n of ['hsme', 'twme', 'kme', 'ytme']) expect(w.isMention(line('someone', `hey @${n}!`, 'kick'))).toBe(true)
})

test('a signed-out youtube viewer who sent from this browser: their own @handle on a kick line pings (gap kx-ext-yt-ping)', () => {
  // the handle comes from the chip beside youtube's own input or a confirmed send (setSelfYtName), no account needed
  w.setSelfYtName('@ytme')
  expect(w.isSelf({ user: '@ytme', platform: 'youtube' }, 'youtube')).toBe(true)
  expect(w.isMention(line('kickfan', 'hey @ytme you around', 'kick'))).toBe(true)
  expect(w.isMention(line('kickfan', 'hey YTME you around', 'kick'))).toBe(true)
  expect(w.isMention(line('kickfan', 'ytmeister is here', 'kick'))).toBe(false)
  expect(w.isMention(line('@YtMe', 'note to @ytme', 'youtube'))).toBe(false) // your own line never pings you
  expect(w.mentionsEmptyText()).toBe('mc_no_messages')
})

test('the youtube chip alone names you, a handle with or without its @', () => {
  w.setScope('ytSelfName', () => '@ChipMe')
  expect(w.getMentionTargets()).toEqual(['chipme'])
  expect(w.isMention(line('kickfan', 'yo @chipme', 'twitch'))).toBe(true)
})
