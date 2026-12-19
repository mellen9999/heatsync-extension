/**
 * Kick predictions draw the line twitch's do. Twitch (twitch-api.js maybeBroadcastNewPrediction)
 * prints one "prediction: <title>" line when a new prediction opens, never one already running
 * when you arrived, behind the `pred` toggle. On kick the tap hears PredictionCreated (the
 * opening) and PredictionUpdated (votes, locked, resolved); the object is kick's own, shaped as
 * /api/v2/channels/<slug>/predictions/latest returns it (probed 12-19).
 */
import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const BG = bgSource()
const a = BG.indexOf('// Kick predictions, twitch')
const b = BG.indexOf('async function kickTapJoin')
if (a < 0 || b < a) throw new Error('kick prediction handler markers moved')

// a real latest-prediction object from kick.com (12-19), trimmed to the fields that matter
const PRED = {
  id: '01M8ZBZZ476N0BNHZWBM4V9WMF',
  channel_id: 668,
  title: 'Where will they place?',
  duration: 600,
  created_at: '2026-12-19T15:24:49Z',
  state: 'ACTIVE',
  outcomes: [{ id: 'o1', title: '1-6' }],
}

function make() {
  const sent = []
  const stats = { dropped: 0 }
  const handle = new Function(
    '_kpEventParse',
    '_kpEventSlug',
    '_kpSlugForChannelId',
    'kpStr',
    '_kpEventStats',
    'broadcastToTabs',
    `${BG.slice(a, b)}; return _kpHandlePredictionEvent`,
  )(
    (d) => {
      try {
        return typeof d.data === 'string' ? JSON.parse(d.data) : d.data
      } catch {
        return null
      }
    },
    (d) => (/chatrooms\.(\d+)/.test(d.channel || '') ? 'room' : null),
    (id) => (id === '668' ? 'room' : null),
    (v, max) => (typeof v === 'string' ? v.slice(0, max) : ''),
    stats,
    (m) => sent.push(m),
  )
  const frame = (pred, channel = 'chatrooms.1.v2') => ({ channel, data: JSON.stringify({ prediction: pred }) })
  return { handle, sent, stats, frame }
}

describe('kick predictions, as twitch draws them', () => {
  test('a new prediction opening is one line for its room, with its title', () => {
    const { handle, sent, frame } = make()
    handle(frame(PRED), true)
    expect(sent).toEqual([
      {
        type: 'stream_event',
        eventType: 'stream:prediction-start',
        platform: 'kick',
        channel: 'room',
        title: PRED.title,
      },
    ])
  })
  test('the same prediction again (a second created, then its updates) draws nothing more', () => {
    const { handle, sent, frame } = make()
    handle(frame(PRED), true)
    handle(frame(PRED), true)
    handle(frame({ ...PRED, state: 'LOCKED' }), false)
    handle(frame({ ...PRED, state: 'RESOLVED' }), false)
    expect(sent.length).toBe(1)
  })
  test('one already running when the room was joined draws nothing, as on twitch', () => {
    const { handle, sent, frame } = make()
    handle(frame(PRED), false)
    handle(frame(PRED), true)
    expect(sent).toEqual([])
  })
  test('a prediction that is not open (cancelled, resolved) draws nothing', () => {
    const { handle, sent, frame } = make()
    handle(frame({ ...PRED, id: 'x1', state: 'CANCELLED' }), true)
    handle(frame({ ...PRED, id: 'x2', state: 'RESOLVED' }), true)
    expect(sent).toEqual([])
  })
  test('the channel scope names the room too, and a payload with no wrapper is read the same', () => {
    const { handle, sent } = make()
    handle({ channel: 'channel_668', data: JSON.stringify(PRED) }, true)
    expect(sent.map((m) => m.channel)).toEqual(['room'])
  })
  test('no room, no id, or a frame that is not json: nothing drawn, nothing thrown', () => {
    const { handle, sent, stats, frame } = make()
    handle(frame(PRED, 'somewhere.else'), true)
    handle(frame({ ...PRED, id: '' }), true)
    expect(() => handle({ channel: 'chatrooms.1.v2', data: '{not json' }, true)).not.toThrow()
    expect(sent).toEqual([])
    expect(stats.dropped).toBe(1)
  })
})

describe('the tap and the panel agree', () => {
  test('the tap hears both prediction events', () => {
    expect(BG).toContain("case 'PredictionCreated':\n      return _kpHandlePredictionEvent(d, true)")
    expect(BG).toContain("case 'PredictionUpdated':\n      return _kpHandlePredictionEvent(d, false)")
  })
  test("the panel draws kick's line with twitch's words and twitch's toggle", async () => {
    const main = await Bun.file(new URL('../src/multichat/main.js', import.meta.url)).text()
    const at = main.indexOf("msg.eventType === 'stream:prediction-start'")
    expect(at).toBeGreaterThan(0)
    const body = main.slice(at, at + 500)
    expect(body).toContain('hermesToggles?.pred')
    expect(body).toContain("t('mc_main_ev_pred_titled'")
    expect(body).toContain("eventClass = 'event-pred'")
  })
})
