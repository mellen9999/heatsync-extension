/**
 * Every size read from the host's page has a range it can believably be in, one helper for all
 * (hostSizeSane / hostSize in src/multichat/chat-position.js); outside it the caller's fallback is used and
 * one line goes to the error ring. 12-17: kick's page-wide wrapper was read as the top bar (900px of "bar"),
 * the panel was 0px tall. The sites: kick's top bar and sidebar, twitch's top bar and side rail, the main
 * column, youtube's masthead. Each runs as written, with a page that hands it a nonsense value.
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
const TWITCH = read('twitch-host.js')
const SEL = /^const KICK_TOP_BAR = .*$/m.exec(KICK)?.[0] ?? ''
const BODY = [
  SEL,
  fn(POS, 'hostSizeSane'),
  fn(POS, 'hostSize'),
  fn(POS, 'hostTopBar'),
  fn(POS, 'hostTopBarBottom'),
  fn(KICK, 'getKickSidebarWidth'),
  fn(KICK, 'updateKickTopNavHeight'),
  fn(TWITCH, 'updateTwitchSideNavWidth'),
  fn(TWITCH, 'updateTwitchTopNavHeight'),
].join('\n')

let win
afterEach(() => win?.happyDOM.close())

/** a page of `html` with the boxes the browser would give it, in a window of `size`; the reports come back too */
function page(html, boxes, size = [1600, 900], bodyClass = '') {
  win = new Window()
  win.document.body.innerHTML = html
  if (bodyClass) win.document.body.className = bodyClass
  for (const [id, r] of Object.entries(boxes)) {
    const el = win.document.getElementById(id)
    el.getBoundingClientRect = () => ({ left: 0, ...r, bottom: r.top + r.height, width: r.width ?? 0 })
    if (r.width !== undefined) Object.defineProperty(el, 'offsetWidth', { value: r.width })
  }
  const reports = []
  const q = (sel) => win.document.querySelector(sel)
  const api = new Function(
    'document',
    'innerWidth',
    'innerHeight',
    'getComputedStyle',
    'hsQuery',
    'hsReportOnce',
    'hsQueryAll',
    `const isKick = true, hostPlatform = 'twitch', theatreMode = false, chatPosition = 'right', TWITCH_SIDE_NAV_WIDTH = 50, TWITCH_TOP_NAV_HEIGHT = 50
let _hostMeasuredOff = false, _kickTopNavH = 60, _twitchSideNavW = 50, _twitchTopNavH = 50
const applyPlatformPositionOverrides = () => {}
${BODY}
return { hostSizeSane, hostSize, hostTopBarBottom, getKickSidebarWidth, updateKickTopNavHeight, updateTwitchSideNavWidth, updateTwitchTopNavHeight }`,
  )(
    win.document,
    size[0],
    size[1],
    (e) => e.style,
    (_n, sel) => q(Array.isArray(sel) ? sel.join(',') : sel),
    (key, msg) => reports.push([key, msg]),
    (_n, sel) => win.document.querySelectorAll(sel),
  )
  const v = (name) => win.document.documentElement.style.getPropertyValue(name)
  return { ...api, reports, v }
}

test('the ranges: a bar is a quarter of the window at most and 200px, a rail 0 or a quarter and 400px, a column 200 to the window', () => {
  const g = page('', {})
  expect([0, 56, 80, 116, 200].map((v) => g.hostSizeSane('bar', v))).toEqual([true, true, true, true, true])
  expect([201, 450, 900, -1, Number.NaN, undefined].map((v) => g.hostSizeSane('bar', v))).toEqual(Array(6).fill(false))
  expect([0, 48, 256, 400].map((v) => g.hostSizeSane('side', v))).toEqual([true, true, true, true])
  expect(g.hostSizeSane('side', 401)).toBe(false)
  expect(g.hostSizeSane('side', 1200)).toBe(false)
  expect([200, 1000, 1600].map((v) => g.hostSizeSane('col', v))).toEqual([true, true, true])
  expect([0, 199, 1601].map((v) => g.hostSizeSane('col', v))).toEqual([false, false, false])
  // a short window: a quarter of 600 is 150
  const s = page('', {}, [1600, 600])
  expect([s.hostSizeSane('bar', 80), s.hostSizeSane('bar', 160)]).toEqual([true, false])
})

test('hostSize hands back the fallback for nonsense and says so once', () => {
  const g = page('', {})
  expect(g.hostSize('x:a', 'bar', 60, 50)).toBe(60)
  expect(g.reports).toEqual([])
  expect(g.hostSize('x:a', 'bar', 900, 50)).toBe(50)
  expect(g.reports).toHaveLength(1)
  expect(g.reports[0][0]).toBe('host-size:x:a')
  expect(g.reports[0][1]).toContain('900px')
  expect(g.reports[0][1]).toContain('1600x900')
})

test('kick top bar: only the page wrapper matches (no bar drawn): the 60px fallback, with one line', () => {
  const g = page('<div id="wrap" class="navbar-space"></div>', { wrap: { top: 0, height: 900 } })
  g.updateKickTopNavHeight()
  expect(g.hostTopBarBottom('nav, [class*="navbar"]')).toBe(0)
  expect(g.v('--hs-kick-topnav-h')).toBe('') // never written: the stylesheet's own 60px applies
  expect(g.reports.length).toBeGreaterThan(0)
  expect(g.reports[0][0]).toStartWith('host-size:top-bar')
})

test("a pop-out has no host bar to read: kick's page wrapper in a 400x600 window says nothing", () => {
  const html = '<div id="wrap" class="navbar-space"></div>'
  const box = { wrap: { top: 0, height: 600 } }
  const pop = page(html, box, [400, 600], 'hs-popout')
  expect(pop.hostTopBarBottom('nav, [class*="navbar"]')).toBe(0)
  expect(pop.reports).toEqual([])
  // the same page outside a pop-out is still the drift this line exists for
  const docked = page(html, box, [400, 600])
  expect(docked.hostTopBarBottom('nav, [class*="navbar"]')).toBe(0)
  expect(docked.reports).toHaveLength(1)
})

test("a bar slid up out of the window is away, not a wrong size: youtube's masthead at -5px says nothing", () => {
  const away = page('<div id="m"></div>', { m: { top: -60, height: 55 } })
  expect(away.hostTopBarBottom('#m')).toBe(0)
  expect(away.reports).toEqual([])
  const shown = page('<div id="m"></div>', { m: { top: 0, height: 56 } })
  expect(shown.hostTopBarBottom('#m')).toBe(56)
})

test('kick top bar: a bar that ends past a quarter of the window is not one, one inside is', () => {
  const tall = page('<nav id="n"></nav>', { n: { top: 0, height: 450 } })
  expect(tall.hostTopBarBottom('nav')).toBe(0)
  const ok = page('<header id="n"></header>', { n: { top: 0, height: 80 } })
  expect(ok.hostTopBarBottom('header')).toBe(80)
  expect(ok.reports).toEqual([])
})

test("kick's sidebar: a 900px 'sidebar' is nonsense, 256px is the sidebar, and none is none", () => {
  const nonsense = page('<div id="sidebar-wrapper"></div>', { 'sidebar-wrapper': { top: 0, height: 900, width: 900 } })
  expect(nonsense.getKickSidebarWidth()).toBe(0)
  expect(nonsense.reports[0][0]).toBe('host-size:kick:sidebar')
  const real = page('<div id="sidebar-wrapper"></div>', { 'sidebar-wrapper': { top: 0, height: 900, width: 256 } })
  expect(real.getKickSidebarWidth()).toBe(256)
  expect(page('', {}).getKickSidebarWidth()).toBe(0)
})

test("twitch's side rail and top bar: nonsense falls back to the constants, real values stand", () => {
  const bad = page('<div id="r" class="side-nav"></div><div id="b" class="top-nav"></div>', {
    r: { top: 0, height: 900, width: 900 },
    b: { top: 0, height: 400 },
  })
  bad.updateTwitchSideNavWidth()
  bad.updateTwitchTopNavHeight()
  expect(bad.v('--hs-twitch-sidenav-w')).toBe('') // the constant (50) equals what was already held: nothing pushed
  expect(bad.v('--hs-twitch-topnav-h')).toBe('')
  expect(bad.reports.map((r) => r[0]).sort()).toEqual(['host-size:twitch:side-nav', 'host-size:twitch:top-nav'])
  const good = page('<div id="r" class="side-nav"></div><div id="b" class="top-nav"></div>', {
    r: { top: 0, height: 900, width: 240 },
    b: { top: 0, height: 80 },
  })
  good.updateTwitchSideNavWidth()
  good.updateTwitchTopNavHeight()
  expect(good.v('--hs-twitch-sidenav-w')).toBe('240px')
  expect(good.v('--hs-twitch-topnav-h')).toBe('80px')
  expect(good.reports).toEqual([])
})

test("the main column and youtube's masthead go through the same helper", () => {
  expect(POS).toContain("hostSize('kick:main', 'col',")
  expect(POS).toContain("'yt:masthead',")
  // the one place the 'ends in the top half' rule lived is the bar range now
  expect(fn(POS, 'hostTopBar')).not.toContain('innerHeight / 2')
})
