/**
 * The resize watcher on kick's top bar was attached once at load. A bar not drawn yet then (kick draws it
 * after hydration), or replaced on a soft nav, left it on nothing or a dead node: the panel kept the height of
 * the bar it started with. It follows the bar now: a bar that mounts late is picked up, a replaced one is
 * followed when the old one leaves the page and on a soft nav. Runs the real functions from
 * src/multichat/kick-host.js and the real bar finder from chat-position.js.
 */
import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const fn = (src, name) => {
  const s = src.indexOf(`function ${name}(`)
  return s === -1 ? '' : src.slice(s, src.indexOf('\n}\n', s) + 3)
}
const POS = read('chat-position.js')
const KICK = read('kick-host.js')
const BODY = [
  /^const KICK_TOP_BAR = .*$/m.exec(KICK)?.[0],
  fn(POS, 'hostSizeSane'),
  fn(POS, 'hostSize'),
  fn(POS, 'hostTopBar'),
  fn(POS, 'hostTopBarBottom'),
  fn(KICK, 'updateKickTopNavHeight'),
  fn(KICK, 'setupKickTopNavObserver'),
  fn(KICK, 'rearmKickTopNav'),
  fn(KICK, 'armKickBarWatch'),
].join('\n')

let win
afterEach(() => win?.happyDOM.close())

/** kick's page, a bar `h` tall at the top if `bar`; what the observers watch is recorded, and the timers wait for the test */
function kick(bar) {
  win = new Window()
  const doc = win.document
  const mount = (id, h) => {
    const el = doc.createElement('header')
    el.id = id
    el.className = 'h-(--navbar-height) fixed'
    el.getBoundingClientRect = () => ({ top: 0, height: h, bottom: h, left: 0, width: 1600 })
    doc.body.appendChild(el)
    return el
  }
  const log = { observed: [], mo: [], timers: [], untracked: 0 }
  class RO {
    constructor(cb) {
      this.cb = cb
    }
    observe(el) {
      log.observed.push(el.id)
      log.ro = this
    }
    disconnect() {}
  }
  class MO {
    constructor(cb) {
      this.cb = cb
      log.mo.push(this)
    }
    observe() {}
  }
  const api = new Function(
    'document',
    'innerHeight',
    'innerWidth',
    'getComputedStyle',
    'ResizeObserver',
    'MutationObserver',
    'hsQueryAll',
    'hsReportOnce',
    'cleanup',
    `const isKick = true, theatreMode = false
let _kickTopNavObs = null, _kickTopNavH = 60, _hostMeasuredOff = false, _kickTopNavEl = null, _kickBarWatch = null
${BODY}
return { updateKickTopNavHeight, setupKickTopNavObserver, rearmKickTopNav }`,
  )(
    doc,
    900,
    1600,
    (e) => e.style,
    RO,
    MO,
    (_n, sel) => doc.querySelectorAll(sel),
    () => {},
    {
      trackObserver() {},
      untrackObserver() {
        log.untracked++
      },
      setTimeout: (fn2, ms) => log.timers.push({ fn: fn2, ms }) && log.timers.length,
      clearTimeout() {},
    },
  )
  if (bar) mount('bar1', bar)
  const top = () => doc.documentElement.style.getPropertyValue('--hs-kick-topnav-h')
  return { ...api, doc, mount, log, top }
}
const settle = (k) => {
  // run what was waiting (the 250ms look-again), not the 15s give-up
  const due = k.log.timers.filter((t) => t.ms === 250)
  k.log.timers.length = 0
  for (const t of due) t.fn()
}

test('a bar that is not drawn yet is picked up when it mounts', () => {
  const k = kick(0)
  k.setupKickTopNavObserver()
  expect(k.log.observed).toEqual([]) // nothing to watch yet
  expect(k.log.mo).toHaveLength(1) // so it waits for the page to be built
  k.mount('bar1', 80)
  k.log.mo[0].cb()
  settle(k)
  expect(k.log.observed).toEqual(['bar1'])
  expect(k.top()).toBe('80px')
})

test('the wait for a bar gives up after 15s and looks at most once per 250ms', () => {
  const k = kick(0)
  k.setupKickTopNavObserver()
  k.log.mo[0].cb()
  k.log.mo[0].cb()
  k.log.mo[0].cb()
  expect(k.log.timers.filter((t) => t.ms === 250)).toHaveLength(1)
  expect(k.log.timers.some((t) => t.ms === 15000)).toBe(true)
})

test('a bar replaced by kick: the watcher moves to the new one when the old one leaves the page', () => {
  const k = kick(60)
  k.setupKickTopNavObserver()
  expect(k.log.observed).toEqual(['bar1'])
  expect(k.top()).toBe('60px')
  k.doc.getElementById('bar1').remove()
  k.mount('bar2', 80)
  k.log.ro.cb() // the old node's size change on its way out
  expect(k.log.observed).toEqual(['bar1', 'bar2'])
  expect(k.top()).toBe('80px')
})

test('a soft nav that replaced the bar re-arms; one that did not leaves the watcher alone', () => {
  const k = kick(60)
  k.setupKickTopNavObserver()
  k.rearmKickTopNav()
  expect(k.log.observed).toEqual(['bar1'])
  k.doc.getElementById('bar1').remove()
  k.mount('bar2', 56)
  k.rearmKickTopNav()
  expect(k.log.observed).toEqual(['bar1', 'bar2'])
  expect(k.top()).toBe('56px')
})

test('a bar that is merely not drawn right now (theatre, fullscreen) is not a reason to start over', () => {
  const k = kick(60)
  k.setupKickTopNavObserver()
  k.doc.getElementById('bar1').getBoundingClientRect = () => ({ top: 0, height: 0, bottom: 0, left: 0, width: 0 })
  k.rearmKickTopNav()
  expect(k.log.observed).toEqual(['bar1'])
})

test('a soft nav re-arms first thing', () => {
  const src = read('kick-host.js')
  expect(fn(src, 'softKickNav').slice(0, 200)).toContain('rearmKickTopNav()')
})
