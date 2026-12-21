/**
 * The sprite rung in the extension's multichat: every copy of an animated emote shows the SAME frame.
 *
 * The bug (2026-11-25, nl_kripp): two rows drew the identical 7tv `67` url and animated out of phase
 * once the reader scrolled up to them. Two <img> with one src share a timeline only while both stay
 * mounted together; the idle gate parks offscreen rows on a static file and restores them, and each
 * restore restarts that img's own clock. The site fixed this for good (animated-texture.js, a strip
 * played from the wall clock); this pins the extension's side of the same contract, ported from the
 * site's tests/client/emote-sprite.test.js:
 *
 *  - one decode per source, however many rows ask for it (the dedupe claim);
 *  - a source that cannot be a strip is refused ONCE, and the row stays exactly as it was;
 *  - the <img> underneath keeps the reserved box and the hover target;
 *  - phase comes from the wall clock, so two copies mounted at different times show the same frame;
 *  - the hold-still reasons win: the setting, a hidden tab, offscreen.
 *
 * Real source throughout (see emote-sprite-rig.js); only the browser's decoder is faked.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { ANIM, makeRig } from './emote-sprite-rig.js'

let rig

beforeEach(() => {
  rig = makeRig()
})
afterEach(() => rig.reset())

/** Put a row on screen, let its strip build, and drive it again — the real shape of a first sighting. */
async function show(e) {
  rig.swap(e.row, false)
  await rig.flush()
  rig.swap(e.row, false)
}

describe('building a strip', () => {
  test('decodes a source ONCE however many rows ask for it', async () => {
    const rows = Array.from({ length: 20 }, () => rig.emote())
    for (const e of rows) rig.swap(e.row, false)
    await rig.flush()
    // THE DEDUPE CLAIM, as a number. Twenty rows, one decode, one fetch.
    expect(rig.s.decodeCalls).toHaveLength(1)
    expect(rig.s.fetchCalls).toHaveLength(1)
  })

  test('every copy gets the same strip url — one texture, not twenty', async () => {
    const rows = Array.from({ length: 3 }, () => rig.emote())
    for (const e of rows) await show(e)
    const urls = rows.map((e) => e.wrap.querySelector('.hs-sprite > i').style.backgroundImage)
    expect(new Set(urls).size).toBe(1)
    expect(urls[0]).toContain('blob:strip-1')
  })

  test('carries the frame count and period the decoder reported', async () => {
    const e = rig.emote()
    await show(e)
    const i = e.wrap.querySelector('.hs-sprite > i')
    expect(i.style.getPropertyValue('--hs-sp-cols')).toBe('4')
    expect(i.style.getPropertyValue('--hs-sp-rows')).toBe('1')
    // 4 frames x 50_000us = 200ms
    expect(i.style.getPropertyValue('--hs-sp-dur')).toBe('200ms')
    expect(i.style.animationTimingFunction).toBe('steps(4), steps(1)')
    expect(i.className).toContain('hs-sprite-run')
  })

  test('a bttv emote is read through the heatsync proxy (its cdn sends no CORS header) and still plays', async () => {
    const url = 'https://cdn.betterttv.net/emote/54fa8f1401e468494b85b537/2x.webp'
    const rows = [rig.emote(url), rig.emote(url)]
    for (const e of rows) await show(e)
    // One read, of the proxy — never of cdn.betterttv.net, which the browser would refuse.
    expect(rig.s.fetchCalls).toEqual([`https://heatsync.org/api/emote-proxy?url=${encodeURIComponent(url)}`])
    for (const e of rows) expect(rig.spriteOf(e.wrap)).toBeTruthy()
    // The hidden img parks on bttv's own static file — no proxy request behind every visible row.
    for (const e of rows) expect(e.img.getAttribute('src')).toBe(url.replace('/2x.webp', '/static/2x.webp'))
  })

  test('an upload on cdn.heatsync.org joins the clock, read straight from the cdn (its bucket sends CORS now)', async () => {
    const url = 'https://cdn.heatsync.org/uploads/4483901d9d05dd6ef23bcf9445de32d2.webp'
    const rows = [rig.emote(url), rig.emote(url)]
    for (const e of rows) await show(e)
    // One read of the cdn itself, never through the proxy: R2 answers Access-Control-Allow-Origin: *.
    expect(rig.s.fetchCalls).toEqual([url])
    for (const e of rows) expect(rig.spriteOf(e.wrap)).toBeTruthy()
  })

  test('only the cdn host itself is trusted for that: a lookalike or another subdomain is left alone', async () => {
    for (const url of [
      'https://cdn.heatsync.org.evil.example/uploads/a.webp',
      'https://evilcdn.heatsync.org/uploads/a.webp',
      'http://cdn.heatsync.org/uploads/a.webp',
    ]) {
      const e = rig.emote(url)
      await show(e)
      expect(rig.spriteOf(e.wrap)).toBeFalsy()
    }
    expect(rig.s.fetchCalls).toEqual([])
  })

  test('a 7tv emote is never read through the proxy', async () => {
    const e = rig.emote()
    await show(e)
    expect(rig.s.fetchCalls).toEqual([ANIM])
  })

  test('a row that rendered before the strip landed switches over by itself', async () => {
    const e = rig.emote()
    rig.swap(e.row, false)
    // Nothing yet: the row shows the animated img, which is today's behaviour and correct.
    expect(rig.spriteOf(e.wrap)).toBeNull()
    expect(e.img.getAttribute('src')).toBe(ANIM)
    await rig.flush()
    expect(rig.spriteOf(e.wrap)).toBeTruthy()
  })
})

// The delay is `-(now % period)` and a CSS animation reads it once, at start. The frame on screen
// at wall-clock time T is then (T - mountedAt + mountedAt % period) % period = T % period, whenever
// it was mounted: mount time cancels out, which is the whole of the feature.
const frameAt = (delayMs, mountedAt, T, period, frames) => {
  const local = (T - mountedAt - delayMs) % period
  return Math.floor(local / (period / frames))
}
const delayMs = (str) => Number.parseFloat(str)

describe('an emote nothing says is animated, and its file does', () => {
  test('every copy stamped "?" joins one strip, off one decode, on one phase', async () => {
    const rows = Array.from({ length: 5 }, () => rig.emote(ANIM, { animated: '?' }))
    for (const e of rows) rig.swap(e.row, false)
    await rig.flush()
    for (const e of rows) rig.swap(e.row, false)
    expect(rig.s.decodeCalls).toHaveLength(1)
    expect(rig.s.fetchCalls).toHaveLength(1)
    for (const e of rows) expect(rig.spriteOf(e.wrap)).toBeTruthy()
    expect(new Set(rows.map((e) => rig.delayOf(e.wrap))).size).toBe(1)
  })

  test('the img under a proven strip is parked on the cdn static file, like any animated emote', async () => {
    const e = rig.emote(ANIM, { animated: '?' })
    await show(e)
    expect(rig.spriteOf(e.wrap)).toBeTruthy()
    expect(e.img.getAttribute('src')).toBe(ANIM.replace('/2x.webp', '/2x_static.webp'))
  })

  test('an unflagged copy that lands later joins the strip already built', async () => {
    const first = rig.emote(ANIM, { animated: '?' })
    await show(first)
    const late = rig.emote(ANIM, { animated: '?' })
    rig.swap(late.row, false)
    expect(rig.spriteOf(late.wrap)).toBeTruthy()
    expect(rig.s.decodeCalls).toHaveLength(1)
  })
})

describe('phase comes from the wall clock', () => {
  test('two mounts at different times show the same frame at the same time', async () => {
    const real = Date.now
    try {
      // Prime the strip, then mount two copies 120ms apart on different frames.
      const warm = rig.emote()
      await show(warm)
      rig.swap(warm.row, true)

      rig.s.frame = 1000
      Date.now = () => 1_000_050
      const a = rig.emote()
      rig.swap(a.row, false)
      rig.s.frame = 1016
      Date.now = () => 1_000_170
      const b = rig.emote()
      rig.swap(b.row, false)

      const da = delayMs(rig.delayOf(a.wrap))
      const db = delayMs(rig.delayOf(b.wrap))
      // period 200ms, 4 frames: the two copies were mounted at different instants...
      expect(da).not.toBe(db)
      // ...and are on the same frame at every later instant we look.
      for (const T of [1_000_400, 1_000_433, 1_000_999, 1_003_141]) {
        const fa = frameAt(da, 1_000_050, T, 200, 4)
        const fb = frameAt(db, 1_000_170, T, 200, 4)
        expect(fb).toBe(fa)
        // and it is the frame the wall clock names, not one either row invented
        expect(fa).toBe(Math.floor((T % 200) / 50))
      }
    } finally {
      Date.now = real
    }
  })

  test('the delay is the formula, negative: it starts part-way in', async () => {
    const real = Date.now
    try {
      const warm = rig.emote()
      await show(warm)
      rig.swap(warm.row, true)
      rig.s.frame = 2000
      Date.now = () => 1_000_050
      const a = rig.emote()
      rig.swap(a.row, false)
      expect(rig.delayOf(a.wrap)).toBe('-50ms')
      rig.s.frame = 2016
      Date.now = () => 1_000_170
      const c = rig.emote()
      rig.swap(c.row, false)
      expect(rig.delayOf(c.wrap)).toBe('-170ms')
    } finally {
      Date.now = real
    }
  })

  test('an offscreen round trip puts the row back on the clock, not where it froze', async () => {
    const real = Date.now
    try {
      const e = rig.emote()
      await show(e)
      rig.s.frame = 3000
      Date.now = () => 5_000_030
      rig.swap(e.row, true)
      expect(rig.spriteOf(e.wrap)).toBeNull()
      // gone for 90ms, back mid-period
      rig.s.frame = 3016
      Date.now = () => 5_000_120
      rig.swap(e.row, false)
      expect(rig.delayOf(e.wrap)).toBe('-120ms')
    } finally {
      Date.now = real
    }
  })

  test('asking again about a copy that is already playing does not move its phase', async () => {
    // The pane watcher re-asks the gate about a row whenever an emote lands in it. A copy already on a
    // sprite must be left alone: its delay was exact only when its animation started, and writing a new one
    // under a running animation shifts it by the difference (a late copy sat on frame 0 for ~0.8s on a
    // starved box, 2026-11-28, until the clock caught up).
    const real = Date.now
    try {
      const e = rig.emote()
      await show(e)
      rig.s.frame = 6000
      Date.now = () => 7_000_030
      rig.swap(e.row, true)
      rig.s.frame = 6016
      Date.now = () => 7_000_050
      rig.swap(e.row, false)
      expect(rig.delayOf(e.wrap)).toBe('-50ms')
      const sprite = rig.spriteOf(e.wrap)
      rig.s.frame = 6032
      Date.now = () => 7_000_900
      rig.swap(e.row, false)
      expect(rig.delayOf(e.wrap)).toBe('-50ms')
      expect(rig.spriteOf(e.wrap)).toBe(sprite)
    } finally {
      Date.now = real
    }
  })

  test('the real phase anchor never seeks an adopted copy behind zero', async () => {
    // `delay + clock % cycle` is below zero when the clock is early in the cycle, and Chromium holds
    // frame 0 until zero is crossed. phaseFor (the site's math, mirrored) now adds the cycle itself.
    const { anchorWhenStarted } = await import('../src/lib/animation-phase.js')
    const real = Date.now
    // frameNow prefers a global document's timeline over Date.now: a document another file left on
    // globalThis put this seek on that file's frame clock (ci red 12-21), so the wall clock is pinned
    const hadDoc = Object.hasOwn(globalThis, 'document')
    const doc = globalThis.document
    delete globalThis.document
    try {
      Date.now = () => 7_000_100
      const mk = (delay) => ({
        currentTime: 0,
        ready: Promise.resolve(),
        effect: { getTiming: () => ({ duration: 1000, delay, iterations: Infinity }) },
      })
      const a = mk(-900)
      const b = mk(-50)
      // a row rebuilt before the animation started cancels it: `ready` rejects with AbortError, which must not escape
      const gone = { ...mk(-900), ready: Promise.reject(new DOMException('The user aborted a request.', 'AbortError')) }
      const wrap = { getAnimations: () => [a, b, gone] }
      anchorWhenStarted([wrap])
      await rig.flush()
      expect(a.currentTime).toBe(200)
      expect(b.currentTime).toBe(50)
    } finally {
      Date.now = real
      if (hadDoc) globalThis.document = doc
    }
  })

  test('copies mounted in one frame share one clock read, whatever the loop costs', async () => {
    const real = Date.now
    try {
      const warm = rig.emote()
      await show(warm)
      rig.swap(warm.row, true)
      rig.s.frame = 4000
      let wall = 6_000_000
      Date.now = () => wall++
      const rows = [rig.emote(), rig.emote(), rig.emote()]
      for (const e of rows) {
        rig.swap(e.row, false)
        wall += 40
      }
      const [a, b, c] = rows.map((e) => rig.delayOf(e.wrap))
      expect(b).toBe(a)
      expect(c).toBe(a)
    } finally {
      Date.now = real
    }
  })

  test('a fresh mount is handed to the phase anchor, once', async () => {
    const e = rig.emote()
    await show(e)
    rig.swap(e.row, false)
    expect(rig.s.anchored.filter((w) => w === e.wrap)).toHaveLength(1)
  })
})

describe('what must NOT become a sprite', () => {
  test('a single-frame image is refused and the img is left alone', async () => {
    rig.s.frameCount = 1
    const e = rig.emote()
    await show(e)
    expect(rig.spriteOf(e.wrap)).toBeNull()
    expect(e.img.getAttribute('src')).toBe(ANIM)
  })

  test('refuses a source ONCE, not once per row — and says nothing loud', async () => {
    rig.s.contentType = 'text/html'
    const rows = Array.from({ length: 10 }, () => rig.emote())
    for (const e of rows) rig.swap(e.row, false)
    await rig.flush()
    for (const e of rows) rig.swap(e.row, false)
    await rig.flush()
    expect(rig.s.fetchCalls).toHaveLength(1)
    expect(rig.s.warned).toHaveLength(1)
    for (const e of rows) expect(e.img.getAttribute('src')).toBe(ANIM)
  })

  test('an emote nothing says is animated is not decoded for nothing', async () => {
    const e = rig.emote(ANIM, { animated: false })
    await show(e)
    expect(rig.s.fetchCalls).toHaveLength(0)
    expect(rig.spriteOf(e.wrap)).toBeNull()
  })

  test('an emote stamped "?" (nothing vouches for it) is asked of its own file: a still is told no once', async () => {
    rig.s.animated = false
    const rows = Array.from({ length: 6 }, () => rig.emote(ANIM, { animated: '?' }))
    for (const e of rows) rig.swap(e.row, false)
    await rig.flush()
    for (const e of rows) rig.swap(e.row, false)
    await rig.flush()
    expect(rig.s.fetchCalls).toHaveLength(1)
    expect(rig.s.warned).toHaveLength(0)
    for (const e of rows) {
      expect(rig.spriteOf(e.wrap)).toBeNull()
      expect(e.img.getAttribute('src')).toBe(ANIM)
    }
  })

  test('modifier, overlay and cropped emotes keep their own <img>', async () => {
    const mod = rig.emote(ANIM, { wrapAttrs: { 'data-hs-mods': 'w!' } })
    const fx = rig.emote(ANIM, { imgCls: 'hs-fx-party' })
    const overlay = rig.emote(ANIM, { imgCls: 'hs-mc-overlay-emote' })
    const crop = rig.emote(ANIM, { wrapCls: 'hs-kick-crop' })
    for (const e of [mod, fx, overlay, crop]) await show(e)
    for (const e of [mod, fx, overlay, crop]) expect(rig.spriteOf(e.wrap)).toBeNull()
  })

  test('a blocked emote is not played over its block', async () => {
    const e = rig.emote()
    e.wrap.dataset.state = 'blocked'
    await show(e)
    expect(rig.spriteOf(e.wrap)).toBeNull()
  })
})

// 2026-12-21, smoge: blocked a 7tv emote that was already playing as a strip. The wrapper went blocked (img
// hidden, dashed box drawn) but the strip layer sits above the img, so the picture stayed, outlined.
describe('blocking an emote that is already playing', () => {
  test('the strip leaves at once, whichever path set the state', async () => {
    const pane = rig.pane()
    const e = rig.emote(ANIM, { into: pane })
    await show(e)
    expect(rig.spriteOf(e.wrap)).toBeTruthy()
    e.wrap.dataset.state = 'blocked'
    await rig.flush()
    expect(rig.spriteOf(e.wrap)).toBeNull()
  })

  test('a stale emote drops its strip the same way', async () => {
    const pane = rig.pane()
    const e = rig.emote(ANIM, { into: pane })
    await show(e)
    e.wrap.dataset.state = 'stale'
    await rig.flush()
    expect(rig.spriteOf(e.wrap)).toBeNull()
  })

  test('unblocking puts it back on the shared clock', async () => {
    const pane = rig.pane()
    const e = rig.emote(ANIM, { into: pane })
    await show(e)
    e.wrap.dataset.state = 'blocked'
    await rig.flush()
    e.wrap.dataset.state = 'channel'
    await rig.flush()
    expect(rig.spriteOf(e.wrap)).toBeTruthy()
  })
})

describe('the hold-still reasons win', () => {
  test("only 'always' animates: hover and never leave the img alone", async () => {
    rig.gate.setMode('hover')
    const e = rig.emote()
    await show(e)
    expect(rig.spriteOf(e.wrap)).toBeNull()
    expect(rig.s.fetchCalls).toHaveLength(0)
  })

  test('leaving the screen takes the sprite off, coming back puts it on', async () => {
    const e = rig.emote()
    await show(e)
    expect(rig.spriteOf(e.wrap)).toBeTruthy()
    rig.swap(e.row, true)
    expect(rig.spriteOf(e.wrap)).toBeNull()
    rig.swap(e.row, false)
    expect(rig.spriteOf(e.wrap)).toBeTruthy()
  })

  test('a hidden tab drops every sprite and the return puts them back', async () => {
    const e = rig.emote()
    await show(e)
    rig.visibility(true)
    expect(rig.spriteOf(e.wrap)).toBeNull()
    rig.visibility(false)
    expect(rig.spriteOf(e.wrap)).toBeTruthy()
  })

  test('a row that left the screen while the tab was hidden does not come back with it', async () => {
    const e = rig.emote()
    await show(e)
    rig.visibility(true)
    rig.swap(e.row, true)
    rig.visibility(false)
    expect(rig.spriteOf(e.wrap)).toBeNull()
  })

  test('switching the setting off tears every sprite down', async () => {
    const e = rig.emote()
    await show(e)
    rig.gate.setMode('never')
    rig.gate.teardownHsEmoteIdleGate()
    expect(rig.spriteOf(e.wrap)).toBeNull()
  })
})

describe('the img underneath', () => {
  test('is never removed, and is parked on the cdn static file while the sprite plays', async () => {
    const e = rig.emote()
    await show(e)
    expect(e.img.isConnected).toBe(true)
    expect(e.img.style.display).not.toBe('none')
    expect(e.img.getAttribute('src')).toBe('https://cdn.7tv.app/emote/abc/2x_static.webp')
    // hidden only once the strip is proven to paint, one decode later
    await rig.flush()
    expect(e.wrap.classList.contains('hs-sprite-on')).toBe(true)
  })

  test('is restored to the animated file when the sprite goes and nothing replaces it', async () => {
    const e = rig.emote()
    await show(e)
    rig.gate.setMode('never')
    rig.gate.teardownHsEmoteIdleGate()
    expect(e.img.getAttribute('src')).toBe(ANIM)
    expect(e.wrap.classList.contains('hs-sprite-on')).toBe(false)
  })

  test('a heatsync-proxied static frame is never fetched just to sit under a sprite', async () => {
    const url = 'https://files.kick.com/emotes/37226/fullsize'
    const e = rig.emote(url)
    await show(e)
    expect(rig.spriteOf(e.wrap)).toBeTruthy()
    expect(e.img.getAttribute('src')).toBe(url)
  })
})
