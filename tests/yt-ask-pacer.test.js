/**
 * Youtube subscribes leave the background at the server's pace.
 *
 * The server takes five asks at once from one socket, then one every 12s, and answers the rest
 * "no-slot". A wake or a reconnect replayed every tab's youtube leg in one go, so the sixth leg was
 * refused every time and its tab said "youtube: relay is full, retrying later" about a channel that
 * was merely offline (2026-11-30). makeYtAskPacer runs for real here, sliced out of the background,
 * against a copy of the server's own bucket.
 */
import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const BG = bgSource()
const start = BG.indexOf('function makeYtAskPacer(')
const end = BG.indexOf('\n}', start)
if (start === -1 || end === -1) throw new Error('makeYtAskPacer not found in the background: update this test')
const makeYtAskPacer = new Function(`${BG.slice(start, end + 2)}\nreturn makeYtAskPacer`)()

/** a clock, a timer list, and the server's bucket (server/services/ws-handlers.ts: 5 tokens, one per 12s) */
function rig({ open = true, burst } = {}) {
  const w = { t: 0, open, sent: [], refused: 0, timers: [], tokens: 5, stamp: 0 }
  const pacer = makeYtAskPacer({
    send: (ask) => {
      w.tokens = Math.min(5, w.tokens + (w.t - w.stamp) / 12000)
      w.stamp = w.t
      if (w.tokens < 1) w.refused++
      else w.tokens -= 1
      w.sent.push({ ...ask, at: w.t })
    },
    isOpen: () => w.open,
    now: () => w.t,
    later: (fn, ms) => w.timers.push({ fn, at: w.t + ms }),
    ...(burst ? { burst } : {}),
  })
  /** run the clock forward, firing timers in order */
  w.run = (ms) => {
    const until = w.t + ms
    for (;;) {
      w.timers.sort((a, b) => a.at - b.at)
      const next = w.timers[0]
      if (!next || next.at > until) break
      w.timers.shift()
      w.t = next.at
      next.fn()
    }
    w.t = until
  }
  return { w, pacer }
}

describe('youtube asks leave at the server pace', () => {
  test('twelve legs replayed at once: none refused, all sent, the first four at once', () => {
    const { w, pacer } = rig()
    for (let i = 0; i < 12; i++) pacer.ask(`https://www.youtube.com/@c${i}/live`, `tab${i}`)
    expect(w.sent.length).toBe(4)
    w.run(8 * 13000)
    expect(w.sent.map((s) => s.channelId)).toEqual(Array.from({ length: 12 }, (_, i) => `tab${i}`))
    expect(w.refused).toBe(0)
  })

  test('unpaced, the same twelve are what the server refuses (guards the rig)', () => {
    const { w, pacer } = rig({ burst: 99 })
    for (let i = 0; i < 12; i++) pacer.ask(`https://www.youtube.com/@c${i}/live`, `tab${i}`)
    expect(w.sent.length).toBe(12)
    expect(w.refused).toBe(7)
  })

  test('a busy hour of page watchdogs and reconnect replays never trips the server', () => {
    const { w, pacer } = rig()
    const legs = Array.from({ length: 9 }, (_, i) => [`https://www.youtube.com/@c${i}/live`, `tab${i}`])
    for (let minute = 0; minute < 60; minute++) {
      // three browser tabs, each re-asking every leg on its own 3 minute beat
      for (let tab = 0; tab < 3; tab++) if ((minute + tab) % 3 === 0) for (const [u, c] of legs) pacer.ask(u, c, true)
      w.run(60000)
    }
    expect(w.refused).toBe(0)
    expect(w.sent.length).toBeGreaterThan(100)
    // the line never grows past one ask per leg: left alone, it empties within that many beats
    const before = w.sent.length
    w.run(60 * 60000)
    expect(w.sent.length - before).toBeLessThanOrEqual(legs.length)
  })

  test('one leg has one ask waiting, and the newest url wins', () => {
    const { w, pacer } = rig()
    for (let i = 0; i < 4; i++) pacer.ask('https://www.youtube.com/@x/live', `busy${i}`)
    pacer.ask('https://www.youtube.com/@kripparrian/live', 'kripp')
    pacer.ask('https://www.youtube.com/@kripparrian/live', 'kripp')
    pacer.ask('https://www.youtube.com/watch?v=abc', 'kripp')
    w.run(13000)
    expect(w.sent.filter((s) => s.channelId === 'kripp')).toEqual([
      { url: 'https://www.youtube.com/watch?v=abc', channelId: 'kripp', at: 13000 },
    ])
  })

  test('an ask from a page goes ahead of the replays', () => {
    const { w, pacer } = rig()
    for (let i = 0; i < 7; i++) pacer.ask('https://www.youtube.com/@x/live', `replay${i}`)
    pacer.ask('https://www.youtube.com/watch?v=now', '__live_yt_auto__', true)
    w.run(13000)
    expect(w.sent[4].channelId).toBe('__live_yt_auto__')
  })

  test('a closed socket sends nothing and keeps the asks; the new socket starts a full bucket', () => {
    const { w, pacer } = rig({ open: false })
    for (let i = 0; i < 6; i++) pacer.ask('https://www.youtube.com/@x/live', `tab${i}`)
    w.run(60000)
    expect(w.sent.length).toBe(0)
    expect(w.timers.length).toBe(0)
    w.open = true
    w.tokens = 5 // the server keys its bucket by socket
    w.stamp = w.t
    pacer.fresh()
    expect(w.sent.length).toBe(4)
    w.run(2 * 13000)
    expect(w.sent.length).toBe(6)
    expect(w.refused).toBe(0)
  })

  test('a leg that left takes its waiting ask with it', () => {
    const { w, pacer } = rig()
    for (let i = 0; i < 5; i++) pacer.ask('https://www.youtube.com/@x/live', `tab${i}`)
    pacer.drop('tab4')
    w.run(60000)
    expect(w.sent.map((s) => s.channelId)).toEqual(['tab0', 'tab1', 'tab2', 'tab3'])
  })

  test('an ask with no leg is the global one, sent without a channel id', () => {
    const { w, pacer } = rig()
    pacer.ask('https://www.youtube.com/watch?v=g')
    expect(w.sent).toEqual([{ url: 'https://www.youtube.com/watch?v=g', channelId: undefined, at: 0 }])
  })
})

describe('the pacer is the only way out', () => {
  test('one place in the background writes a youtube:subscribe frame', () => {
    expect(BG.match(/type: 'youtube:subscribe'/g)?.length).toBe(1)
    expect(BG).toContain("send: (ask) => wsSend({ type: 'youtube:subscribe', ...ask }),")
  })
  test('the page passthrough does not forward one', () => {
    const allow = BG.match(/const allowedWsTypes = \[([\s\S]*?)\]/)?.[1] ?? ''
    expect(allow).toContain("'youtube:unsubscribe'")
    expect([...allow.matchAll(/^\s*'([^']+)',/gm)].map((m) => m[1])).not.toContain('youtube:subscribe')
  })
  test('a new socket starts the pacer fresh before the replay, and an unsubscribe drops the waiting ask', () => {
    const i = BG.indexOf("log('[hs-bg] WS connected, re-subscribing YouTube channels...')")
    expect(BG.slice(i, i + 120)).toContain('ytAsks.fresh()')
    const j = BG.indexOf("if (message.type === 'youtube_ws_unsubscribe') {")
    expect(BG.slice(j, j + 200)).toContain('ytAsks.drop(channelId)')
  })
})
