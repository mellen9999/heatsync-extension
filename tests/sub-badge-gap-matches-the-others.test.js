/**
 * The heatsync sub badge sat 1px wider than every other badge on each side (margin 0 3px 0 1px against a plain
 * 2px right margin): measured in chromium on an overlay row, twitch/7tv/ffz badges 2px apart, the gap into the
 * heatsync badge 3px and out of it 3px. Every badge now leaves the same gap: the one the row's other badge
 * images and the sub flair leave. The gap is the left neighbour's right margin plus the next one's left margin
 * (the row markup has no spaces between badges), read from the real stylesheet and the real badge element.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { plusTenureMonths, SUB_BADGE_MOVING_FROM, subBadgeTier } from '../src/lib/plus-tenure.js'
import { subBadgeHtml } from '../src/lib/sub-badge.js'
import { t } from './en-t.js'

const CSS = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'styles', '08-message-rows.css'), 'utf8')
const saved = {}
const GLOBALS = ['plusTenureMonths', 'subBadgeTier', 'SUB_BADGE_MOVING_FROM', 't', 'CONFIG', 'document']
beforeEach(() => {
  for (const k of GLOBALS) saved[k] = globalThis[k]
  Object.assign(globalThis, {
    plusTenureMonths,
    subBadgeTier,
    SUB_BADGE_MOVING_FROM,
    t,
    CONFIG: { API_URL: 'https://heatsync.org' },
  })
  globalThis.document = new Window().document
})
afterEach(() => {
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete globalThis[k]
    else globalThis[k] = saved[k]
  }
})

const px = (v) => Number.parseFloat(v || '0') || 0

describe('the sub badge leaves the same gap as the other badges', () => {
  test('into it and out of it, in px, the gap between two plain badges', () => {
    const win = new Window()
    const doc = win.document
    const since = new Date(Date.now() - 5 * 2629746000).toISOString()
    globalThis.document = doc
    const sub = subBadgeHtml(since)
    const img = (cls) => `<img class="${cls}" width="18" height="18">`
    doc.write(
      `<style>${CSS}</style><div>${img('hs-mc-badge-img')}${img('hs-mc-badge-img hs-mc-7tv-badge')}${img('hs-mc-badge-img hs-mc-ffz-badge')}${sub}${img('hs-mark-flair')}<a id="n">name</a></div>`,
    )
    const [a, b, c, flair] = [...doc.querySelectorAll('img')].filter(
      (e) => !e.parentElement.classList.contains('hs-sub-badge'),
    )
    const s = doc.querySelector('.hs-sub-badge img')
    const m = (e) => {
      const cs = win.getComputedStyle(e)
      return { l: px(cs.marginLeft), r: px(cs.marginRight) }
    }
    const plainGap = m(a).r + m(b).l
    expect(plainGap).toBe(2)
    expect(m(b).r + m(c).l).toBe(plainGap)
    expect(m(c).r + m(s).l).toBe(plainGap)
    expect(m(s).r + m(flair).l).toBe(plainGap)
    // out of the last badge to the name: the badge's own right margin, same as the plain ones
    expect(m(s).r).toBe(m(c).r)
  })
})
