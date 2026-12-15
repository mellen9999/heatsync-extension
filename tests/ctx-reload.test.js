// The reload a dead extension context asks for waits for the typist (src/lib/ctx-reload.js): a focused
// box holding text, or a key pressed in a box in the last 10s, holds it and it asks again every 2s.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'lib', 'ctx-reload.js'), 'utf8')

const on = (m, t, fn) => {
  m[t] = [...(m[t] || []), fn]
}
const off = (m, t, fn) => {
  m[t] = (m[t] || []).filter((f) => f !== fn)
}

/** the helper in a page of stubs: a clock, a timer queue, the focused element, a reload counter */
function page({ visible = true, focused = false } = {}) {
  let now = 1_000_000
  const timers = []
  const winL = {}
  const docL = {}
  const state = { reloads: 0 }
  const doc = {
    visibilityState: visible ? 'visible' : 'hidden',
    activeElement: null,
    hasFocus: () => focused,
    addEventListener: (t, fn) => on(docL, t, fn),
    removeEventListener: (t, fn) => off(docL, t, fn),
  }
  const win = {
    addEventListener: (t, fn) => on(winL, t, fn),
    removeEventListener: (t, fn) => off(winL, t, fn),
  }
  const setTimeout_ = (fn, ms) => timers.push({ fn, at: now + ms })
  const fn = new Function(
    'window',
    'document',
    'location',
    'setTimeout',
    'Date',
    'Math',
    `${SRC}\nreturn hsScheduleCtxReload`,
  )
  const schedule = fn(win, doc, { reload: () => state.reloads++ }, setTimeout_, { now: () => now }, { random: () => 0 })
  return {
    win,
    doc,
    state,
    schedule,
    key: (target) => {
      for (const f of winL.keydown || []) f({ target })
    },
    show: () => {
      doc.visibilityState = 'visible'
      for (const f of docL.visibilitychange || []) f()
    },
    hide: () => {
      doc.visibilityState = 'hidden'
      focused = false
    },
    /** move the clock `ms` on and run every timer that came due, in order */
    advance(ms) {
      const end = now + ms
      for (;;) {
        timers.sort((a, b) => a.at - b.at)
        const next = timers[0]
        if (!next || next.at > end) break
        timers.shift()
        now = Math.max(now, next.at)
        next.fn()
      }
      now = end
    },
    pending: () => timers.length,
  }
}
const box = (extra) => ({
  tagName: 'DIV',
  isContentEditable: true,
  textContent: '',
  querySelector: () => null,
  ...extra,
})
const field = (value, type = 'text') => ({ tagName: 'TEXTAREA', isContentEditable: false, value, type })

describe('hsScheduleCtxReload', () => {
  test('a visible tab with nobody typing reloads in 1-5s', () => {
    const p = page()
    p.schedule()
    p.advance(999)
    expect(p.state.reloads).toBe(0)
    p.advance(4100)
    expect(p.state.reloads).toBe(1)
  })

  test('a box with a line in it holds the reload and asks again every 2s, then reloads once it is empty', () => {
    const p = page()
    const ta = field('a line half written')
    p.doc.activeElement = ta
    p.schedule()
    p.advance(60_000)
    expect(p.state.reloads).toBe(0)
    ta.value = ''
    p.advance(2000)
    expect(p.state.reloads).toBe(1)
  })

  test('a contenteditable with text, or with only an emote chip, holds it; an empty one does not', () => {
    for (const [el, held] of [
      [box({ textContent: ' hello ' }), true],
      [box({ querySelector: (s) => (s === 'img' ? {} : null) }), true],
      [box(), false],
    ]) {
      const p = page()
      p.doc.activeElement = el
      p.schedule()
      p.advance(20_000)
      expect(p.state.reloads).toBe(held ? 0 : 1)
    }
  })

  test('a key pressed in a box holds the reload for 10s even when the box is empty (a line just sent)', () => {
    const p = page()
    const el = box()
    p.schedule()
    p.advance(500)
    p.key(el)
    p.advance(9000)
    expect(p.state.reloads).toBe(0)
    p.advance(2000)
    expect(p.state.reloads).toBe(1)
  })

  test('a key pressed anywhere else, and a checkbox that holds "on", hold nothing', () => {
    const p = page()
    p.doc.activeElement = field('on', 'checkbox')
    p.schedule()
    p.key({ tagName: 'DIV', isContentEditable: false })
    p.advance(5100)
    expect(p.state.reloads).toBe(1)
  })

  test('a background tab waits to be seen, then still waits for the typist', () => {
    const p = page({ visible: false })
    const ta = field('draft')
    p.doc.activeElement = ta
    p.schedule()
    p.advance(60_000)
    expect(p.state.reloads).toBe(0)
    p.show()
    p.advance(60_000)
    expect(p.state.reloads).toBe(0)
    ta.value = ''
    p.advance(2000)
    expect(p.state.reloads).toBe(1)
  })

  test('a tab that goes to the background while it waits is not reloaded there', () => {
    const p = page()
    const ta = field('draft')
    p.doc.activeElement = ta
    p.schedule()
    p.advance(5100)
    p.hide()
    ta.value = ''
    p.advance(2000)
    expect(p.state.reloads).toBe(0)
    p.show()
    p.advance(3000)
    expect(p.state.reloads).toBe(1)
  })

  test('a newer copy of the script that took the page over cancels it; one page schedules one reload', () => {
    const p = page()
    p.schedule(() => true)
    p.advance(10_000)
    expect(p.state.reloads).toBe(0)
    const q = page()
    q.schedule()
    q.schedule()
    expect(q.pending()).toBe(1)
  })
})
