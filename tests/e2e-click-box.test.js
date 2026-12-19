/**
 * A known "click timed out" is forgiven only beside a panel that was a usable box
 * (scripts/e2e/click-box.ts, known.ts needsPanel). The click is wrapped once on the driver's Frame;
 * here it runs on a fake one.
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { forgetClick, lastClick, panelState, RECORD_MS, watchClicks } from '../scripts/e2e/click-box.ts'

const FINE = { mounted: true, inView: true, box: [1260, 80, 340, 820] }
// 12-17: 340 wide, 0 tall, its top at the window's bottom edge
const DEAD = { mounted: true, inView: false, box: [1260, 900, 340, 0] }

/** a fake Frame: `reads` are the boxes the page answers with, one per read; `click` throws the given message or lands */
function frame(reads, clickFails) {
  const reading = [...reads]
  class Frame {
    async click() {
      if (clickFails) throw new Error(clickFails)
      return 'landed'
    }
  }
  const proto = Frame.prototype
  let at = 1000
  watchClicks(
    proto,
    async () => reading.shift() ?? null,
    () => 's18 the composer on kick: x',
    () => at,
  )
  return { f: new Frame(), proto, tick: (ms) => (at += ms) }
}

beforeEach(forgetClick)

describe('what a click leaves behind', () => {
  test('a click that lands passes through and leaves nothing', async () => {
    const { f } = frame([FINE, FINE], null)
    expect(await f.click('#hs-mc-input')).toBe('landed')
    expect(lastClick()).toBeNull()
  })

  test('a click that timed out remembers the box before and after, and rethrows', async () => {
    const { f } = frame([FINE, DEAD], 'click: Timeout 5000ms exceeded.')
    await expect(f.click('#hs-mc-input')).rejects.toThrow('Timeout 5000ms')
    const r = lastClick()
    expect(r.before).toEqual(FINE)
    expect(r.after).toEqual(DEAD)
    expect(r.scenario).toBe('s18 the composer on kick: x')
  })

  test('a click that failed for another reason is not a timeout and is not recorded', async () => {
    const { f } = frame([FINE, FINE], 'Element is not an <input>')
    await expect(f.click('x')).rejects.toThrow()
    expect(lastClick()).toBeNull()
  })

  test('the driver is wrapped once, however many times a page asks', async () => {
    class Frame {
      async click() {
        return 'landed'
      }
    }
    let reads = 0
    const read = async () => {
      reads++
      return FINE
    }
    watchClicks(Frame.prototype, read, () => 's', Date.now)
    watchClicks(Frame.prototype, read, () => 's', Date.now)
    await new Frame().click()
    expect(reads).toBe(1)
  })
})

describe('what the box says about the finding', () => {
  const S = 's18 the composer on kick: x'
  const rec = (before, after, at = 1000) => ({ scenario: S, at, before, after })

  test('a usable panel when the click failed: the runner was slow, forgive', () => {
    expect(panelState(rec(FINE, FINE), S, 2000)).toBe('sane')
  })

  test('12-17: a panel 0px tall is not a slow runner', () => {
    expect(panelState(rec(FINE, DEAD), S, 2000)).toBe('not')
    expect(panelState(rec(DEAD, DEAD), S, 2000)).toBe('not')
    expect(panelState(rec(FINE, { mounted: false }), S, 2000)).toBe('not')
  })

  test('a page too busy to answer the second read: the box before the click decides', () => {
    expect(panelState(rec(FINE, null), S, 2000)).toBe('sane')
    expect(panelState(rec(DEAD, null), S, 2000)).toBe('not')
  })

  test('no box at all, another scenario, or an old click: unknown, which forgives nothing', () => {
    expect(panelState(rec(null, null), S, 2000)).toBe('unknown')
    expect(panelState(null, S, 2000)).toBe('unknown')
    expect(panelState(rec(FINE, FINE), 's20 other', 2000)).toBe('unknown')
    expect(panelState(rec(FINE, FINE), S, 1000 + RECORD_MS + 1)).toBe('unknown')
  })
})

describe('a host dialog over the panel', () => {
  test('the clear hook runs before the click, handed the selector; a throw in it never stops the click', async () => {
    const order = []
    class Frame {
      async click(sel) {
        order.push(`click ${sel}`)
        return 'landed'
      }
    }
    watchClicks(
      Frame.prototype,
      async () => null,
      () => 's',
      Date.now,
      async (_f, sel) => {
        order.push(`clear ${sel}`)
        throw new Error('page gone')
      },
    )
    expect(await new Frame().click('#hs-mc-input')).toBe('landed')
    expect(order).toEqual(['clear #hs-mc-input', 'click #hs-mc-input'])
  })
  test("only the panel's own targets, and kick's ark-ui dialog is one the check sees", async () => {
    const { isPanelTarget, HOST_DIALOG_OPEN } = await import('../scripts/e2e/click-box.ts')
    expect(isPanelTarget('#hs-mc-input')).toBe(true)
    expect(isPanelTarget('.hs-mc-tab[data-tab="x"]')).toBe(true)
    expect(isPanelTarget('[data-testid="login"]')).toBe(false)
    expect(isPanelTarget(undefined)).toBe(false)
    expect(HOST_DIALOG_OPEN).toContain('[data-scope="dialog"][data-part="content"][data-state="open"]')
  })
})
