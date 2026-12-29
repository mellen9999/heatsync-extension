/**
 * Zebra stripes must not flip ~1s after launch. Live appends and the
 * epoch rebuild (badge bulk-load) both recompute stripes from the previous
 * sibling — if they disagree on the first row, every row flips.
 */

import { describe, expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { mainSource } from './main-src.js'

const MAIN_SRC = mainSource()

function sliceFn(name) {
  const s = MAIN_SRC.indexOf(`function ${name}(`)
  if (s === -1) throw new Error(`function not found: ${name}`)
  return MAIN_SRC.slice(s, MAIN_SRC.indexOf('\n}\n', s) + 3)
}

const NO_ZEBRA = new Set(['stream-event', 'feed-post', 'inline-dm', 'moment', 'cmd-receipt', 'automod-hold'])
const zebraOfInsert = new Function(
  'zebraEnabled',
  '_NO_ZEBRA_TYPES',
  'firstChatterGlow',
  `${sliceFn('zebraSkipped')}; ${sliceFn('zebraOfInsert')}; return zebraOfInsert`,
)(true, NO_ZEBRA, true)
const zebraRepaint = new Function(
  'zebraEnabled',
  `${sliceFn('zebraSkipped')}; ${sliceFn('zebraRepaint')}; return zebraRepaint`,
)(true)
const zebraRepaintUp = new Function(
  'zebraEnabled',
  `${sliceFn('zebraSkipped')}; ${sliceFn('zebraRepaint')}; ${sliceFn('zebraRepaintUp')}; return zebraRepaintUp`,
)(true)
const zebraSettleMid = new Function(
  'zebraEnabled',
  `${sliceFn('zebraSkipped')}; ${sliceFn('zebraRepaint')}; ${sliceFn('zebraRepaintUp')}; ${sliceFn('zebraRowsShown')}; ${sliceFn('zebraSettleMid')}; return zebraSettleMid`,
)(true)

// minimal linked-list DOM: rows with classList + sibling pointers
function fakeList(types) {
  const els = types.map((t, i) => {
    const z = new Set(t === 'first' || t === 'mention' ? ['hs-filled'] : t === 'status' ? ['hs-mc-empty'] : [])
    return {
      id: '',
      dataset: { ...(NO_ZEBRA.has(t) ? { hsNz: '1' } : {}), ...(t === 'stream-event' ? { hsNotice: '1' } : {}) },
      classList: {
        contains: (c) => z.has(c),
        toggle: (c, on) => (on ? z.add(c) : z.delete(c)),
      },
      i,
    }
  })
  els.forEach((e, i) => {
    e.previousElementSibling = els[i - 1] || null
    e.nextElementSibling = els[i + 1] || null
  })
  return { first: els[0], els, msgsEl: { firstElementChild: els[0], lastElementChild: els[els.length - 1] } }
}

const row = (zebra) => ({ classList: { contains: (c) => c === 'hs-mc-zebra' && zebra } })

function stripe(n) {
  const rows = []
  for (let i = 0; i < n; i++) rows.push(zebraOfInsert({ type: 'chat' }, i ? row(rows[i - 1]) : null))
  return rows
}

describe('zebra parity', () => {
  test('every zebra assignment goes through zebraOfInsert', () => {
    expect(MAIN_SRC).not.toMatch(/classList\.add\('hs-mc-zebra'\)/)
    expect((MAIN_SRC.match(/stampZebra\(\w+, /g) || []).length).toBeGreaterThanOrEqual(4)
  })

  test('live append routes through zebraOfInsert', () => {
    expect(MAIN_SRC).toContain('stampZebra(div, msg, msgsEl.lastElementChild)')
  })

  test('first row is plain, then strict alternation', () => {
    expect(stripe(4)).toEqual([false, true, false, true])
  })

  test('rebuild over the same rows reproduces the same stripes', () => {
    const live = stripe(6)
    const rebuilt = live.map((_, i) => zebraOfInsert({ type: 'chat' }, i ? row(live[i - 1]) : null))
    expect(rebuilt).toEqual(live)
  })

  test('repaint fixes rows left out of phase by a mid-list insert', () => {
    const { els, msgsEl } = fakeList(['chat', 'chat', 'chat', 'chat', 'chat'])
    // out of phase: rows 2 and 3 both striped, row 4 plain after plain
    for (const i of [1, 2, 3]) els[i].classList.toggle('hs-mc-zebra', true)
    zebraRepaint(msgsEl, els[2])
    expect(els.map((e) => e.classList.contains('hs-mc-zebra'))).toEqual([false, true, false, true, false])
  })

  test('repaint keeps notice rows plain and does not count them: the next row alternates against the last counted one', () => {
    const { els, msgsEl } = fakeList(['chat', 'stream-event', 'chat', 'chat'])
    zebraRepaint(msgsEl, null)
    expect(els.map((e) => e.classList.contains('hs-mc-zebra'))).toEqual([false, false, true, false])
  })

  test('a notice row between two rows leaves the alternation as if it were not there', () => {
    const { els, msgsEl } = fakeList(['chat', 'chat', 'stream-event', 'chat', 'chat'])
    zebraRepaint(msgsEl, null)
    // chat rows alternate 0,1,0,1 whatever sits between them
    expect(els.map((e) => e.classList.contains('hs-mc-zebra'))).toEqual([false, true, false, false, true])
  })

  test('a live insert after a notice stripes off the last counted row', () => {
    const rowOf = (z) => ({
      id: '',
      dataset: {},
      classList: { contains: (c) => c === 'hs-mc-zebra' && z },
      previousElementSibling: null,
    })
    const counted = rowOf(true)
    const notice = {
      id: '',
      dataset: { hsNz: '1', hsNotice: '1' },
      classList: { contains: () => false },
      previousElementSibling: counted,
    }
    expect(zebraOfInsert({ type: 'chat' }, notice)).toBe(false) // after a striped row: plain
    counted.classList = { contains: () => false }
    expect(zebraOfInsert({ type: 'chat' }, notice)).toBe(true)
  })

  test('the youtube not-live row is not a line: a line under it alternates against the line over it', () => {
    // a plain line over the row and a striped one over it: the next line used to read the row (no stripe) and take one
    for (const above of [false, true]) {
      const line = {
        id: '',
        dataset: {},
        classList: { contains: (c) => c === 'hs-mc-zebra' && above },
        previousElementSibling: null,
      }
      const status = {
        id: '',
        dataset: { hsYtStatus: '1' },
        classList: { contains: (c) => c === 'hs-mc-empty' },
        previousElementSibling: line,
      }
      expect(zebraOfInsert({ type: 'chat' }, status)).toBe(!above)
    }
  })

  test('a status row between lines leaves the alternation as if it were not there, for every pass', () => {
    const types = ['chat', 'chat', 'chat', 'status', 'chat', 'chat', 'chat', 'chat']
    const { els, msgsEl } = fakeList(types)
    zebraRepaint(msgsEl, null)
    expect(
      els.filter((e) => !e.classList.contains('hs-mc-empty')).map((e) => e.classList.contains('hs-mc-zebra')),
    ).toEqual([false, true, false, true, false, true, false])
    expect(els[3].classList.contains('hs-mc-zebra')).toBe(false)
    // the upward pass reads the same list the same way
    const up = fakeList(types)
    zebraRepaintUp(up.msgsEl, null)
    const lines = up.els
      .filter((e) => !e.classList.contains('hs-mc-empty'))
      .map((e) => e.classList.contains('hs-mc-zebra'))
    for (let i = 1; i < lines.length; i++) expect(lines[i]).toBe(!lines[i - 1])
    expect(up.els[3].classList.contains('hs-mc-zebra')).toBe(false)
  })

  test('lines come one after another with the status row last: each reads the line over the row, never the row', () => {
    // the row sat at the bottom and every line was stamped under it: all of them took a stripe
    const rows = []
    const status = {
      id: '',
      dataset: {},
      classList: { contains: (c) => c === 'hs-mc-empty' },
      previousElementSibling: null,
    }
    for (let i = 0; i < 6; i++) {
      const prev = rows.length ? rows.at(-1) : null
      const under = { ...status, previousElementSibling: prev }
      const z = zebraOfInsert({ type: 'chat' }, under)
      rows.push({
        id: '',
        dataset: {},
        classList: { contains: (c) => c === 'hs-mc-zebra' && z },
        previousElementSibling: prev,
        z,
      })
    }
    expect(rows.map((r) => r.z)).toEqual([false, true, false, true, false, true])
  })

  test('filled rows (first message, notices) never take part: normal rows alternate among themselves', () => {
    const { els, msgsEl } = fakeList(['chat', 'first', 'chat', 'stream-event', 'chat', 'first', 'chat'])
    zebraRepaint(msgsEl, null)
    // chat rows (0,2,4,6) alternate plain/stripe/plain/stripe; filled rows stay plain
    expect(els.map((e) => e.classList.contains('hs-mc-zebra'))).toEqual([false, false, true, false, false, false, true])
  })

  test('mention / reply-to-me rows are filled rows too: they never take part in striping', () => {
    const { els, msgsEl } = fakeList(['chat', 'mention', 'chat', 'mention', 'chat', 'chat'])
    zebraRepaint(msgsEl, null)
    expect(els.map((e) => e.classList.contains('hs-mc-zebra'))).toEqual([false, false, true, false, false, true])
  })

  test('a live insert after a filled row stripes off the last normal row', () => {
    const counted = {
      id: '',
      dataset: {},
      classList: { contains: (c) => c === 'hs-mc-zebra' },
      previousElementSibling: null,
    }
    const filled = {
      id: '',
      dataset: {},
      classList: { contains: (c) => c === 'hs-filled' },
      previousElementSibling: counted,
    }
    expect(zebraOfInsert({ type: 'chat' }, filled)).toBe(false)
    expect(zebraOfInsert({ type: 'chat', isFirstMsg: true }, counted)).toBe(false)
  })

  test('the top row keeps its stripe when the window has slid', () => {
    const { els, msgsEl } = fakeList(['chat', 'chat', 'chat', 'chat'])
    // window slid: top row is striped, rows below are out of phase with it
    els[0].classList.toggle('hs-mc-zebra', true)
    els[1].classList.toggle('hs-mc-zebra', true)
    zebraRepaint(msgsEl, els[0])
    expect(els.map((e) => e.classList.contains('hs-mc-zebra'))).toEqual([true, false, true, false])
  })

  // what a removal leaves: the list with row `gone` cut out, stripes untouched
  function withRowRemoved(types, gone) {
    const { els } = fakeList(types)
    for (let i = 0; i < els.length; i++) els[i].classList.toggle('hs-mc-zebra', i % 2 === 1)
    const kept = els.filter((_, i) => i !== gone)
    kept.forEach((e, i) => {
      e.previousElementSibling = kept[i - 1] || null
      e.nextElementSibling = kept[i + 1] || null
    })
    return { kept, msgsEl: { firstElementChild: kept[0], lastElementChild: kept[kept.length - 1] }, below: kept[gone] }
  }
  const stripes = (els) => els.map((e) => e.classList.contains('hs-mc-zebra'))

  test('a row removed mid-list: the rows above realign, the newest rows keep their stripes', () => {
    const { kept, msgsEl, below } = withRowRemoved(['chat', 'chat', 'chat', 'chat', 'chat', 'chat'], 2)
    const bottomBefore = stripes(kept.slice(2))
    zebraRepaintUp(msgsEl, below)
    expect(stripes(kept.slice(2))).toEqual(bottomBefore)
    const s = stripes(kept)
    for (let i = 1; i < s.length; i++) expect(s[i]).toBe(!s[i - 1])
  })

  test('the upward pass skips notices and filled rows like the downward one', () => {
    const { kept, msgsEl, below } = withRowRemoved(
      ['chat', 'stream-event', 'chat', 'mention', 'chat', 'chat', 'chat'],
      4,
    )
    zebraRepaintUp(msgsEl, below)
    const counted = kept.filter((e) => !e.dataset.hsNotice && !e.classList.contains('hs-filled'))
    const s = stripes(counted)
    for (let i = 1; i < s.length; i++) expect(s[i]).toBe(!s[i - 1])
    expect(stripes(kept.filter((e) => !counted.includes(e)))).toEqual([false, false])
  })

  test('a removal at the very bottom anchors on the last row', () => {
    const { kept, msgsEl } = withRowRemoved(['chat', 'chat', 'chat', 'chat'], 3)
    const last = kept[kept.length - 1].classList.contains('hs-mc-zebra')
    zebraRepaintUp(msgsEl, null)
    expect(kept[kept.length - 1].classList.contains('hs-mc-zebra')).toBe(last)
    const s = stripes(kept)
    for (let i = 1; i < s.length; i++) expect(s[i]).toBe(!s[i - 1])
  })

  // what a history backfill leaves: `n` rows woven in above live row `at`, each
  // stamped off the row above it the way the render pass does before it settles
  function withRowsInserted(live, at, n) {
    const { els } = fakeList(Array(live + n).fill('chat'))
    const liveRows = els.slice(0, live)
    const added = els.slice(live)
    for (const [i, e] of liveRows.entries()) e.classList.toggle('hs-mc-zebra', i % 2 === 1)
    const list = [...liveRows.slice(0, at), ...added, ...liveRows.slice(at)]
    list.forEach((e, i) => {
      e.previousElementSibling = list[i - 1] || null
      e.nextElementSibling = list[i + 1] || null
    })
    for (const e of added) {
      const want = zebraOfInsert({ type: 'chat' }, e.previousElementSibling)
      e.classList.toggle('hs-mc-zebra', want)
    }
    return {
      list,
      tail: liveRows.slice(at),
      added,
      msgsEl: { firstElementChild: list[0], lastElementChild: list.at(-1) },
    }
  }

  test('an odd backfill woven in above the live rows: the rows on screen keep their stripes', () => {
    for (const at of [0, 2]) {
      const { list, tail, msgsEl } = withRowsInserted(6, at, 3)
      const before = stripes(tail)
      zebraRepaintUp(msgsEl, null)
      expect(stripes(tail)).toEqual(before)
      const s = stripes(list)
      for (let i = 1; i < s.length; i++) expect(s[i]).toBe(!s[i - 1])
    }
  })

  test('the downward pass a mid insert used to run flips those rows: the flicker this pins', () => {
    const { tail, added, msgsEl } = withRowsInserted(6, 0, 3)
    const before = stripes(tail)
    zebraRepaint(msgsEl, added[0])
    expect(stripes(tail)).toEqual(before.map((z) => !z))
  })

  // the list laid out 20px a row in a 200px pane scrolled so rows [first, first+10) show
  function laidOut(t, first) {
    t.list.forEach((e, i) => {
      e.getBoundingClientRect = () => ({ top: (i - first) * 20, bottom: (i - first + 1) * 20 })
    })
    t.msgsEl.getBoundingClientRect = () => ({ top: 0, bottom: 200 })
    return t
  }
  const flipped = (a, b) => a.filter((z, i) => z !== b[i]).length

  test('a late line landing just over the newest rows flips the few under it, not the screen above', () => {
    // a merged tab's kick line arriving after two newer twitch lines were drawn
    const t = laidOut(withRowsInserted(40, 38, 1), 31)
    const shown = t.list.slice(31)
    const before = stripes(shown)
    zebraSettleMid(t.msgsEl, t.added[0], t.added[0])
    expect(
      flipped(
        stripes(shown.filter((e) => !t.added.includes(e))),
        before.filter((_, i) => shown[i] !== t.added[0]),
      ),
    ).toBe(2)
    const s = stripes(t.list)
    for (let i = 1; i < s.length; i++) expect(s[i]).toBe(!s[i - 1])
  })

  test('history woven in above the screen still leaves every row on screen alone', () => {
    const t = laidOut(withRowsInserted(40, 5, 3), 33)
    const shown = t.list.slice(33)
    const before = stripes(shown)
    zebraSettleMid(t.msgsEl, t.added[0], t.added.at(-1))
    expect(stripes(shown)).toEqual(before)
    const s = stripes(t.list)
    for (let i = 1; i < s.length; i++) expect(s[i]).toBe(!s[i - 1])
  })

  test('a pane with no size (hidden tab) settles upward, the newest rows keeping their stripes', () => {
    const t = withRowsInserted(12, 10, 1)
    for (const e of t.list) e.getBoundingClientRect = () => ({ top: 0, bottom: 0 })
    t.msgsEl.getBoundingClientRect = () => ({ top: 0, bottom: 0 })
    const before = stripes(t.tail)
    zebraSettleMid(t.msgsEl, t.added[0], t.added[0])
    expect(stripes(t.tail)).toEqual(before)
  })

  test('render settles a removal upward, and a mid insert on the side that shows fewer rows', () => {
    expect(MAIN_SRC).toContain('if (zebraGap) zebraRepaintUp(msgsEl,')
    expect(MAIN_SRC).toContain('if (midTop) zebraSettleMid(msgsEl, midTop, midLow)')
    expect(MAIN_SRC).toContain('else if (zebraRebuilt) zebraRepaintUp(msgsEl, null)')
    expect(MAIN_SRC).not.toMatch(/zebraRepaint\(msgsEl, zebraFrom\)/)
  })
})

describe('zebra flicker watchdog', () => {
  const zebraFlickerTally = new Function(`${sliceFn('zebraFlickerTally')}; return zebraFlickerTally`)()

  // the real observer config domThrashCheck uses, over a real DOM; resolves with the
  // tally of the first batch of records `act` produces
  function tallyOf(rows, act, inView = () => true) {
    const win = new Window()
    const doc = win.document
    const msgsEl = doc.createElement('div')
    doc.body.appendChild(msgsEl)
    const mk = (z) => {
      const d = doc.createElement('div')
      d.className = z ? 'hs-mc-msg hs-mc-zebra' : 'hs-mc-msg'
      return d
    }
    for (let i = 0; i < rows; i++) msgsEl.appendChild(mk(i % 2 === 1))
    return new Promise((res) => {
      const obs = new win.MutationObserver((ms) => {
        obs.disconnect()
        res(zebraFlickerTally(ms, msgsEl, inView))
      })
      obs.observe(msgsEl, {
        attributes: true,
        attributeFilter: ['class'],
        attributeOldValue: true,
        subtree: true,
        childList: true,
      })
      act(msgsEl, mk)
    })
  }

  test('a backfill inserted above and restriped in the same task is not a flicker', async () => {
    const t = await tallyOf(4, (msgsEl, mk) => {
      const top = msgsEl.firstElementChild
      const added = [mk(false), mk(false), mk(false)]
      for (const a of added) msgsEl.insertBefore(a, top)
      for (const a of added) a.classList.toggle('hs-mc-zebra')
    })
    expect(t).toEqual({ flips: 0, mid: 3 })
  })

  test('rows already on screen changing stripe count as flips', async () => {
    const t = await tallyOf(4, (msgsEl) => {
      for (const r of msgsEl.children) r.classList.toggle('hs-mc-zebra')
    })
    expect(t).toEqual({ flips: 4, mid: 0 })
  })

  test('rows off screen realigning are not a flicker: only the ones showing count', async () => {
    const t = await tallyOf(
      6,
      (msgsEl) => {
        for (const r of msgsEl.children) r.classList.toggle('hs-mc-zebra')
      },
      (row) => row.parentElement.lastElementChild === row,
    )
    expect(t).toEqual({ flips: 1, mid: 0 })
  })

  test('an append at the bottom is not a mid insert', async () => {
    const t = await tallyOf(2, (msgsEl, mk) => msgsEl.appendChild(mk(false)))
    expect(t).toEqual({ flips: 0, mid: 0 })
  })
})
