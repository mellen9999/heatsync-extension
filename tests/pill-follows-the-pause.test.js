import { beforeEach, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { t } from './en-t.js'
import { mainSource } from './main-src.js'

/**
 * The "▼ new" / "▼ resume" pill is on screen exactly while the reader is paused, and a list that
 * sits at its tail is not paused: whatever got it there (a wheel-up on a list with nothing to
 * scroll, a saved place that is the tail after the panel changed size, a sub-pixel gap) the pill
 * went and the list followed again. A fresh install had it on screen all the time.
 *
 * Runs the real pause helpers and restoreTabState on a happy-dom page.
 */
const MAIN = mainSource()
function carve(from, to) {
  const a = MAIN.indexOf(from)
  const b = MAIN.indexOf(to, a)
  if (a < 0 || b < 0) throw new Error(`carve: ${from}`)
  return MAIN.slice(a, b)
}
const PAUSE = carve('function pauseFollow() {', '// Pointer resting on an emote/name/badge')
const RESTORE = carve('function restoreTabState(tabId) {', '// mentionsSeenCount removed')

let doc
let pill
let list
let scope
let api
let tabCache

function geometry(el, { scrollTop, scrollHeight, clientHeight }) {
  Object.defineProperty(el, 'scrollHeight', { value: scrollHeight, configurable: true })
  Object.defineProperty(el, 'clientHeight', { value: clientHeight, configurable: true })
  el.scrollTop = scrollTop
  Object.defineProperty(el, 'scrollTop', { value: scrollTop, writable: true, configurable: true })
}

beforeEach(() => {
  const win = new Window()
  doc = win.document
  doc.body.innerHTML = '<div id="hs-mc-messages"></div><button id="hs-mc-new-msgs" style="display:none"></button>'
  pill = doc.getElementById('hs-mc-new-msgs')
  list = doc.getElementById('hs-mc-messages')
  tabCache = new Map()
  scope = {
    document: doc,
    t,
    isScrolledUp: false,
    hoverHeld: false,
    newMessageCount: 0,
    currentTab: 'live',
    isProgrammaticScroll: false,
    hsPaneTaken: () => false,
    _tabCache: tabCache,
    _isChatTab: () => true,
    _msgKeyIndex: new Set(),
    _uidIndex: new Map(),
    _mentionIndex: new Map(),
    _heldOlder: null,
    _cacheJustRestored: false,
    _snapCompleteEmotes: () => {},
    flushHeldOlder: () => {},
    holdOlderRows: () => {},
    growHeldOlder: () => {},
    scrollMsgsToBottom: (el) => {
      el.scrolledToBottom = true
    },
    rafOrTimeout: (fn) => fn(),
    resetScrollback: () => {},
  }
  api = new Function(
    'scope',
    `with (scope) { ${PAUSE}\n${RESTORE}\n return { pauseFollow, syncPill, stalePause, resumeFollow, canScrollUp, nearBottom, restoreTabState, age: () => { _pausedAt = 0 } } }`,
  )(scope)
})

const shown = () => pill.style.display !== 'none'

test('fresh open: following, no pill', () => {
  geometry(list, { scrollTop: 0, scrollHeight: 0, clientHeight: 0 })
  api.syncPill()
  expect(shown()).toBe(false)
  expect(api.stalePause(list)).toBe(false)
})

test('a pause shows "resume", then the count once lines are held back', () => {
  api.pauseFollow()
  expect(shown()).toBe(true)
  expect(pill.textContent).toContain(t('mc_resume'))
  scope.newMessageCount = 3
  api.syncPill()
  expect(pill.textContent).toContain(t('mc_new_messages', ['3']))
})

test('a pointer hold is not a pause: no pill', () => {
  scope.isScrolledUp = true
  scope.hoverHeld = true
  api.syncPill()
  expect(shown()).toBe(false)
})

test('a too-short chat has no "up" to read', () => {
  geometry(list, { scrollTop: 0, scrollHeight: 300, clientHeight: 300 })
  expect(api.canScrollUp(list)).toBe(false)
  geometry(list, { scrollTop: 1, scrollHeight: 301, clientHeight: 300 })
  expect(api.canScrollUp(list)).toBe(false) // a pixel of slack is not a scrollable list
  geometry(list, { scrollTop: 100, scrollHeight: 900, clientHeight: 300 })
  expect(api.canScrollUp(list)).toBe(true)
})

test('a fractional-pixel gap counts as the bottom', () => {
  geometry(list, { scrollTop: 599.6, scrollHeight: 900, clientHeight: 300 })
  expect(api.nearBottom(list)).toBe(true)
  geometry(list, { scrollTop: 590, scrollHeight: 900, clientHeight: 300 })
  expect(api.nearBottom(list)).toBe(false)
})

test('a pause that sits at the tail is stale: not on a fresh wheel-up, yes once it settled', () => {
  geometry(list, { scrollTop: 600, scrollHeight: 900, clientHeight: 300 })
  api.pauseFollow()
  expect(api.stalePause(list)).toBe(false) // the wheel-up has not moved the list yet
  api.age()
  expect(api.stalePause(list)).toBe(true)
  api.resumeFollow()
  expect(shown()).toBe(false)
  expect(scope.isScrolledUp).toBe(false)
  expect(scope.newMessageCount).toBe(0)
})

test('a reader really scrolled up is never stale, nor is a hidden or static list', () => {
  geometry(list, { scrollTop: 100, scrollHeight: 900, clientHeight: 300 })
  api.pauseFollow()
  api.age()
  expect(api.stalePause(list)).toBe(false)
  geometry(list, { scrollTop: 0, scrollHeight: 0, clientHeight: 0 })
  expect(api.stalePause(list)).toBe(false) // a collapsed panel measures 0 of 0
  geometry(list, { scrollTop: 600, scrollHeight: 900, clientHeight: 300 })
  scope.currentTab = 'settings'
  expect(api.stalePause(list)).toBe(false)
})

function cached(over) {
  const frag = doc.createDocumentFragment()
  frag.appendChild(doc.createElement('div'))
  tabCache.set('live', {
    frag,
    msgKeyIndex: new Set(),
    uidIndex: new Map(),
    mentionIndex: new Map(),
    atBottom: true,
    scrollTop: 0,
    newMessageCount: 0,
    ...over,
  })
}

test('back to a tab that was at the bottom: no pill', () => {
  pill.style.display = 'flex'
  cached({ atBottom: true })
  api.restoreTabState('live')
  expect(shown()).toBe(false)
  expect(scope.isScrolledUp).toBe(false)
})

test('back to a tab that was scrolled up with nothing new: the pill says resume', () => {
  geometry(list, { scrollTop: 100, scrollHeight: 900, clientHeight: 300 })
  cached({ atBottom: false, scrollTop: 100 })
  api.restoreTabState('live')
  expect(scope.isScrolledUp).toBe(true)
  expect(shown()).toBe(true)
  expect(pill.textContent).toContain(t('mc_resume'))
})

test('a saved place that is the tail after the panel resized resumes, no pill', () => {
  geometry(list, { scrollTop: 600, scrollHeight: 900, clientHeight: 300 })
  cached({ atBottom: false, scrollTop: 600, newMessageCount: 4 })
  api.restoreTabState('live')
  expect(scope.isScrolledUp).toBe(false)
  expect(scope.newMessageCount).toBe(0)
  expect(shown()).toBe(false)
  expect(list.scrolledToBottom).toBe(true)
})
