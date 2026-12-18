/**
 * On kick the player (#injected-channel-player) and its parent were both given the 16:9 size with !important,
 * whatever the parent was: a layout node kick put between, or the whole page column, was squeezed to a picture.
 * The parent is sized only when it is the node around the player (holds the player, none of the page, is not
 * much bigger than it); otherwise the player is sized alone and that is said once. Runs the real
 * kickPlayerWrap from src/multichat/kick-host.js.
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
const KICK = read('kick-host.js')

let win
afterEach(() => win?.happyDOM.close())

/** a page of `html` with boxes [w, h] for the nodes by id; the player is #injected-channel-player */
function page(html, boxes) {
  win = new Window()
  win.document.body.innerHTML = html
  for (const [id, [w, h]] of Object.entries(boxes))
    win.document.getElementById(id).getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: w,
      height: h,
      right: w,
      bottom: h,
    })
  const reports = []
  const wrap = new Function('document', 'hsReportOnce', `${fn(KICK, 'kickPlayerWrap')}\nreturn kickPlayerWrap`)(
    win.document,
    (key, msg) => reports.push([key, msg]),
  )
  return { wrap, reports, player: win.document.getElementById('injected-channel-player') }
}

test('the node that holds only the player is the wrapper, and is sized with it', () => {
  const g = page('<main><div id="w" class="bg-black"><div id="injected-channel-player"></div></div></main>', {
    w: [1000, 563],
    'injected-channel-player': [1000, 563],
  })
  expect(g.wrap(g.player)).toBe(win.document.getElementById('w'))
  expect(g.reports).toEqual([])
})

test('a wrapper before the player is drawn is still the wrapper', () => {
  const g = page('<main><div id="w"><div id="injected-channel-player"></div></div></main>', {
    w: [0, 0],
    'injected-channel-player': [0, 0],
  })
  expect(g.wrap(g.player)).not.toBeNull()
})

test('a parent that holds the page column is not the wrapper: the player is sized alone, once told', () => {
  const g = page(
    '<main><div id="col"><div id="injected-channel-player"></div><div id="below">title, chat</div><div id="channel-chatroom"></div></div></main>',
    { col: [1000, 1400], 'injected-channel-player': [1000, 563] },
  )
  expect(g.wrap(g.player)).toBeNull()
  expect(g.wrap(g.player)).toBeNull()
  expect(g.reports).toHaveLength(2) // the once-ness is hsReportOnce's own (diag.js, tested there)
  expect(g.reports[0][0]).toBe('kick-player-wrap')
  expect(g.reports[0][1]).toContain('holds the page')
})

test('a parent much bigger than the player is not the wrapper', () => {
  const g = page('<main><div id="col"><div id="injected-channel-player"></div></div></main>', {
    col: [1000, 1400],
    'injected-channel-player': [1000, 563],
  })
  expect(g.wrap(g.player)).toBeNull()
  expect(g.reports[0][1]).toContain('much bigger')
})

test('main and body are never the wrapper', () => {
  const m = page('<main id="m"><div id="injected-channel-player"></div></main>', {})
  expect(m.wrap(m.player)).toBeNull()
  expect(m.reports[0][1]).toContain('is the page')
  const b = page('<div id="injected-channel-player"></div>', {})
  expect(b.wrap(b.player)).toBeNull()
  expect(b.wrap(null)).toBeNull()
})

test('the sizing takes the wrapper from it', () => {
  const src = read('chat-position.js')
  expect(src).toContain('const playerWrap = kickPlayerWrap(injected)')
  expect(src).not.toContain('injected?.parentElement')
})
