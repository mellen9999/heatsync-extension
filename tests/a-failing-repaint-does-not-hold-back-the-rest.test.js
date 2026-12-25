/**
 * One chatter's failing repaint must not leave the other chatters in the same batch unpainted.
 *
 * Found on live twitch (ext 1.7.221): a chatter's name showed no paint and the viewer's own name stayed
 * on its first colour until he switched tabs. The paint answer had landed (the cache held it, so a
 * rebuilt row drew it); the rows already on screen were never touched. flushHsPaintBatch fills the
 * cache and then repaints the rows in place, uid after uid, and nothing caught a throw: the first
 * uid or row that failed ended the pass, and every uid after it in the batch kept its unpainted row.
 * The same pass ran after the colour, plus and badge steps, which could end the flush before the
 * paints were cached at all.
 *
 * The paint is the real payload shape the server sends (a v2 scene paint on one solid stop).
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { CONTRAST_EPS, UNDERLAY_NAME_MIN_LUM } from '../src/lib/paint-core.js'
import * as PS from '../src/lib/paint-spec.js'
import { escapeHtml } from '../src/lib/utils.js'

const SPEC = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', 'hs-paint-diorama-solid-amber.json'), 'utf8'))
const COSMETICS = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'cosmetics.js'), 'utf8')

function sliceFn(src, name) {
  const s = src.indexOf(`function ${name}(`)
  if (s === -1) throw new Error(`function not found: ${name}`)
  return src.slice(s, src.indexOf('\n}\n', s) + 3)
}

let P
let doc

// every global this file sets, put back as it was (absent stays absent): a leaked document or a key left
// holding undefined changes what other files see when the suite runs in one process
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

function row(uid, name) {
  const div = doc.createElement('div')
  div.className = 'hs-mc-msg'
  div.dataset.uid = uid
  const a = doc.createElement('a')
  a.className = 'hs-mc-user'
  a.style.color = '#8844ff'
  a.textContent = name
  div.appendChild(a)
  return { div, a }
}

describe('updateHsPaintsInPlace', () => {
  function setup() {
    const msgs = doc.createElement('div')
    msgs.id = 'hs-mc-messages'
    doc.body.appendChild(msgs)
    const first = row('u-first', 'first')
    const second = row('u-second', 'second')
    msgs.append(first.div, second.div)
    const index = new Map([
      ['u-first', new Set([first.div])],
      ['u-second', new Set([second.div])],
    ])
    const fail = { uid: null }
    const apply = (el, uid) => {
      if (uid === fail.uid) throw new Error('boom')
      return P.applyHsPaintToElement(el, uid)
    }
    const fn = new Function(
      'document',
      'CSS',
      '_uidIndex',
      '_mentionIndex',
      'hsNameSweep',
      'getHsPaintClass',
      'getHsPaintSpec',
      'clearHsPaintFromElement',
      'applyHsPaintToElement',
      'hasResolvedHsPaint',
      'pinAfterInPlaceUpdate',
      'hsGuard',
      `${sliceFn(COSMETICS, 'updateHsPaintsInPlace')}\n${sliceFn(COSMETICS, '_repaintHsPaintUid')}\nreturn updateHsPaintsInPlace`,
    )(
      doc,
      { escape: (s) => s },
      index,
      new Map(),
      () => {},
      P.getHsPaintClass,
      P.getHsPaintSpec,
      P.clearHsPaintFromElement,
      apply,
      P.hasResolvedHsPaint,
      () => {},
      P.hsGuard,
    )
    return { fn, first, second, fail }
  }

  test('a uid whose repaint throws does not leave the next uid unpainted', () => {
    P.setHsPaintEntry('u-first', SPEC)
    P.setHsPaintEntry('u-second', SPEC)
    const { fn, first, second, fail } = setup()
    fail.uid = 'u-first'
    expect(() => fn(['u-first', 'u-second'])).not.toThrow()
    expect(second.a.className).toContain('hsp-')
    expect(first.a.className).not.toContain('hsp-')
  })

  test('both painted when nothing throws', () => {
    P.setHsPaintEntry('u-first', SPEC)
    P.setHsPaintEntry('u-second', SPEC)
    const { fn, first, second } = setup()
    fn(['u-first', 'u-second'])
    expect(first.a.className).toContain('hsp-')
    expect(second.a.className).toContain('hsp-')
  })
})

describe('flushHsPaintBatch', () => {
  test('a failing plus or badge step does not stop the paints being cached and drawn', async () => {
    setGlobal('hsBadgeCache', new Map())
    setGlobal('setHsBadgeEntry', () => {})
    setGlobal('safeSendMessage', async () => ({
      paints: { 'u-flush': SPEC },
      colors: {},
      plus: { 'u-flush': '2026-08-13T01:58:02.000Z' },
      badges: {},
    }))
    setGlobal('applyHsPlusTenureToVisible', () => {
      throw new Error('plus step failed')
    })
    const drawn = []
    setGlobal('updateHsPaintsInPlace', (ids) => drawn.push(...ids))
    P.queuePaintLookup('u-flush')
    await P._flushHsPaintBatchForTests()
    expect(P.hasResolvedHsPaint('u-flush')).toBe(true)
    expect(drawn).toEqual(['u-flush'])
  })
})
