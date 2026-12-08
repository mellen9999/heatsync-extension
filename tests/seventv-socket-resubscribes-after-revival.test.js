import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

/**
 * A 7TV socket that comes back up carries every channel's set again, however it came back.
 *
 * 2026-12-07: an emote added on 7TV's dashboard gave no notice and never drew in chat. The socket
 * had been revived by the 30s watchdog (and the give-up retry does the same): both call
 * ensure7TVConnection() alone, and the open handler only replayed sets parked in the pending queue,
 * which the first open had already emptied. The socket then sat open, heartbeating, with no
 * subscriptions, so no emote_set.update ever arrived and the heartbeat kept it looking healthy.
 *
 * Runs the real socket code, cut out of background.js, against a fake WebSocket.
 */

const BG = bgSource()
const SRC = BG.slice(BG.indexOf('let seventvWebSocket = null'), BG.indexOf('// Debounced zero-tab check'))

class FakeSocket {
  static OPEN = 1
  static CONNECTING = 0
  static CLOSING = 2
  static CLOSED = 3
  static all = []
  constructor(url) {
    this.url = url
    this.readyState = 0
    this.sent = []
    FakeSocket.all.push(this)
  }
  send(s) {
    this.sent.push(JSON.parse(s))
  }
  close() {
    this.readyState = 3
    this.onclose?.({ target: this })
  }
  open() {
    this.readyState = 1
    this.onopen?.()
  }
  frame(m) {
    this.onmessage?.({ data: JSON.stringify(m) })
  }
}

const SET = '01K5TYZV0WRV2EBMKRN837ZJZ1'
const EMOTE = '01M99JAQDMGHZ99MB327J8QBCV'

function load(setIds) {
  FakeSocket.all = []
  const handled = []
  const env = {
    WebSocket: FakeSocket,
    seventvEmoteSetIds: new Map(setIds),
    log: () => {},
    trackInterval: (x) => x,
    untrackInterval: () => {},
    stvEnvelopeProblem: () => '',
    stvCanary: () => {},
    stvCheckParse: () => {},
    handle7TVEmoteSetUpdate: (b) => handled.push(b),
    fetchWithTimeout: async () => ({ ok: false }),
    userCosmeticsCache: new Map(),
    broadcastToTabs: () => {},
    browser: {
      storage: { sync: { get: async () => ({}) }, onChanged: { addListener: () => {} } },
    },
    setInterval: () => 0,
    clearTimeout,
    setTimeout: () => 0,
    console,
  }
  const names = Object.keys(env)
  const api = new Function(
    ...names,
    `${SRC}; return { ensure7TVConnection, subscribe7TVEmoteSet, setSub: (n) => { seventvSubLimit = n } }`,
  )(...Object.values(env))
  return { ...api, handled, env }
}

const subscribedSets = (sock) =>
  sock.sent.filter((m) => m.op === 35 && m.d.type === 'emote_set.*').map((m) => m.d.condition.object_id)

describe('7TV socket revival', () => {
  test('a first open subscribes the set (control)', () => {
    const t = load([['twitch/mellen9999', SET]])
    t.subscribe7TVEmoteSet(SET)
    FakeSocket.all[0].open()
    expect(subscribedSets(FakeSocket.all[0])).toEqual([SET])
  })

  test('a socket the watchdog revives (bare ensure) carries every known set', () => {
    const t = load([['twitch/mellen9999', SET]])
    t.subscribe7TVEmoteSet(SET)
    FakeSocket.all[0].open()
    FakeSocket.all[0].close() // dropped; the in-flight backoff timer died with the worker
    t.ensure7TVConnection() // hs-7tv-watchdog
    FakeSocket.all[1].open()
    expect(subscribedSets(FakeSocket.all[1])).toEqual([SET])
  })

  test('a revived socket delivers the dispatch that follows', () => {
    const t = load([['twitch/mellen9999', SET]])
    t.ensure7TVConnection()
    const s = FakeSocket.all[0]
    s.open()
    s.frame({
      op: 0,
      d: { type: 'emote_set.update', body: { id: SET, pushed: [{ value: { id: EMOTE, name: 'Po' } }] } },
    })
    expect(subscribedSets(s)).toEqual([SET])
    expect(t.handled[0].pushed[0].value.name).toBe('Po')
  })

  test('a set already queued is not sent twice', () => {
    const t = load([['twitch/mellen9999', SET]])
    t.subscribe7TVEmoteSet(SET)
    FakeSocket.all[0].open()
    expect(subscribedSets(FakeSocket.all[0])).toEqual([SET])
  })
})
