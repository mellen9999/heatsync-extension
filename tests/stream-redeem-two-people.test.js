import { describe, expect, test } from 'bun:test'
import { mainSource } from './main-src.js'

// A channel-point redeem row says `redeemed "title" (cost)`; WHO redeemed it is the row's actor. Every dedup
// compared the words only, so a second person redeeming the same reward within a minute (or in a stored buffer)
// drew nothing: a busy room's one popular reward looked like one redeem. Twitch (hermes) and kick (the site's
// stream:redeem) share these checks.
const SRC = mainSource()
const c = SRC.indexOf('const isEmoteEvent')
const d = SRC.indexOf('// Inject stream events into IRC buffers')
const { sameStreamEvent } = new Function(`${SRC.slice(c, d)}; return { sameStreamEvent }`)()

const redeem = (actor, time = 1) => ({
  type: 'stream-event',
  eventClass: 'event-redeem',
  text: '◆ redeemed "hydrate" (100)',
  actor,
  time,
})

describe('two people, one reward', () => {
  test('the same person twice is one row, two people are two', () => {
    expect(sameStreamEvent(redeem('alice'), redeem('alice', 5))).toBe(true)
    expect(sameStreamEvent(redeem('alice'), redeem('bob'))).toBe(false)
  })
  test('events with no actor still dedupe on their words (null and missing are one answer)', () => {
    const a = { type: 'stream-event', eventClass: 'event-raid', text: 'raid', actor: null }
    expect(sameStreamEvent(a, { type: 'stream-event', eventClass: 'event-raid', text: 'raid' })).toBe(true)
  })
  test('every redeem dedup in main.js asks who: the 60s key and the four buffer checks', () => {
    expect(SRC).toContain("const dedupKey = `${channel}\\0${actor || ''}\\0${text}`")
    const checks = SRC.match(/m\.text === evt\.text && sameActor\(m, evt\) && !m\.histWentLive/g) || []
    expect(checks.length).toBe(4)
  })
})
