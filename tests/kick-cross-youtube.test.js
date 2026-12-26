// youtube as the STARTING side, signed out: a reply to a kick or twitch line from a youtube leg, and a tab opened on a
// youtube page showing the streamer's other chats as chips. A twitch or kick tab grows its other legs from heatsync's
// word that the channel exists (seed-legs.js); a youtube one does not (gap kx-ext-yt-origin-chips). Fakes only: a
// scripted doFetch stands for heatsync's /api/live/info, nothing reaches a network.
import { beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { liveIdentityCounterpart } from '../src/lib/utils.js'
import { mcSeedAdoptLegs } from '../src/multichat/seed-legs.js'

const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'send-targets.js'), 'utf8')
const { resolveSendTargets, replyAsideLeg, replyMentionText, ytReplyText } = new Function(
  `${src}; return { resolveSendTargets, replyAsideLeg, replyMentionText, ytReplyText }`,
)()
beforeEach(() => {
  globalThis.log = () => {}
})
const on = (r) => Object.keys(r).filter((k) => r[k])

// --- youtube -> kick, youtube -> twitch

test('a youtube-only person (kick and twitch signed out) replying to a kick line: the line goes out on youtube carrying @name', () => {
  const joined = { kick: true, youtube: true }
  const skip = new Set(['kick'])
  const r = resolveSendTargets(undefined, joined, { skip, replyTo: 'kick' })
  expect(on(r)).toEqual(['youtube'])
  expect(replyAsideLeg(r, joined, 'kick')).toBe('kick')
  expect(ytReplyText('same', 'kickguy')).toBe('@kickguy same')
})

test('the same with a twitch line in a twitch+youtube tab', () => {
  const joined = { twitch: true, youtube: true }
  const r = resolveSendTargets(undefined, joined, { skip: new Set(['twitch']), replyTo: 'twitch' })
  expect(on(r)).toEqual(['youtube'])
  expect(replyAsideLeg(r, joined, 'twitch')).toBe('twitch')
  expect(replyMentionText('same', 'twitchguy', r)).toBe('@twitchguy same')
})

test('a reply to a youtube line from an untouched kick+youtube tab goes to youtube alone; kick joins only when chosen', () => {
  const joined = { kick: true, youtube: true }
  expect(on(resolveSendTargets(undefined, joined, { replyTo: 'youtube' }))).toEqual(['youtube'])
  expect(on(resolveSendTargets({ youtube: true, kick: true }, joined, { replyTo: 'youtube' }))).toEqual([
    'kick',
    'youtube',
  ])
})

// --- a tab opened on a youtube page: its other chats as chips

const fetchSays = (exists) => async () => ({ exists, isLive: false, streamer: true })

test('a twitch-only tab grows its kick chip, a kick-only tab its twitch chip, once heatsync says the channel exists', async () => {
  const t = { id: 'x', twitch: 'x' }
  expect(await mcSeedAdoptLegs(t, fetchSays(true))).toEqual(['kick'])
  expect(t.kick).toBe('x')
  const k = { id: 'y', kick: 'y' }
  expect(await mcSeedAdoptLegs(k, fetchSays(true))).toEqual(['twitch'])
  expect(await mcSeedAdoptLegs({ id: 'z', twitch: 'z' }, fetchSays(false))).toEqual([])
})

// skipped: gap kx-ext-yt-origin-chips, seed-legs.js adopts only from a twitch or kick name (and autoResolveLiveIdentity returns at once on a youtube host)
test.skip("a youtube-only tab (opened on a youtube page) grows the streamer's twitch / kick chips from heatsync's verified link (gap kx-ext-yt-origin-chips)", async () => {
  const e = { id: 'abc', youtube: '@abc' }
  const added = await mcSeedAdoptLegs(e, fetchSays(true))
  expect(added.length).toBeGreaterThan(0)
})

// skipped: gap kx-ext-yt-origin-chips, liveIdentityCounterpart answers nothing for a youtube host
test.skip('the live tab on a youtube page takes the verified twitch and kick of the channel (gap kx-ext-yt-origin-chips)', () => {
  const r = { ok: true, identity: { twitch: 'tw', kick: 'ki', youtube: 'abc' } }
  expect(liveIdentityCounterpart('yt', 'abc', r)).toEqual({ twitch: 'tw', kick: 'ki' })
})

test('on a youtube page the same-name guess for twitch / kick stays off: a verified link or nothing', () => {
  expect(liveIdentityCounterpart('yt', 'abc', { ok: true, identity: { twitch: 'abc', kick: 'abc' } })).toEqual({
    twitch: '',
    kick: '',
  })
})
