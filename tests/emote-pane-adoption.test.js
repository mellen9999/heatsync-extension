/**
 * Every copy of an animated emote in the pane lands on the shared clock — however its row got there.
 *
 * The bug (2026-11-28, nl_kripp, `IHaveAHotdog`): copies played out of step. The shared clock is the
 * sprite (emote-sprite.js), and a row only gets one when the idle gate (emotes.js) is asked about it.
 * The gate was asked on exactly two occasions: a `scroll` event anywhere, and the animation setting
 * turning back on. Rows reach the pane from a dozen call sites and the in-place reprocess rewrites a
 * live row's text, and none of those scrolls anything, so:
 *
 *   - a pane that does not overflow (a quiet channel, a fresh tab) never discovered a row at all:
 *     24 copies on screen, 0 sprites, for as long as nothing scrolled (measured in the built
 *     extension, real hotdog bytes: one scroll event flipped all 24 in one frame);
 *   - an already-gated row whose emotes were rebuilt in place (a sender's set arriving, the room's set
 *     changing) kept the new <img>s raw: the row is in the observer already and the observer only
 *     speaks when visibility CHANGES.
 *
 * A raw <img> runs on the browser's own clock, a sprite on the wall clock, so the two kinds beside
 * each other are out of step. The pane is now what is watched, so adoption follows the DOM, not
 * a scroll: these cases never scroll.
 *
 * Real source (emote-sprite-rig.js); only the decoder, the observers' delivery and the clock are faked.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { ANIM, makeRig } from './emote-sprite-rig.js'

let rig
let pane

beforeEach(() => {
  rig = makeRig()
  pane = rig.pane()
})
afterEach(() => rig.reset())

/** Let the sweep, the observer's first word and the strip build all run. */
async function settle() {
  for (let i = 0; i < 4; i++) await rig.flush()
}

const spritesIn = (...es) => es.map((e) => rig.spriteOf(e.wrap))
const stripOf = (wrap) => wrap.querySelector('.hs-sprite > i').style.backgroundImage
const sameClock = (...es) => {
  const delays = new Set(es.map((e) => rig.delayOf(e.wrap)))
  const strips = new Set(es.map((e) => stripOf(e.wrap)))
  return delays.size === 1 && strips.size === 1
}

describe('rows that arrive without a scroll', () => {
  test('three copies appended to a pane that never scrolls all play the one strip', async () => {
    const copies = [rig.emote(ANIM, { into: pane }), rig.emote(ANIM, { into: pane }), rig.emote(ANIM, { into: pane })]
    await settle()
    for (const s of spritesIn(...copies)) expect(s).toBeTruthy()
    expect(sameClock(...copies)).toBe(true)
    expect(rig.s.decodeCalls).toHaveLength(1)
  })

  test('a copy that lands later takes its phase from the wall clock, not from when it landed', async () => {
    const real = Date.now
    try {
      Date.now = () => 1_000_050
      const first = rig.emote(ANIM, { into: pane })
      await settle()
      Date.now = () => 1_000_170
      rig.s.frame = 5000
      const late = rig.emote(ANIM, { into: pane })
      await settle()
      expect(rig.spriteOf(late.wrap)).toBeTruthy()
      expect(stripOf(late.wrap)).toBe(stripOf(first.wrap))
      const period = Number.parseFloat(late.wrap.querySelector('.hs-sprite > i').style.getPropertyValue('--hs-sp-dur'))
      expect(rig.delayOf(late.wrap)).toBe(`${-(1_000_170 % period)}ms`)
    } finally {
      Date.now = real
    }
  })

  test('a redraw (the pane emptied and refilled) puts every copy back on the strip', async () => {
    const a = rig.emote(ANIM, { into: pane })
    await settle()
    expect(rig.spriteOf(a.wrap)).toBeTruthy()
    pane.textContent = ''
    const again = [rig.emote(ANIM, { into: pane }), rig.emote(ANIM, { into: pane })]
    await settle()
    for (const s of spritesIn(...again)) expect(s).toBeTruthy()
    expect(sameClock(...again)).toBe(true)
  })

  test('a row appended off screen stays on the still the gate parks it on', async () => {
    const e = rig.emote(ANIM, { into: pane })
    rig.s.offscreen.add(e.row)
    await settle()
    expect(rig.spriteOf(e.wrap)).toBeNull()
    expect(e.img.getAttribute('src')).toContain('_static')
  })
})

describe('emotes rebuilt inside a row the gate already holds', () => {
  /** What reprocessEmoteTextInPlace does: the row stays, its text span is rewritten. */
  function rewriteInPlace(e) {
    const wrap = e.wrap
    const fresh = wrap.cloneNode(true)
    fresh.querySelector('.hs-sprite')?.remove()
    fresh.classList.remove('hs-sprite-on')
    wrap.replaceWith(fresh)
    return { row: e.row, wrap: fresh, img: fresh.querySelector('img') }
  }

  test('the rebuilt <img> is put back under the gate, on the same strip as its neighbour', async () => {
    const stay = rig.emote(ANIM, { into: pane })
    const swapped = rig.emote(ANIM, { into: pane })
    await settle()
    expect(rig.spriteOf(swapped.wrap)).toBeTruthy()
    const again = rewriteInPlace(swapped)
    expect(rig.spriteOf(again.wrap)).toBeNull()
    await settle()
    expect(rig.spriteOf(again.wrap)).toBeTruthy()
    expect(sameClock(stay, again)).toBe(true)
  })

  test('a rebuilt copy in a row that is off screen goes to its still, not its animated file', async () => {
    const e = rig.emote(ANIM, { into: pane })
    await settle()
    rig.s.offscreen.add(e.row)
    const again = rewriteInPlace(e)
    again.img.setAttribute('src', ANIM)
    await settle()
    expect(rig.spriteOf(again.wrap)).toBeNull()
    expect(again.img.getAttribute('src')).toContain('_static')
  })
})

describe('the watcher leaves what is not an emote alone', () => {
  test("mounting a sprite does not wake the gate again (it adds nodes to the pane's own rows)", async () => {
    const e = rig.emote(ANIM, { into: pane })
    await settle()
    const seen = rig.s.observed.size
    expect(rig.spriteOf(e.wrap)).toBeTruthy()
    let moves = 0
    const real = rig.doc.querySelectorAll.bind(rig.doc)
    rig.doc.querySelectorAll = (sel) => {
      if (sel === '.hs-mc-msg') moves++
      return real(sel)
    }
    await settle()
    rig.doc.querySelectorAll = real
    expect(moves).toBe(0)
    expect(rig.s.observed.size).toBe(seen)
  })

  test('a row with no emote in it costs the gate nothing', async () => {
    const row = rig.doc.createElement('div')
    row.className = 'hs-mc-msg'
    row.textContent = 'just words'
    pane.appendChild(row)
    await settle()
    expect(rig.s.fetchCalls).toHaveLength(0)
  })

  test("other modes: 'hover' and 'never' never put a sprite anywhere", async () => {
    rig.gate.setMode('hover')
    const e = rig.emote(ANIM, { into: pane })
    await settle()
    expect(rig.spriteOf(e.wrap)).toBeNull()
    expect(rig.s.fetchCalls).toHaveLength(0)
  })
})
