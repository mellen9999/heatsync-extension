import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'vi-mode.js'), 'utf8')

let win = null
afterEach(() => win?.happyDOM.close())

/** the real vi-mode.js over an EMPTY box, taken to normal mode by Escape */
function boot(shape) {
  win = new Window({ url: 'https://www.twitch.tv/x' })
  const doc = win.document
  win.localStorage.setItem('heatsync-extension-settings', JSON.stringify({ viMode: true }))
  new Function(
    'window',
    'document',
    'localStorage',
    'location',
    'Node',
    'Event',
    'KeyboardEvent',
    'browser',
    'chrome',
    SRC,
  )(win, doc, win.localStorage, win.location, win.Node, win.Event, win.KeyboardEvent, undefined, undefined)
  if (doc.readyState === 'loading') doc.dispatchEvent(new win.Event('DOMContentLoaded'))

  let box
  if (shape === 'multichat composer') {
    box = doc.createElement('div')
    box.id = 'hs-mc-input'
    box.setAttribute('contenteditable', 'true')
  } else {
    box = doc.createElement('textarea')
    const wrap = doc.createElement('div')
    wrap.className = 'chat-input'
    wrap.appendChild(box)
    doc.body.appendChild(wrap)
  }
  if (!box.parentNode) doc.body.appendChild(box)
  const ce = box.tagName === 'DIV'
  const read = () => (ce ? box.textContent : box.value)
  const put = (ch) => {
    if (ce) box.textContent += ch
    else box.value += ch
  }
  // happy-dom has no execCommand: insert is what a browser would type, the rest
  // says no so vi-mode takes its own fallback
  doc.execCommand = (cmd, _ui, ch) => {
    if (cmd !== 'insertText') return false
    if (ch) put(ch)
    return true
  }
  box.focus()
  box.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true }))

  /** one key as the browser sends it: keydown, and only if nobody took it, the typing */
  const press = (key) => {
    const init = { key, bubbles: true, cancelable: true }
    if (!box.dispatchEvent(new win.KeyboardEvent('keydown', init))) return
    if (key.length !== 1) return
    if (!box.dispatchEvent(new win.KeyboardEvent('keypress', init))) return
    const input = { data: key, inputType: 'insertText', bubbles: true, cancelable: true }
    if (!box.dispatchEvent(new win.InputEvent('beforeinput', input))) return
    put(key)
    box.dispatchEvent(new win.InputEvent('input', input))
  }
  const normal = () => box.classList.contains('hs-vi-normal')
  press('Escape')
  return { press, read, normal }
}

describe.each(['multichat composer', 'page chat box'])('vi mode, empty %s', (shape) => {
  test.each(['i', 'a', 'I', 'A', 's', 'S', 'C', 'cc', 'cw', 'c$', 'cb'])('%s only switches to insert', (keys) => {
    const { press, read, normal } = boot(shape)
    expect(normal()).toBe(true)
    for (const key of keys) press(key)
    expect(read()).toBe('')
    expect(normal()).toBe(false)
    press('x')
    expect(read()).toBe('x')
  })

  test.each(['i', 'a', 'I', 'A', 'c0'])('%s leaves written text alone', (keys) => {
    const { press, read, normal } = boot(shape)
    press('i')
    press('h')
    press('Escape')
    for (const key of keys) press(key)
    expect(read()).toBe('h')
    expect(normal()).toBe(false)
  })

  test('any other letter still starts the message', () => {
    const { press, read, normal } = boot(shape)
    press('f')
    expect(read()).toBe('f')
    expect(normal()).toBe(false)
  })
})
