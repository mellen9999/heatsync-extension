/**
 * Kick keeps the pages it navigated away from in the page, hidden (an inline display:none on the copy's root).
 * Theatre was read from the first [data-theatre="true"] anywhere: a hidden copy left in theatre would hold the
 * page on screen in theatre for good (panel insets and the theatre rules on a normal page, the bar's height
 * forced to 0). It is read from the shown page now, by the guard the chatroom and the player reads use.
 * Runs the real kickTheatreOn from src/multichat/kick-host.js; detectTheatreMode calls it.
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
function page(html) {
  win = new Window()
  win.document.body.innerHTML = html
  return new Function('document', `${fn(KICK, 'kickPageHidden')}\n${fn(KICK, 'kickTheatreOn')}\nreturn kickTheatreOn`)(
    win.document,
  )
}
const HIDDEN = 'style="display: none !important;"'

test('a hidden old page that was left in theatre does not hold the page on screen in theatre', () => {
  const on = page(`<div ${HIDDEN}><div data-theatre="true"></div></div><div><div data-theatre="false"></div></div>`)
  expect(on()).toBe(false)
})

test('the page on screen in theatre is theatre, whatever sits hidden beside it', () => {
  expect(
    page(`<div ${HIDDEN}><div data-theatre="false"></div></div><div><div data-theatre="true"></div></div>`)(),
  ).toBe(true)
  expect(page('<div><div data-theatre="true"></div></div>')()).toBe(true)
})

test('no flag, or a flag that is not "true", is not theatre', () => {
  expect(page('<div></div>')()).toBe(false)
  expect(page('<div data-theatre="false"></div>')()).toBe(false)
})

test('a flag on the hidden node itself is skipped too', () => {
  expect(page(`<div data-theatre="true" ${HIDDEN}></div>`)()).toBe(false)
})

test('detectTheatreMode reads kick through it', () => {
  const body = fn(read('chat-position.js'), 'detectTheatreMode')
  expect(body).toContain('next = kickTheatreOn()')
  expect(body).not.toContain('querySelector(\'[data-theatre="true"]\')')
})
