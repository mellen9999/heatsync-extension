/**
 * The resize bar on kick lagged while dragged (12-24): every pointermove asked getKickMaxChatWidth for the cap, which
 * queries kick's sidebar and reads its offsetWidth: a document query and a layout read on each move, while the chat
 * keeps changing the page. The cap cannot change mid-drag (the window does not resize under a held mouse), so it is
 * read once on pointerdown and a move is arithmetic. The youtube bar had the same read (getYtMaxChatWidth measures
 * the page). Runs the real setupKickResizeHandle / setupYouTubeResizeHandle against a stand-in page.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const fn = (src, name) => {
  const s = src.indexOf(`function ${name}(`)
  return s === -1 ? '' : src.slice(s, src.indexOf('\n}\n', s) + 3)
}

function el() {
  const listeners = {}
  return {
    style: { setProperty() {}, removeProperty() {} },
    dataset: {},
    classList: { add() {}, remove() {}, contains: () => false },
    listeners,
    addEventListener: (t, f) => (listeners[t] = f),
    setPointerCapture() {},
    insertBefore() {},
    appendChild() {},
    remove() {},
    getBoundingClientRect: () => ({ top: 60, left: 900, right: 1240, bottom: 900, width: 340, height: 840 }),
  }
}

/** a page with the bar mounted; `cap` counts each read of the drag's max width */
function stand(file, setup, capName, extra = {}) {
  const made = []
  const mc = el()
  const host = el()
  const doc = {
    getElementById: (id) => (id === 'hs-mc-container' ? mc : null),
    createElement: () => {
      const e = el()
      made.push(e)
      return e
    },
    body: el(),
  }
  const frames = []
  const cap = { reads: 0 }
  const names = [
    'document',
    'window',
    'kickChatroom',
    'hsQuery',
    'mcSignal',
    capName,
    'MIN_CHAT_WIDTH',
    'buildGhostCss',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'applyKickChatWidth',
    'applyYouTubeChatWidth',
    'saveChatWidth',
    'loadChatWidth',
    'loadChatHeight',
    'cleanup',
    'watchYtViewportClamp',
    'watchYtLayoutAttrs',
    'watchYtFlexyMount',
  ]
  const api = new Function(
    ...names,
    `let chatWidth = 340
${fn(read(file), setup)}
${setup}()
return { width: () => chatWidth }`,
  )(
    doc,
    { innerWidth: 1240, innerHeight: 900, dispatchEvent() {} },
    () => host,
    () => host,
    {},
    () => {
      cap.reads++
      return 600
    },
    10,
    () => '',
    (f) => frames.push(f),
    () => {},
    () => {},
    () => {},
    () => {},
    () => Promise.resolve(),
    () => {},
    { setTimeout() {}, clearTimeout() {} },
    () => {},
    () => {},
    () => {},
    ...Object.values(extra),
  )
  const handle = made[0]
  const flush = () => {
    while (frames.length) frames.shift()()
  }
  return { api, handle, cap, flush }
}

for (const [label, file, setup, capName] of [
  ['kick', 'kick-host.js', 'setupKickResizeHandle', 'getKickMaxChatWidth'],
  ['youtube', 'youtube-host.js', 'setupYouTubeResizeHandle', 'getYtMaxChatWidth'],
]) {
  test(`${label}: a drag reads the cap once, on pointerdown, never per move`, () => {
    const { handle, cap, flush } = stand(file, setup, capName)
    expect(handle?.listeners.pointerdown).toBeFunction()
    const ev = (x) => ({ button: 0, pointerId: 1, clientX: x, preventDefault() {}, stopImmediatePropagation() {} })
    handle.listeners.pointerdown(ev(1000))
    const atDown = cap.reads
    for (let x = 999; x > 700; x -= 3) {
      handle.listeners.pointermove(ev(x))
      if (x % 4 === 0) flush()
    }
    expect(cap.reads - atDown).toBe(0) // 100 moves, no read
    expect(atDown).toBe(1)
  })

  test(`${label}: the cap read on pointerdown still holds the drag`, () => {
    const { api, handle, flush } = stand(file, setup, capName)
    const ev = (x) => ({ button: 0, pointerId: 1, clientX: x, preventDefault() {}, stopImmediatePropagation() {} })
    handle.listeners.pointerdown(ev(1000))
    handle.listeners.pointermove(ev(0)) // 1000px wider than it was, past the 600 cap
    flush()
    handle.listeners.pointerup(ev(0))
    expect(api.width()).toBe(600)
  })
}
