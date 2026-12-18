/**
 * A ban or timeout line learns who did it a moment after it was drawn (the server's frame follows kick's
 * own socket). The row is found by its id in a small index of the last 50 such lines, not by walking every
 * row of the pane on each update. The index, the removal and the patch run as written.
 */
import { expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { mainSource } from './main-src.js'

const MAIN = mainSource()
const a = MAIN.indexOf('function _indexMessageDiv(div, msgKeyStr) {')
const b = MAIN.indexOf('\n// A view that takes the whole pane')
if (a < 0 || b < a) throw new Error('index region moved')
const REGION = MAIN.slice(a, b)
const HEAD = MAIN.slice(MAIN.indexOf('const _msgKeyIndex = new Set()'), a)

function rig() {
  const win = new Window()
  const document = win.document
  const pane = document.createElement('div')
  document.body.appendChild(pane)
  const api = new Function(
    `let _heldOlder = null\n${HEAD}\n${REGION}\nreturn { _indexMessageDiv, _unindexMessageDiv, _clearMessageIndices, patchModNoticeBy, size: () => _modNoticeIndex.size }`,
  )()
  const row = (id, noticeType = 'timeout_success') => {
    const div = document.createElement('div')
    div.className = 'hs-mc-msg'
    div._hsMsg = { id, noticeType }
    div.innerHTML = '<span class="hs-mc-text">baduser was timed out</span>'
    pane.appendChild(div)
    api._indexMessageDiv(div, `k-${id}`)
    return div
  }
  const text = (div) => div.querySelector('.hs-mc-text').textContent
  return { ...api, row, text, pane }
}

test('the moderator reaches the line on screen', () => {
  const r = rig()
  const x = r.row('m1')
  const y = r.row('m2', 'ban_success')
  r.patchModNoticeBy({ id: 'm1', text: 'baduser was timed out by mod' })
  expect(r.text(x)).toBe('baduser was timed out by mod')
  expect(r.text(y)).toBe('baduser was timed out')
})

test('only the last 50 ban and timeout lines are kept; the 51st takes the oldest out', () => {
  const r = rig()
  const rows = Array.from({ length: 60 }, (_, i) => r.row(`m${i}`))
  expect(r.size()).toBe(50)
  r.patchModNoticeBy({ id: 'm0', text: 'late' })
  expect(r.text(rows[0])).toBe('baduser was timed out')
  r.patchModNoticeBy({ id: 'm59', text: 'by mod' })
  expect(r.text(rows[59])).toBe('by mod')
})

test('lines that are not a ban or timeout are not kept', () => {
  const r = rig()
  r.row('c1', 'unban_success')
  r.row('c2', null)
  expect(r.size()).toBe(0)
})

test('a row that left the pane, or a pane that was cleared, is not patched', () => {
  const r = rig()
  const x = r.row('m1')
  x.remove() // gone without a word: the index still holds it, the patch skips it
  r.patchModNoticeBy({ id: 'm1', text: 'by mod' })
  expect(r.text(x)).toBe('baduser was timed out')
  const y = r.row('m2')
  expect(r.size()).toBe(2)
  r._unindexMessageDiv(y)
  expect(r.size()).toBe(1)
  r.patchModNoticeBy({ id: 'm2', text: 'by mod' })
  expect(r.text(y)).toBe('baduser was timed out')
  const z = r.row('m3')
  r._clearMessageIndices()
  expect(r.size()).toBe(0)
  r.patchModNoticeBy({ id: 'm3', text: 'by mod' })
  expect(r.text(z)).toBe('baduser was timed out')
})

test('an id nobody drew, or no frame at all, does nothing', () => {
  const r = rig()
  r.row('m1')
  expect(() => r.patchModNoticeBy({ id: 'nope', text: 'x' })).not.toThrow()
  expect(() => r.patchModNoticeBy(undefined)).not.toThrow()
})
