// kick tells you why you cannot chat, the way twitch's lock does: banned or timed out from the room's own word
// on your name (with the timeout's end), and banned / followers-only / subscribers-only from kick's refusal of a
// send. the lock lifts by itself, on an unban, or on a line that gets through. an outage is no lock.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = (f) => readFileSync(join(import.meta.dir, '..', 'src', f), 'utf8')
const LOCK = SRC('multichat/chat-lock.js')
const SEND = SRC('multichat/kick-send.js')
const WIRE = SRC('lib/kick-send-wire.js').replace(/^export\s+/gm, '')
const NOW = 1_000_000

const { kickSendAnswer, explainKickSendError } = new Function(
  `${WIRE}\nreturn { kickSendAnswer, explainKickSendError }`,
)()
const lockOf = async (status, raw) => (await kickSendAnswer({ ok: false, status, text: async () => raw })).lock ?? null

// the lock and the kick sender in one scope, over a fake background
function load({ replies = [], self = ['me'], tab = {} } = {}) {
  const sent = []
  const repaints = []
  let n = 0
  const g = {
    t: (k, a) => (a ? `${k}:${a.join(',')}` : k),
    safeSendMessage: (m) => {
      if (m.type === 'kick_resolve_channel') return Promise.resolve({ channelId: 7 })
      sent.push(m)
      return Promise.resolve(replies[Math.min(n++, replies.length - 1)])
    },
    setTimeout: (fn) => globalThis.setTimeout(fn, 0),
    clearTimeout: () => {},
    log: () => {},
    fetch: async () => ({ ok: false }),
    selfNamesFor: () => self,
    updateInputPlaceholder: () => repaints.push(1),
    currentTab: tab.currentTab ?? 'live',
    hostPlatform: tab.hostPlatform ?? 'kick',
    getLiveChannel: () => tab.live ?? 'chan',
    config: { channels: tab.channels || [] },
    sendLegsOf: tab.legs ? () => tab.legs : undefined,
  }
  const api = new Function(
    ...Object.keys(g).filter((k) => g[k] !== undefined),
    `${LOCK}\n${SEND}\nreturn { chatLockKey, chatLockFor, chatLockFromKickMod, chatLockFromKickRefusal, chatLockKickEvent, chatLockHere, chatLockHeld, chatLockHoldsSend, chatLockSet, chatLocks, sendKickMessage }`,
  )(
    ...Object.keys(g)
      .filter((k) => g[k] !== undefined)
      .map((k) => g[k]),
  )
  return { api, sent, repaints }
}

describe('the wire names a lasting reason', () => {
  test('banned, followers-only, subscribers-only get a lock word; an outage and look-alike words do not', async () => {
    expect(await lockOf(403, '{"message":"You have been banned from this channel."}')).toBe('banned')
    expect(await lockOf(403, '{"status":{"message":"This chatroom is in followers-only mode"}}')).toBe('followers_only')
    expect(await lockOf(403, '{"message":"Subscribers only chatroom"}')).toBe('subs_only')
    expect(await lockOf(503, '{"message":"Service unavailable"}')).toBeNull()
    expect(await lockOf(403, '{"message":"abandoned"}')).toBeNull()
    expect(await lockOf(429, '{"message":"Too many requests"}')).toBeNull()
  })
})

describe('the real shapes: a code in capitals, or a sentence, in any of the three places', () => {
  const say = (word, at) => JSON.stringify(at === 'status' ? { status: { message: word } } : { [at]: word })
  const SHAPES = {
    banned: ['USER_BANNED_ERROR', 'BANNED_ERROR', 'You have been banned from this channel.', 'banned-from-chatroom'],
    followers_only: ['FOLLOWERS_ONLY_ERROR', 'CHATROOM_FOLLOWERS_ONLY', 'This chatroom is in followers-only mode'],
    subs_only: ['SUBSCRIBERS_ONLY_ERROR', 'SUBSCRIBER_ONLY_CHATROOM', 'Subscribers only chatroom'],
  }
  for (const [lock, words] of Object.entries(SHAPES))
    test(`${lock}, under message, status.message and error`, async () => {
      for (const w of words)
        for (const at of ['message', 'status', 'error']) expect(await lockOf(403, say(w, at))).toBe(lock)
    })
  test('not a lock on you: a banned word in your line, a sub-only emote, slow mode, a duplicate, "abandoned"', async () => {
    for (const w of [
      'Your message contains a banned word',
      'BANNED_WORD_ERROR',
      'BLOCKED_TERM_ERROR',
      'message contains a banned phrase',
      'links are banned in this chat',
      'SUBSCRIBERS_ONLY_EMOTE_ERROR',
      'This emote is for subscribers only',
      'SLOW_MODE_ERROR',
      'DUPLICATE_MESSAGE_ERROR',
      'abandoned',
    ])
      for (const at of ['message', 'status', 'error']) expect(await lockOf(400, say(w, at))).toBeNull()
  })
  test('the toast and the box read the same: a refusal that says banned in the toast is a lock, and the other way', async () => {
    const cases = [
      ...Object.values(SHAPES).flat(),
      'Your message contains a banned word',
      'SUBSCRIBERS_ONLY_EMOTE_ERROR',
      'SLOW_MODE_ERROR',
    ]
    for (const w of cases) {
      const raw = say(w, 'status')
      const toast = explainKickSendError(403, raw)
      const lock = await lockOf(403, raw)
      expect(toast.includes('banned from this channel')).toBe(lock === 'banned')
      expect(toast.startsWith('followers-only')).toBe(lock === 'followers_only')
      expect(toast.startsWith('subscribers-only')).toBe(lock === 'subs_only')
    }
  })
})

describe('a kick room is its own key', () => {
  test('the same name on twitch and kick never shares a lock', () => {
    const { api } = load()
    expect(api.chatLockKey('twitch', '#Chan')).toBe('chan')
    expect(api.chatLockKey('kick', 'Chan')).toBe('kick:chan')
    expect(api.chatLockKey('kick', '')).toBe('')
  })
})

describe("the room's own word on your name", () => {
  const { api } = load()
  test('a ban, a timeout with its end, an unban; someone else, nothing', () => {
    expect(api.chatLockFromKickMod({ action: 'ban', targetUser: 'Me' }, ['me'], NOW)).toEqual({
      cause: 'banned',
      until: null,
    })
    expect(api.chatLockFromKickMod({ action: 'timeout', targetUser: 'me', banDuration: 90 }, ['me'], NOW)).toEqual({
      cause: 'timeout',
      until: NOW + 90000,
    })
    expect(api.chatLockFromKickMod({ action: 'unban', targetUser: 'me' }, ['me'], NOW)).toEqual({ lift: true })
    expect(api.chatLockFromKickMod({ action: 'ban', targetUser: 'other' }, ['me'], NOW)).toBeNull()
    expect(api.chatLockFromKickMod({ action: 'delete', targetUser: 'me' }, ['me'], NOW)).toBeNull()
    expect(api.chatLockFromKickMod({ action: 'timeout', targetUser: 'me', banDuration: 0 }, ['me'], NOW)).toBeNull()
  })
  test('a ban shows the lock, a timeout holds the send, an unban lifts it', () => {
    const { api, repaints } = load()
    api.chatLockKickEvent({ channel: 'Chan', action: 'timeout', targetUser: 'me', banDuration: 60 })
    const lock = api.chatLockFor('kick:chan')
    expect(lock?.cause).toBe('timeout')
    expect(api.chatLockHoldsSend(lock)).toBe(true)
    api.chatLockKickEvent({ channel: 'chan', action: 'unban', targetUser: 'me' })
    expect(api.chatLockFor('kick:chan')).toBeNull()
    api.chatLockKickEvent({ channel: 'chan', action: 'ban', targetUser: 'someone' })
    expect(api.chatLockFor('kick:chan')).toBeNull()
    expect(repaints.length).toBeGreaterThan(1)
  })
})

describe('kick refuses a send', () => {
  const refuse = (status, lock, error = 'x') => ({ ok: false, status, lock, error })
  test('a banned answer locks once and is not retried', async () => {
    const { api, sent } = load({ replies: [refuse(403, 'banned', 'you are banned from this channel')] })
    expect(await api.sendKickMessage('Chan', 'hi')).toBe('you are banned from this channel')
    expect(sent.length).toBe(1)
    expect(api.chatLockFor('kick:chan')?.cause).toBe('banned')
    expect(api.chatLockFor('chan')).toBeNull()
  })
  test('followers-only shows the rule but never holds the send (nothing on kick says it was lifted)', async () => {
    const { api } = load({ replies: [refuse(403, 'followers_only')] })
    await api.sendKickMessage('chan', 'hi')
    const lock = api.chatLockFor('kick:chan')
    expect(lock?.cause).toBe('followers')
    expect(api.chatLockHoldsSend(lock)).toBe(false)
  })
  test('an outage, a rate limit, a logged-out answer: no lock', async () => {
    for (const r of [
      refuse(500, null),
      refuse(503, 'banned'),
      refuse(429, null),
      refuse(401, null),
      { ok: false, error: 'timeout' },
    ]) {
      const { api } = load({ replies: [r] })
      await api.sendKickMessage('chan', 'hi')
      expect(api.chatLockFor('kick:chan')).toBeNull()
    }
  })
  test('a line that gets through frees the room', async () => {
    const { api } = load({ replies: [refuse(403, 'banned'), { ok: true }] })
    await api.sendKickMessage('chan', 'hi')
    expect(api.chatLockFor('kick:chan')).not.toBeNull()
    await api.sendKickMessage('chan', 'hi again')
    expect(api.chatLockFor('kick:chan')).toBeNull()
  })
})

describe('what the composer shows', () => {
  const chan = (o) => ({ id: 'c1', ...o })
  test('on a kick page the live tab reads the kick room', () => {
    const { api } = load({ tab: { currentTab: 'live', hostPlatform: 'kick', live: 'Chan' } })
    expect(api.chatLockHere(NOW)).toBeNull()
    api.chatLockSet('kick:chan', { cause: 'banned', until: null })
    expect(api.chatLockHere(NOW)?.cause).toBe('banned')
  })
  test('a tab with twitch and kick speaks only when both rooms are shut', () => {
    const tab = {
      currentTab: 'c1',
      channels: [chan({ twitch: 'a', kick: 'b' })],
      legs: { twitch: true, kick: true, youtube: false },
    }
    const { api } = load({ tab })
    api.chatLockSet('kick:b', { cause: 'banned', until: null })
    expect(api.chatLockHere(NOW)).toBeNull()
    api.chatLockSet('a', { cause: 'banned', until: null })
    expect(api.chatLockHere(NOW)?.cause).toBe('banned')
  })
  test('a youtube leg that is on keeps the line going', () => {
    const tab = {
      currentTab: 'c1',
      channels: [chan({ kick: 'b', youtube: 'y' })],
      legs: { twitch: false, kick: true, youtube: true },
    }
    const { api } = load({ tab })
    api.chatLockSet('kick:b', { cause: 'banned', until: null })
    expect(api.chatLockHere(NOW)).toBeNull()
  })
  test('a leg turned off is not asked', () => {
    const tab = {
      currentTab: 'c1',
      channels: [chan({ twitch: 'a', kick: 'b' })],
      legs: { twitch: false, kick: true, youtube: false },
    }
    const { api } = load({ tab })
    api.chatLockSet('kick:b', { cause: 'timeout', until: NOW + 5000 })
    expect(api.chatLockHere(NOW)?.cause).toBe('timeout')
  })
})

describe('what holds a send', () => {
  const timeout = { cause: 'timeout', until: NOW + 60000 }
  test('only when every room it goes to is shut and holds', () => {
    const { api } = load()
    api.chatLockSet('kick:b', timeout)
    expect(api.chatLockHeld(null, 'b', NOW)?.cause).toBe('timeout')
    expect(api.chatLockHeld('a', 'b', NOW)).toBeNull() // twitch's room is open
    api.chatLockSet('a', timeout)
    expect(api.chatLockHeld('a', 'b', NOW)?.cause).toBe('timeout')
    expect(api.chatLockHeld('', 'b', NOW)).toBeNull() // a room we do not know is open
    expect(api.chatLockHeld(null, null, NOW)).toBeNull()
  })
  test('a ban only tells, and a kick rule only tells', () => {
    const { api } = load()
    api.chatLockSet('kick:b', { cause: 'banned', until: null })
    expect(api.chatLockHeld(null, 'b', NOW)).toBeNull()
    api.chatLockSet('kick:c', { cause: 'followers', until: NOW + 1000, holds: false })
    expect(api.chatLockHeld(null, 'c', NOW)).toBeNull()
  })
})

describe('wired', () => {
  test('the room tap, the sender and the composer all call in', () => {
    expect(SRC('multichat/irc.js')).toContain('chatLockKickEvent(message)')
    expect(SRC('multichat/kick-send.js')).toContain('chatLockFromKickRefusal(resp)')
    expect(SRC('multichat/input.js')).toContain('chatLockHere()')
    expect(SRC('multichat/input.js')).toContain(
      'chatLockHeld(sendToTwitch ? twitchName : null, sendToKick ? kickSlug : null)',
    )
  })
})
