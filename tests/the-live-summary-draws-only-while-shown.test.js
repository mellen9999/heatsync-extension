// The live stream summary rebuilt its card every 2s, in a hidden tab too. It now draws only while the tab is shown, and
// draws at once when the tab comes back. Real mount function, stub page.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'stream-stats.js'), 'utf8')
const a = SRC.indexOf('function mountLiveStreamSummary(')
if (a === -1) throw new Error('mountLiveStreamSummary missing')
const FN = SRC.slice(a)

function rig() {
  const state = { draws: 0, tick: null, listeners: new Map(), cleared: 0, hidden: false, connected: true }
  const slot = {
    get isConnected() {
      return state.connected
    },
    replaceChildren: () => state.draws++,
  }
  const doc = {
    get hidden() {
      return state.hidden
    },
  }
  const cleanup = {
    setInterval: (fn) => {
      state.tick = fn
      return 1
    },
    clearInterval: () => state.cleared++,
    // the multichat lifecycle hands back the function that takes the listener down again
    addEventListener: (_t, ev, fn) => {
      state.listeners.set(ev, fn)
      return () => state.listeners.delete(ev)
    },
  }
  new Function(
    'cleanup',
    'document',
    'buildStreamSummary',
    'slot',
    `${FN}\nmountLiveStreamSummary(slot, 'chan', () => {})`,
  )(cleanup, doc, () => ({}), slot)
  return state
}

describe('the live summary', () => {
  test('draws once on mount, then every tick while shown', () => {
    const s = rig()
    expect(s.draws).toBe(1)
    s.tick()
    s.tick()
    expect(s.draws).toBe(3)
  })
  test('a hidden tab draws nothing on a tick', () => {
    const s = rig()
    s.hidden = true
    for (let i = 0; i < 10; i++) s.tick()
    expect(s.draws).toBe(1)
  })
  test('coming back to the tab draws at once; going hidden does not', () => {
    const s = rig()
    s.hidden = true
    s.listeners.get('visibilitychange')()
    expect(s.draws).toBe(1)
    s.hidden = false
    s.listeners.get('visibilitychange')()
    expect(s.draws).toBe(2)
  })
  test('a detached slot stops the tick and drops the listener', () => {
    const s = rig()
    s.connected = false
    s.tick()
    expect(s.cleared).toBe(1)
    expect(s.listeners.has('visibilitychange')).toBe(false)
  })
})
