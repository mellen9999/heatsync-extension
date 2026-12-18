/**
 * With chat docked, the player is sized into what is left below the host's fixed top bar. Kick
 * keeps a zero-size twin of its bar ahead of the real one, and youtube's bar was never counted:
 * both players came out a bar too tall, the bottom 56-60px (the controls) under a bottom-docked
 * panel (s7 docked, 11-16). Runs the real hostTopBarBottom from src/multichat/chat-position.js.
 */
import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'chat-position.js'), 'utf8')
const fn = (name) => {
  const s = SRC.indexOf(`function ${name}(`)
  return SRC.slice(s, SRC.indexOf('\n}\n', s) + 3)
}
const BODY = `${fn('hostSizeSane')}\n${fn('hostSize')}\n${fn('hostTopBar')}\n${fn('hostTopBarBottom')}`

let win
afterEach(() => win?.happyDOM.close())

/** Elements with the boxes the browser would give them (happy-dom does no layout). */
function page(html, boxes) {
  win = new Window()
  win.document.body.innerHTML = html
  for (const [id, r] of Object.entries(boxes))
    win.document.getElementById(id).getBoundingClientRect = () => ({ ...r, bottom: r.top + r.height })
  return new Function(
    'document',
    'innerHeight',
    'innerWidth',
    'getComputedStyle',
    'hsReportOnce',
    'hsQueryAll',
    `let theatreMode = false\n${BODY}\nreturn hostTopBarBottom`,
  )(
    win.document,
    900,
    1600,
    (e) => e.style,
    () => {},
    (_n, sel) => win.document.querySelectorAll(sel),
  )
}

test('kick: the drawn bar counts, not the zero-size twin ahead of it', () => {
  const bar = page('<nav id="twin"></nav><nav id="real"></nav><div id="z" class="sticky z-navbar"></div>', {
    twin: { top: 0, height: 0 },
    real: { top: 0, height: 60 },
    z: { top: 0, height: 0 },
  })
  expect(bar('nav, [class*="navbar"]')).toBe(60)
})

test('youtube: the masthead holds the first 56px', () => {
  const bar = page('<div id="masthead-container"></div>', { 'masthead-container': { top: 0, height: 56 } })
  expect(bar('#masthead-container')).toBe(56)
})

test('a bar that is hidden (fullscreen) or not at the top takes no room', () => {
  const bar = page('<div id="masthead-container"></div><nav id="low"></nav>', {
    'masthead-container': { top: 0, height: 0 },
    low: { top: 400, height: 48 },
  })
  expect(bar('#masthead-container')).toBe(0)
  expect(bar('nav')).toBe(0)
})

// kick theatre mode (any dock): the page's own wrapper, a full-height flex box whose class list
// carries "navbar" (a utility class naming the offset it keeps for the bar), sits at top 0 and is
// the whole window tall. Read as the top bar it said "900px of bar", the player was sized into the
// 200px floor and came out 356x200 in the corner, the rest of the page black (live kick, 12-13).
test('a box that fills the window is not the top bar, whatever its class says', () => {
  const bar = page(
    '<div id="wrap" class="flex w-xvw lg:overflow-hidden pt-(--content-offset) navbar-space"></div><nav id="rail"></nav>',
    {
      wrap: { top: 0, height: 900 },
      rail: { top: 0, height: 900 },
    },
  )
  expect(bar('nav, [class*="navbar"]')).toBe(0)
})

test('the bar still counts when a full-height box sits ahead of it', () => {
  const bar = page('<nav id="rail"></nav><nav id="real"></nav>', {
    rail: { top: 0, height: 900 },
    real: { top: 0, height: 60 },
  })
  expect(bar('nav, [class*="navbar"]')).toBe(60)
})

test('kick theatre: its bar is gone, so no 60px is held back for it', () => {
  const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'chat-position.js'), 'utf8')
  expect(src).toContain(
    "const navH = theatreMode ? 0 : hostTopBarBottom('nav, [class*=\"navbar\"]', 'kick:top-bar') || 60",
  )
})

test('a layer no click lands on, or a hidden one, is not the bar: the bar under it counts', () => {
  const bar = page(
    '<div id="blur" class="z-navbar" style="pointer-events:none"></div><div id="gone" class="navbar" style="visibility:hidden"></div><header id="real" class="h-(--navbar-height)"></header>',
    { blur: { top: 0, height: 116 }, gone: { top: 0, height: 40 }, real: { top: 0, height: 80 } },
  )
  expect(bar('nav, [class*="navbar"]')).toBe(80)
})
