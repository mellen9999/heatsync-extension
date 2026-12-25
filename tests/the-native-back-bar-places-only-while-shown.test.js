// The "back to heatsync chat" bar re-read the column's box every 400ms, in a hidden tab too. It now ticks only while the
// tab is shown and places itself the moment the tab is shown again. Real code out of heatsync-button.js, stub page.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'heatsync-button.js'), 'utf8')
const a = SRC.indexOf('      const place = () => {')
const endMark =
  "      document.addEventListener('visibilitychange', () => document.hidden || place(), { signal: btnSignal })\n"
const b = SRC.indexOf(endMark, a)
if (a === -1 || b === -1) throw new Error('place markers missing')
const BLOCK = SRC.slice(a, b + endMark.length)

function rig() {
  const state = { tick: null, ms: 0, reads: 0, hidden: false, listeners: new Map(), width: 300 }
  const el = {
    getBoundingClientRect: () => {
      state.reads++
      return { top: 10.4, left: 20.6, width: state.width }
    },
    closest: () => null,
  }
  const bar = { style: {} }
  const cleanup = {
    setIntervalIfVisible: (fn, ms) => {
      state.tick = () => {
        if (!state.hidden) fn()
      }
      state.ms = ms
    },
  }
  const document = {
    get hidden() {
      return state.hidden
    },
    addEventListener: (ev, fn) => state.listeners.set(ev, fn),
    head: { append() {} },
    body: { append() {} },
  }
  const window = { addEventListener: () => {} }
  new Function('cleanup', 'document', 'window', 'bar', 'column', 'style', 'btnSignal', BLOCK)(
    cleanup,
    document,
    window,
    bar,
    () => el,
    {},
    {},
  )
  return { state, bar }
}

describe('the native back bar', () => {
  test('ticks every 400ms, in a shown tab only', () => {
    const r = rig()
    expect(r.state.ms).toBe(400)
    r.state.tick()
    r.state.hidden = true
    r.state.tick()
    r.state.tick()
    expect(r.state.reads).toBe(1)
  })
  test('is placed from the live column box', () => {
    const r = rig()
    r.state.tick()
    expect(r.bar.style).toEqual({ top: '10px', left: '21px', width: '300px', visibility: 'visible' })
  })
  test('showing the tab places the bar at once, hiding it does not', () => {
    const r = rig()
    r.state.hidden = true
    r.state.listeners.get('visibilitychange')()
    expect(r.state.reads).toBe(0)
    r.state.width = 500
    r.state.hidden = false
    r.state.listeners.get('visibilitychange')()
    expect(r.state.reads).toBe(1)
    expect(r.bar.style.width).toBe('500px')
  })
})
