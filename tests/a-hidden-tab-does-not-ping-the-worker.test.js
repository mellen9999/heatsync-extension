// Every multichat tab pinged the worker every 30s, hidden ones too. The ping only arms a reload that waits for the tab to be
// seen, and a hidden tab's context death is caught at once by the port detector in bootstrap.js, so a hidden tab skips it.
// The real ping tick runs here against stubs.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main.js'), 'utf8')
const a = SRC.indexOf('  cleanup.setIntervalIfVisible(() => {\n    const scheduleReload')
const endMark = '  }, 30000)\n'
const b = SRC.indexOf(endMark, a)
if (a === -1 || b === -1) throw new Error('ping markers missing')
const BLOCK = SRC.slice(a, b + endMark.length)

function rig({ alive = true, reply = Promise.resolve({ ok: true }) } = {}) {
  const state = { tick: null, ms: 0, sent: [], reloads: 0, hidden: false }
  const cleanup = {
    setIntervalIfVisible: (fn, ms) => {
      state.tick = () => {
        if (!state.hidden) fn()
      }
      state.ms = ms
    },
  }
  const chrome = { runtime: { id: alive ? 'x' : undefined } }
  const browser = {
    runtime: {
      sendMessage: (m) => {
        state.sent.push(m.type)
        return reply
      },
    },
  }
  new Function('cleanup', 'chrome', 'browser', 'hsScheduleCtxReload', 'log', BLOCK)(
    cleanup,
    chrome,
    browser,
    () => state.reloads++,
    () => {},
  )
  return state
}

describe('the 30s worker ping', () => {
  test('is a visible-tab interval at 30s', () => {
    expect(BLOCK).toContain('cleanup.setIntervalIfVisible(')
    expect(rig().ms).toBe(30000)
  })
  test('a shown tab pings; a hidden one does not', () => {
    const s = rig()
    s.tick()
    s.hidden = true
    s.tick()
    s.tick()
    expect(s.sent).toEqual(['ping'])
  })
  test('a shown tab whose worker is unreachable still arms the reload', async () => {
    const s = rig({ reply: Promise.reject(new Error('gone')) })
    s.tick()
    await new Promise((r) => setTimeout(r, 5))
    expect(s.reloads).toBe(1)
  })
  test('a shown tab whose context died arms the reload at once', () => {
    const s = rig({ alive: false })
    s.tick()
    expect(s.reloads).toBe(1)
  })
})
