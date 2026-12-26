// kick x twitch and kick x youtube sends, no heatsync account: which legs a line reaches, what a reply to the other
// platform's line does, and what the one composer counts. Real source: src/multichat/send-targets.js, loaded the way
// send-targets.test.js loads it. No network, no browser: the legs' login state is the `skip` set the send reads.
import { beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'send-targets.js'), 'utf8')
const {
  resolveSendTargets,
  replyAsideLeg,
  replyMentionText,
  ytReplyText,
  composerCharLimit,
  composerLength,
  nextSendTargets,
} = new Function(
  `${src}; return { resolveSendTargets, replyAsideLeg, replyMentionText, ytReplyText, composerCharLimit, composerLength, nextSendTargets }`,
)()

beforeEach(() => {
  globalThis.log = () => {}
})

const KT = { twitch: true, kick: true } // a tab joined to twitch and kick
const KY = { kick: true, youtube: true } // a tab joined to kick and youtube
const on = (r) => Object.keys(r).filter((k) => r[k])

// --- kick -> twitch / twitch -> kick: a plain line

test('kick+twitch, nothing chosen: one line goes to ONE leg, the live one (twitch when kick is dark, kick when twitch is)', () => {
  expect(on(resolveSendTargets(undefined, KT, { live: new Set(['kick']) }))).toEqual(['kick'])
  expect(on(resolveSendTargets(undefined, KT, { live: new Set(['twitch']) }))).toEqual(['twitch'])
  // neither live: the tab's order, twitch first
  expect(on(resolveSendTargets(undefined, KT))).toEqual(['twitch'])
})

test('kick+twitch, both chosen: the line reaches both legs; a leg signed out sits out and the other carries it', () => {
  const both = { twitch: true, kick: true }
  expect(on(resolveSendTargets(both, KT))).toEqual(['twitch', 'kick'])
  expect(on(resolveSendTargets(both, KT, { skip: new Set(['kick']) }))).toEqual(['twitch'])
  expect(on(resolveSendTargets(both, KT, { skip: new Set(['twitch']) }))).toEqual(['kick'])
})

test('a leg you can not send on is never switched on alone: the line still has somewhere to go', () => {
  // kick chosen but signed out, twitch not chosen: the chosen leg is the only one asked for, so it stays
  const r = resolveSendTargets({ kick: true }, KT, { skip: new Set(['kick']) })
  expect(on(r).length).toBe(1)
  // nothing is ever "nowhere"
  expect(on(resolveSendTargets({}, KT, { skip: new Set(['twitch', 'kick']) })).length).toBe(1)
})

// --- kick -> youtube / youtube -> kick: a plain line

test('kick+youtube, nothing chosen: kick (the first of the tab) unless only youtube is live', () => {
  expect(on(resolveSendTargets(undefined, KY))).toEqual(['kick'])
  expect(on(resolveSendTargets(undefined, KY, { live: new Set(['youtube']) }))).toEqual(['youtube'])
  expect(on(resolveSendTargets({ kick: true, youtube: true }, KY))).toEqual(['kick', 'youtube'])
})

test('one composer, the tightest cap: youtube holds a mirrored line to 200, kick alone has 500', () => {
  expect(composerCharLimit({ kick: true })).toBe(500)
  expect(composerCharLimit({ kick: true, youtube: true })).toBe(200)
  expect(composerCharLimit({ twitch: true, kick: true })).toBe(500)
  // a 300-char line is fine for kick+twitch and over for kick+youtube
  const line = 'a'.repeat(300)
  expect(composerLength({ kick: true, twitch: true }, line)).toBeLessThanOrEqual(500)
  expect(composerLength({ kick: true, youtube: true }, line)).toBeGreaterThan(200)
})

// --- reply to a line from the other platform

test('a reply to a twitch line, tab kick+twitch with kick chosen: the reply goes to twitch as well (where the line came from)', () => {
  const r = resolveSendTargets({ kick: true }, KT, { replyTo: 'twitch' })
  expect(on(r)).toEqual(['twitch', 'kick'])
  expect(replyAsideLeg(r, KT, 'twitch')).toBe('') // it reaches the leg it answers: a real reply, no @name
})

test('a reply to a kick line while signed out of kick: the line goes out on twitch carrying @name, and the leg set aside is named', () => {
  const skip = new Set(['kick'])
  const r = resolveSendTargets(undefined, KT, { skip, replyTo: 'kick' })
  expect(on(r)).toEqual(['twitch'])
  expect(replyAsideLeg(r, KT, 'kick')).toBe('kick')
  expect(replyMentionText('good game', 'kickguy', r)).toBe('@kickguy good game')
})

test('a reply to a twitch line while signed out of twitch: the line goes out on kick carrying @name', () => {
  const skip = new Set(['twitch'])
  const r = resolveSendTargets(undefined, KT, { skip, replyTo: 'twitch' })
  expect(on(r)).toEqual(['kick'])
  expect(replyAsideLeg(r, KT, 'twitch')).toBe('twitch')
  expect(replyMentionText('same', 'twitchguy', r)).toBe('@twitchguy same')
})

test('a reply to a youtube line (youtube has no reply api): youtube gets "@name text", kick gets the real reply path', () => {
  // the answered leg is added to the chosen one; the youtube copy is the only one that is rewritten
  const r = resolveSendTargets({ kick: true }, KY, { replyTo: 'youtube' })
  expect(on(r)).toEqual(['kick', 'youtube'])
  expect(ytReplyText('lol', '@ytfan')).toBe('@ytfan lol') // youtube's own @ is not doubled
  expect(ytReplyText('@ytfan lol', 'ytfan')).toBe('@ytfan lol') // already typed: not twice
})

test('a reply to a kick line in a kick+youtube tab where youtube is chosen too: both legs, kick carries the id, youtube the @name', () => {
  const r = resolveSendTargets({ kick: true, youtube: true }, KY, { replyTo: 'kick' })
  expect(on(r)).toEqual(['kick', 'youtube'])
  expect(replyAsideLeg(r, KY, 'kick')).toBe('')
  expect(ytReplyText('gg', 'kickguy')).toBe('@kickguy gg')
})

test('a reply @name that would push a youtube-bound line past 200 is skipped, never truncated', () => {
  const near = 'x'.repeat(198)
  const out = replyMentionText(near, 'kickguy', { kick: true, youtube: true })
  expect(out).toBe(near)
})

test('a /me reply keeps its /me in front of the @name', () => {
  expect(replyMentionText('/me waves', 'kickguy', { twitch: true })).toBe('/me @kickguy waves')
})

// --- the tab's own choice, flipped from the composer tag

test('flipping kick on in a kick+twitch tab keeps the leg the line was going to (what you saw is what is kept)', () => {
  const next = nextSendTargets(undefined, KT, 'kick', true, { live: new Set(['twitch']) })
  expect(next).toEqual({ twitch: true, kick: true })
  // switching the last leg off is refused (null): a tab never sends to nothing
  expect(nextSendTargets({ kick: true, twitch: false }, KT, 'kick', false)).toBe(null)
})
