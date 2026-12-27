/**
 * A reader who had scrolled to the top (older rows loaded, the render window pinned to the newest row
 * they had) was let go of by a render that saw the list at its tail before the scroll handler did (a tab
 * behind another runs no rAF, no scroll events). resumeFollow() cleared the pause and left the pin, so
 * every later full render cut the lines after the moment of the pause and the pane sat there, 1500 rows
 * deep, until a reload ("switch back to the tab and chat is rolled back to something from the past").
 * Real code: resumeFollow, renderAsOf, resetScrollback, newestOrdOnScreen, carved from the source.
 */
import { expect, test } from 'bun:test'
import { ordOf } from '../src/lib/utils.js'
import { mainSource } from './main-src.js'

const SRC = mainSource()
const between = (a, b) => {
  const s = SRC.indexOf(a)
  const e = SRC.indexOf(b, s)
  if (s === -1 || e === -1) throw new Error(`marker not found: ${s === -1 ? a : b}`)
  return SRC.slice(s, e)
}
const STATE = between('let _scrollbackWindow = 0', '/** The newest ord among the rows on screen')
const SPAN = between('/** The newest ord among the rows on screen', 'function isLateLiveLine')
const RESUME = between('function resumeFollow() {', '/** A pause the list is no longer in')

function reader({ paused, window, asOf }) {
  const scope = {
    ordOf,
    isScrolledUp: paused,
    hoverHeld: true,
    newMessageCount: 7,
    currentTab: 'room',
    _paneKept: null,
    _paneBack: null,
    document: { getElementById: () => ({ style: {} }) },
  }
  const api = new Function(
    'scope',
    `with (scope) {
      ${STATE}
      ${SPAN}
      ${RESUME}
      _scrollbackWindow = ${window}
      _scrollbackAsOf = ${asOf}
      return {
        resumeFollow, renderAsOf,
        pin: () => ({ window: _scrollbackWindow, asOf: _scrollbackAsOf }),
      }
    }`,
  )(scope)
  return { ...api, scope }
}

const pane = (ords) => ({ children: ords.map((o) => ({ _hsMsg: { ord: o } })) })

test('letting go of a pause drops the older rows and the pinned window with it', () => {
  const r = reader({ paused: true, window: 500, asOf: 900 })
  r.resumeFollow()
  expect(r.pin()).toEqual({ window: 0, asOf: null })
  expect(r.scope.isScrolledUp).toBe(false)
  expect(r.scope.newMessageCount).toBe(0)
})

test('after the resume the next render reads the live tail, not the moment the reader paused', () => {
  const r = reader({ paused: true, window: 500, asOf: 900 })
  expect(r.renderAsOf(pane([402, 900]))).toBe(900) // paused with older rows loaded: the pin holds
  r.resumeFollow()
  expect(r.renderAsOf(pane([402, 900]))).toBe(null) // following: nothing is cut
})

test('a reader at the tail never has a pin, whatever left one behind', () => {
  const r = reader({ paused: false, window: 500, asOf: 900 })
  expect(r.renderAsOf(pane([402, 900]))).toBe(null)
})

test('a paused reader with no older rows loaded still ends at the newest row they have', () => {
  const r = reader({ paused: true, window: 0, asOf: null })
  expect(r.renderAsOf(pane([100, 400]))).toBe(400)
})
