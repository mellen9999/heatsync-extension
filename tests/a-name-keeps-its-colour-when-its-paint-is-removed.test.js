/**
 * A chatter deletes their heatsync paint; the open chat drops it live (cosmetic:changed). The name
 * must go back to the colour the platform gave it, at once. A painted row carries no `color` (it
 * would beat the paint class), only the row's colour as --hs-name-c, and the clear used to remove
 * that too: the link was left with no colour at all and drew in the browser's own link colour
 * (purple once visited) instead of the chatter's twitch colour.
 *
 * Runs the real paint render (hsPaintRender), the real in-place apply and the real in-place clear
 * over a happy-dom row, with the paints cache of paints.js.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { CONTRAST_EPS, UNDERLAY_NAME_MIN_LUM } from '../src/lib/paint-core.js'
import * as PS from '../src/lib/paint-spec.js'
import { escapeHtml } from '../src/lib/utils.js'

const SPEC = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', 'hs-paint-diorama-solid-amber.json'), 'utf8'))
const UID = '37005319'

let P
let doc
const saved = new Map()
const setGlobal = (k, v) => {
  if (!saved.has(k)) saved.set(k, Object.hasOwn(globalThis, k) ? { v: globalThis[k] } : null)
  globalThis[k] = v
}

beforeEach(async () => {
  const win = new Window()
  doc = win.document
  for (const [k, v] of Object.entries({
    document: doc,
    window: win,
    escapeHtml,
    UNDERLAY_NAME_MIN_LUM,
    CONTRAST_EPS,
    compilePaintCss: PS.compilePaintCss,
    hashPaintSpec: PS.hashPaintSpec,
    paintNeedsSpans: PS.paintNeedsSpans,
    paintMarkupMode: PS.paintMarkupMode,
    paintNameHtmlFor: PS.paintNameHtmlFor,
    NAME_BOX_CLASS: PS.NAME_BOX_CLASS,
    paintPhaseNow: PS.paintPhaseNow,
    cleanup: { setTimeout: () => 0, setPageTimeout: () => 0, raf: () => 0 },
    log: () => {},
  }))
    setGlobal(k, v)
  P = await import('../src/multichat/paints.js')
})
afterEach(() => {
  for (const [k, was] of saved) {
    if (was) globalThis[k] = was.v
    else delete globalThis[k]
  }
  saved.clear()
})

// the row as buildMessageDiv draws a painted sender: no `color`, the row's colour rides --hs-name-c
function paintedRow(colour) {
  const hs = P.hsPaintRender(UID, 'mellen9999')
  const div = doc.createElement('div')
  div.innerHTML = `<a class="hs-mc-user ${hs.cls}" ${hs.splitAttr} style="--hsp-t:0s;${P.hsNameColourDecl(colour)}">${hs.html}</a>`
  return div.firstElementChild
}

describe('a name whose paint was removed', () => {
  test('a painted row goes back to its twitch colour', () => {
    P.setHsPaintEntry(UID, SPEC)
    const a = paintedRow('#ff8700')
    expect(a.className).toContain('hsp-')
    P.clearHsPaintFromElement(a)
    expect(a.className).not.toContain('hsp-')
    expect(a.style.color).toBe('#ff8700')
  })

  test('a plain row painted in place, then cleared, keeps its colour too', () => {
    P.setHsPaintEntry(UID, SPEC)
    const a = doc.createElement('a')
    a.className = 'hs-mc-user'
    a.style.color = '#ff8700'
    a.textContent = 'mellen9999'
    P.applyHsPaintToElement(a, UID)
    expect(a.className).toContain('hsp-')
    P.clearHsPaintFromElement(a)
    expect(a.className).not.toContain('hsp-')
    expect(a.style.color).toBe('#ff8700')
  })

  test('a name we never painted is left alone', () => {
    const a = doc.createElement('a')
    a.className = 'hs-mc-user'
    a.style.color = '#ff8700'
    P.clearHsPaintFromElement(a)
    expect(a.style.color).toBe('#ff8700')
  })
})
