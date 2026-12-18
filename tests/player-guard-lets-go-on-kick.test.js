/**
 * The player guard hands the page's layout back when the player has collapsed. On kick it did half of it: the
 * release stripped the inline sizes from the nearest div of the <video>, not from the nodes chat-position sized
 * (#injected-channel-player and the node around it, marked data-_hs-c-kick-sized), so those kept our geometry; and
 * nothing ever ended the bail-out on a kick soft nav (only twitch's did), so the new page stayed released until
 * the page was loaded again. Runs the real disengage / resetPlayerGuard from src/multichat/player-guard.js and the
 * real letGoOfKickPlayerGuard from kick-host.js.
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
const GUARD = read('player-guard.js')
const KICK = read('kick-host.js')

let win
afterEach(() => win?.happyDOM.close())

// kick's page as chat-position leaves it: the player and its parent sized, both marked, a <video> in a div of its own
const KICK_SIZED = `
  <div id="outer" data-_hs-c-kick-sized="1" style="width: 1000px; height: 563px; max-width: 1000px; max-height: 563px; aspect-ratio: auto">
    <div id="injected-channel-player" data-_hs-c-kick-sized="1" style="width: 1000px; height: 563px; max-width: 1000px; max-height: 563px">
      <div id="vid"><video></video></div></div></div>`

function page() {
  win = new Window()
  win.document.body.innerHTML = KICK_SIZED
  const api = new Function(
    'document',
    'ResizeObserver',
    'cleanup',
    'log',
    `${GUARD}\nreturn { disengage, resetPlayerGuard, playerGuardDisengaged }`,
  )(win.document, class {}, {}, () => {})
  return api
}
const styleOf = (id) => win.document.getElementById(id).getAttribute('style') || ''

test('the release strips the sizes from the nodes chat-position sized, and unmarks them', () => {
  const g = page()
  g.disengage('player 40x40 for 1200ms')
  expect(g.playerGuardDisengaged()).toBe(true)
  for (const id of ['outer', 'injected-channel-player']) {
    expect(styleOf(id)).not.toContain('width')
    expect(styleOf(id)).not.toContain('height')
    expect(styleOf(id)).not.toContain('aspect-ratio')
    expect(win.document.getElementById(id).hasAttribute('data-_hs-c-kick-sized')).toBe(false)
  }
})

test('a kick soft nav ends the bail-out, and puts our layout back when it had let go', () => {
  const g = page()
  const calls = []
  const let_go = new Function(
    'playerGuardDisengaged',
    'resetPlayerGuard',
    'applyPlatformPositionOverrides',
    `${fn(KICK, 'letGoOfKickPlayerGuard')}\nreturn letGoOfKickPlayerGuard`,
  )(
    g.playerGuardDisengaged,
    () => {
      calls.push('reset')
      g.resetPlayerGuard()
    },
    () => calls.push('apply'),
  )
  g.disengage('collapsed')
  expect(g.playerGuardDisengaged()).toBe(true)
  let_go()
  expect(g.playerGuardDisengaged()).toBe(false)
  expect(calls).toEqual(['reset', 'apply'])
  // a nav on a page that had not let go: reset, nothing re-applied
  calls.length = 0
  let_go()
  expect(calls).toEqual(['reset'])
})

test('softKickNav calls it first thing', () => {
  expect(fn(KICK, 'softKickNav').slice(0, 300)).toContain('letGoOfKickPlayerGuard()')
})
