/**
 * The panel on kick starts where kick's top bar ends (--hs-kick-topnav-h, read by the stylesheet's `top`).
 * On 12-17 kick put "navbar" into the class list of its page-wide wrapper (a `has-[[data-mobile-navbar]]`
 * utility), ahead of the bar in the page. The first match of `nav, [class*="navbar"]` was then the whole
 * window, the panel's top was 900px and the panel 0px tall: no chat on kick at all (nightly e2e-live,
 * s7 / s13 / s21 "panel not on screen", box [1260,900,340,0]).
 * Hours later kick's bar was a `header` 80px tall under a see-through blur layer 116px tall, also with
 * "navbar" in its class list and also ahead of the bar: the panel started 36px under the bar.
 * Runs the real updateKickTopNavHeight + setupKickTopNavObserver from src/multichat/kick-host.js with the
 * real top-bar finder from src/multichat/chat-position.js.
 */
import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
/** one top-level function's text, '' when the file has none by that name */
function fn(src, name) {
  const s = src.indexOf(`function ${name}(`)
  return s === -1 ? '' : src.slice(s, src.indexOf('\n}\n', s) + 3)
}
const POS = read('chat-position.js')
const KICK = read('kick-host.js')
const SEL = /^const KICK_TOP_BAR = .*$/m.exec(KICK)?.[0] ?? ''
const BODY = [
  SEL,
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

/** kick's page with the boxes the browser gives it (happy-dom does no layout); returns the two functions and what was watched */
function kick(html, boxes) {
  win = new Window()
  win.document.body.innerHTML = html
  for (const [id, r] of Object.entries(boxes))
    win.document.getElementById(id).getBoundingClientRect = () => ({ ...r, bottom: r.top + r.height })
  const watched = []
  class RO {
    observe(el) {
      watched.push(el.id)
    }
    disconnect() {}
  }
  const api = new Function(
    'document',
    'innerHeight',
    'innerWidth',
    'getComputedStyle',
    'ResizeObserver',
    'MutationObserver',
    'hsQuery',
    'cleanup',
    'hsReportOnce',
    'hsQueryAll',
    `const isKick = true\nlet theatreMode = false\nlet _kickTopNavObs = null\nlet _kickTopNavEl = null\nlet _kickBarWatch = null\nlet _kickTopNavH = 60\nlet _hostMeasuredOff = false\n${BODY}\nreturn { updateKickTopNavHeight, setupKickTopNavObserver }`,
  )(
    win.document,
    900,
    1600,
    (e) => e.style,
    RO,
    class {
      observe() {}
    },
    (_name, sel) => win.document.querySelector(sel),
    { trackObserver() {}, setTimeout() {} },
    () => {},
    (_name, sel) => win.document.querySelectorAll(sel),
  )
  const top = () => win.document.documentElement.style.getPropertyValue('--hs-kick-topnav-h')
  return { ...api, top, watched }
}

// kick's markup since 12-17, top of <body> down: the page wrapper, the bar's zero-size twin, the bar
const KICK_1217 =
  '<div id="wrap" class="group/main flex h-xvh flex-col has-[[data-mobile-navbar]]:[--has-mobile-navbar:1]">' +
  '<nav id="twin" class="fixed top-0 z-navbar flex"></nav>' +
  '<nav id="real" class="fixed inset-x-0 top-0 z-[402] flex"></nav></div>'
const BOXES_1217 = { wrap: { top: 0, height: 900 }, twin: { top: 0, height: 0 }, real: { top: 0, height: 60 } }

test("kick's page wrapper is not its top bar: the panel starts under the 60px bar, not at the bottom of the window", () => {
  const k = kick(KICK_1217, BOXES_1217)
  k.setupKickTopNavObserver()
  expect(k.top()).toBe('60px')
})

test('the bar that is watched for a size change is the real one', () => {
  const k = kick(KICK_1217, BOXES_1217)
  k.setupKickTopNavObserver()
  expect(k.watched).toEqual(['real'])
})

test('a taller bar (kick adds a banner row) moves the panel down with it', () => {
  const k = kick(KICK_1217, { ...BOXES_1217, real: { top: 0, height: 96 } })
  k.setupKickTopNavObserver()
  expect(k.top()).toBe('96px')
})

test('no bar drawn yet (the page is still loading) or none at all: the 60px the stylesheet falls back to', () => {
  const loading = kick(KICK_1217, { ...BOXES_1217, real: { top: 0, height: 0 } })
  loading.setupKickTopNavObserver()
  expect(loading.top()).toBe('60px')
  expect(loading.watched).toEqual([])
  const none = kick('<div id="wrap" class="navbar-space"></div>', { wrap: { top: 0, height: 900 } })
  none.setupKickTopNavObserver()
  expect(none.top()).toBe('60px')
})

test('the top is never more than half the window, whatever the page holds', () => {
  const k = kick('<nav id="a"></nav><div id="b" class="navbar"></div>', {
    a: { top: 0, height: 700 },
    b: { top: 0, height: 451 },
  })
  k.setupKickTopNavObserver()
  expect(k.top()).toBe('60px')
})

// kick's markup later on 12-17: the page wrapper, a see-through blur layer over the bar, the bar (a header now)
const KICK_1217B =
  '<div id="wrap" class="group/main flex h-xvh flex-col has-[[data-mobile-navbar]]:[--has-mobile-navbar:1]">' +
  '<div id="blur" class="pointer-events-none progressive-blur fixed inset-x-0 top-0 z-navbar" style="pointer-events:none"></div>' +
  '<header id="real" class="fixed inset-x-0 top-0 z-[402] grid h-(--navbar-height)"></header></div>'
const BOXES_1217B = { wrap: { top: 0, height: 900 }, blur: { top: 0, height: 116 }, real: { top: 0, height: 80 } }

test("kick's blur layer over the bar is not the bar: the panel starts at the bar's 80px, and the bar is the one watched", () => {
  const k = kick(KICK_1217B, BOXES_1217B)
  k.setupKickTopNavObserver()
  expect(k.top()).toBe('80px')
  expect(k.watched).toEqual(['real'])
})
