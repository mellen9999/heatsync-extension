/**
 * The panel's css moves two boxes around kick's player: the player's own parent (a 6px top margin it keeps) and
 * the child of <main> that holds it (centred when chat is hidden). They were found with `main div:has(>
 * #injected-channel-player)`, a :has() whose subject is every div under <main>: each div above the chat was
 * re-asked for every row drawn (peanut, 12-30: 400ms of style a second, typing and hover behind). They are
 * marked by chat-position.js now, and the css keys on the mark. Runs the real markKickPlayerBoxes.
 */
import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const CP = read('chat-position.js')
const fn = (src, name) => {
  const s = src.indexOf(`function ${name}(`)
  return s === -1 ? '' : src.slice(s, src.indexOf('\n}\n', s) + 3)
}

let win
afterEach(() => win?.happyDOM.close())

function mark(html) {
  win = new Window()
  win.document.body.innerHTML = html
  const run = new Function('document', `${fn(CP, 'markKickPlayerBoxes')}\nreturn markKickPlayerBoxes`)(win.document)
  return { run, doc: win.document, player: win.document.getElementById('injected-channel-player') }
}

const PAGE =
  '<main><div id="col"><div id="box"><div id="injected-channel-player"></div></div></div><div id="other"></div></main>'

test('the player parent and the child of main that holds it are marked, nothing else', () => {
  const { run, doc, player } = mark(PAGE)
  run(player)
  expect([...doc.querySelectorAll('[data-hs-kick-player-box]')].map((e) => e.id)).toEqual(['box'])
  expect([...doc.querySelectorAll('[data-hs-kick-player-col]')].map((e) => e.id)).toEqual(['col'])
})

test('a player kick replaced takes the mark off the old boxes; marking twice changes nothing', () => {
  const { run, doc, player } = mark(PAGE)
  run(player)
  run(player)
  expect(doc.querySelectorAll('[data-hs-kick-player-box]').length).toBe(1)
  player.remove()
  doc.querySelector('#other').innerHTML = '<div id="box2"><div id="injected-channel-player"></div></div>'
  run(doc.getElementById('injected-channel-player'))
  expect([...doc.querySelectorAll('[data-hs-kick-player-box]')].map((e) => e.id)).toEqual(['box2'])
  expect([...doc.querySelectorAll('[data-hs-kick-player-col]')].map((e) => e.id)).toEqual(['other'])
})

test('no player (or one outside main) marks nothing and clears old marks', () => {
  const { run, doc, player } = mark(PAGE)
  run(player)
  run(null)
  expect(doc.querySelectorAll('[data-hs-kick-player-box],[data-hs-kick-player-col]').length).toBe(0)
})

test('the css keys on the marks and no :has() looks for the player', () => {
  const css = read('styles/17-platform-position.css')
  expect(css).toContain('main [data-hs-kick-player-box]')
  expect(css).toContain('main > [data-hs-kick-player-col]')
  expect(css).not.toMatch(/:has\([^)]*injected-channel-player/)
})
