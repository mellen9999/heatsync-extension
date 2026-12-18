/**
 * `/` has several takers on a page: type-to-focus (a printable key typed into the composer), the live search's own
 * `/` (main-overlay.js), and the mod log's filter box. On the mod log tab one press goes to ONE of them: the filter
 * box. The mod log's listener is on the document in capture (before the live search's, which stands down on a
 * claimed key) and the key is stopped there, so nothing else opens. The real modLogPaneKey, the real main-overlay
 * `/` listener and the real initTypeToFocus run on a page, every taker counts what it took.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const SRC = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const PANE = SRC('mod-log-pane.js')
const TYPE = SRC('type-to-focus.js').replace('export function', 'function')
const OVERLAY = SRC('main-overlay.js')
const a = OVERLAY.indexOf('// Bare-key entry points, composer blurred.')
const SLASH = OVERLAY.slice(a, OVERLAY.indexOf('initSearchWalkKeys(mcSignal', a))

function page(tab, { popout = true } = {}) {
  const win = new Window()
  const doc = win.document
  doc.body.innerHTML = '<div id="hs-mc-messages"><input class="hs-modlog-filter-input"></div><input id="hs-mc-input">'
  // the panel is the window: type-to-focus would take a printable key
  if (popout) doc.body.classList.add('hs-popout')
  const composer = doc.getElementById('hs-mc-input')
  Object.defineProperty(composer, 'offsetParent', { value: doc.body })
  const box = doc.querySelector('.hs-modlog-filter-input')
  const ctl = new win.AbortController()
  const took = []
  const g = {
    document: doc,
    window: win,
    Event: win.Event,
    mcSignal: ctl.signal,
    currentTab: tab,
    focusLiveSearch: () => {
      took.push('live search')
      return true
    },
    cleanup: { setTimeout, clearTimeout },
    renderModLogTab: () => {},
    modLogFilter: { action: '', query: '' },
  }
  const names = Object.keys(g)
  // the type-to-focus module and the mod log's key listener first, as the bundle orders them, then the live search's
  new Function(
    ...names,
    `${TYPE}\n${PANE.slice(PANE.indexOf('function modLogPaneKey'), PANE.indexOf('function renderModLogTab'))}\n${SLASH}\ninitTypeToFocus(mcSignal)`,
  )(...names.map((k) => g[k]))
  box.addEventListener('focus', () => took.push('filter box'))
  const press = (key = '/') => {
    const e = new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    doc.body.dispatchEvent(e)
    return e
  }
  return { doc, composer, box, took, press }
}

test('on the mod log one `/` is taken once, by the filter box', () => {
  const p = page('modlog')
  const e = p.press()
  expect(p.took).toEqual(['filter box'])
  expect(e.defaultPrevented).toBe(true)
  expect(p.composer.value).toBe('')
  expect(p.doc.activeElement).toBe(p.box)
})

test('on a live tab, pointer off the panel, the same press is the live search’s alone', () => {
  const p = page('live', { popout: false })
  p.press()
  expect(p.took).toEqual(['live search'])
  expect(p.box === p.doc.activeElement).toBe(false)
})
