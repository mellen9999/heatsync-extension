/**
 * D4: the kick send relay used to hand back `${r.status}: ${rawBody}` —
 * kick's raw HTTP status and response body landed straight in the retry
 * toast (e.g. '403: {"status":{"message":"..."}}'). explainKickSendError()
 * maps that to the same plain-english copy twitch's IRC NOTICE handler uses
 * for the equivalent case; kickSendErrorCode() is the separate
 * machine-readable signal kick-send.js's retry logic keys off (never the
 * human text).
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// the one wire file both the page relay and the service worker carry (build.js)
const WIRE = readFileSync(join(import.meta.dir, '..', 'src', 'lib', 'kick-send-wire.js'), 'utf8')

const { explainKickSendError, kickSendErrorCode, kickFollowWords } = new Function(
  `${WIRE.replace(/^export\s+/gm, '')}
   return { explainKickSendError, kickSendErrorCode, kickFollowWords }`,
)()

describe('explainKickSendError', () => {
  test('never surfaces the raw body', () => {
    const raw = '{"status":{"message":"You have been banned from this channel."}}'
    expect(explainKickSendError(403, raw)).not.toContain('{')
    expect(explainKickSendError(403, raw)).not.toContain('status')
  })
  test('banned → same copy as twitch mc_irc_notice_banned', () => {
    expect(explainKickSendError(403, '{"message":"You have been banned from this channel"}')).toBe(
      'you are banned from this channel',
    )
  })
  test('followers-only → same copy as twitch mc_irc_notice_followersonly', () => {
    expect(explainKickSendError(403, '{"message":"This chatroom is in followers-only mode"}')).toBe(
      'followers-only mode — follow the channel to chat',
    )
  })
  test('followers-only with a known minimum says how long, with the real number', () => {
    const raw = '{"message":"This chatroom is in followers-only mode"}'
    expect(explainKickSendError(403, raw, 6)).toBe('followers-only mode: you need to have followed for 6 minutes')
    expect(explainKickSendError(403, raw, 1)).toBe('followers-only mode: you need to have followed for 1 minute')
    expect(explainKickSendError(403, raw, 1440)).toBe('followers-only mode: you need to have followed for 1440 minutes')
  })
  test('followers-only with no known minimum keeps the follow-the-channel words', () => {
    const raw = '{"message":"This chatroom is in followers-only mode"}'
    for (const m of [0, -1, undefined, null, NaN, 'six'])
      expect(explainKickSendError(403, raw, m)).toBe('followers-only mode — follow the channel to chat')
  })
  test('a minimum changes no other refusal', () => {
    expect(explainKickSendError(403, '{"message":"Subscribers only chatroom"}', 6)).toBe(
      'subscribers-only — sub to chat here',
    )
  })
  test('kickFollowWords: null with no minimum', () => {
    expect(kickFollowWords(0)).toBeNull()
    expect(kickFollowWords(6)).toBe('followers-only mode: you need to have followed for 6 minutes')
  })
  test('subscribers-only → same copy as twitch mc_irc_notice_subsonly', () => {
    expect(explainKickSendError(403, '{"message":"Subscribers only chatroom"}')).toBe(
      'subscribers-only — sub to chat here',
    )
  })
  test('slow mode → same copy as twitch mc_irc_notice_slowmode', () => {
    expect(explainKickSendError(429, '{"message":"Slow mode is enabled, please wait"}')).toBe(
      'slow mode — please wait a moment',
    )
  })
  test('not authenticated (bearer expired) → session-expired copy', () => {
    expect(explainKickSendError(401, 'User is not authenticated')).toBe(
      "you're not logged into kick (or your session expired)",
    )
    expect(explainKickSendError(403, '')).toBe("you're not logged into kick (or your session expired)")
  })
  test('an unreadable body degrades to a clean generic line', () => {
    expect(explainKickSendError(418, '<html>teapot</html>')).toBe('kick rejected the message (418)')
  })
  test('5xx → server error line with the status', () => {
    expect(explainKickSendError(503, 'upstream unavailable')).toBe('kick server error (503)')
  })
})

describe('kickSendErrorCode', () => {
  test('flags INVALID_EMOTE_ERROR bodies so the retry logic can strip tokens', () => {
    expect(kickSendErrorCode('{"message":"INVALID_EMOTE_ERROR"}')).toBe('invalid_emote')
  })
  test('everything else is null — never guessed from copy', () => {
    expect(kickSendErrorCode('{"message":"You have been banned"}')).toBeNull()
    expect(kickSendErrorCode('')).toBeNull()
  })
})

describe('kick own words in the row', () => {
  test('links refused → plain words + links_off code', () => {
    const raw = '{"status":{"error":true,"message":"Links are not allowed in this chatroom"}}'
    expect(explainKickSendError(400, raw)).toBe('kick: links are off in this chat')
    expect(kickSendErrorCode(raw)).toBe('links_off')
  })
  test('unknown 400 keeps kick message text, lowercase, no json', () => {
    expect(explainKickSendError(400, '{"message":"Message contains invalid characters"}')).toBe(
      'kick: message contains invalid characters (400)',
    )
  })
  test('empty body stays the bare line', () => {
    expect(explainKickSendError(400, '')).toBe('kick rejected the message (400)')
  })
})
