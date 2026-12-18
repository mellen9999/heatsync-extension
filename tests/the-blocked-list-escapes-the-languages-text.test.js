/**
 * The blocked-users list in settings puts the language's own words into html (the heading, the empty line,
 * the unblock label, its tooltip). Shipped words are not hostile, but a string with a quote or a bracket in a
 * translation must not break the markup or the attribute it sits in. The function runs as written, with the
 * real escapeHtml, and a language whose every string is a quote and a tag.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const read = (...p) => readFileSync(join(import.meta.dir, '..', ...p), 'utf8')
const UI = read('src', 'multichat', 'settings-ui.js')
const UTIL = read('src', 'lib', 'utils.js')
const fn = (src, name) => {
  const s = src.indexOf(`function ${name}(`)
  if (s < 0) throw new Error(`${name} moved`)
  return src.slice(s, src.indexOf('\n}\n', s) + 3)
}
const EVIL = '"><img src=x onerror=boom()>'

function render(blocked) {
  const win = new Window()
  const api = new Function(
    't',
    'blockedUsers',
    'hsXButtonHtml',
    `${fn(UTIL, 'escapeHtml')}\n${fn(UI, '_renderBlockedGroup')}\nreturn _renderBlockedGroup`,
  )(
    () => EVIL,
    new Set(blocked),
    (cls, label, attrs) => `<button class="${cls}" aria-label="${label}" ${attrs}></button>`,
  )
  win.document.body.innerHTML = api()
  return win.document
}

test('a translation with a quote and a tag stays text in every place the list uses it', () => {
  const doc = render(['twitch:bob'])
  expect(doc.querySelector('img')).toBeNull()
  const btn = doc.querySelector('button')
  expect(btn.getAttribute('title')).toBe(EVIL)
  expect(btn.getAttribute('aria-label')).toBe(EVIL)
  expect(doc.querySelector('.hs-mc-settings-group-title').textContent).toBe(EVIL)
})

test('the empty line too', () => {
  const doc = render([])
  expect(doc.querySelector('img')).toBeNull()
  expect(doc.querySelector('.hs-mc-setting-note').textContent).toBe(EVIL)
})
