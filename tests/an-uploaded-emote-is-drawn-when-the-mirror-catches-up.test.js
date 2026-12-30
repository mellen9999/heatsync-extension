// A just-uploaded heatsync emote is advertised seconds (sometimes a minute) before the cdn mirror has its
// file, so the first load answers 404. The row drew the name and kept it until a tab switch redrew the row.
// Now the name asks again on a clock, 2s, 5s, 15s, 45s, then 2, 4 and 8 minutes (15 in all), while its row is on the page, and the picture is
// drawn the moment the mirror answers (emote-rungs.js hsOwnUploadRetry, emote-comeback.js hsWaitForUpload;
// native chat: content.js hsArmEmoteRetry).
import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = ['emote-rungs.js', 'emote-comeback.js']
  .map((f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8'))
  .join('\n')

const UP = 'https://cdn.heatsync.org/uploads/abc123.webp'

class FakeImg {
  constructor() {
    this.listeners = {}
    this.attrs = {}
    this.dataset = {}
    this.crossOrigin = null
    this.referrerPolicy = ''
    FakeImg.made.push(this)
  }
  addEventListener(type, fn) {
    this.listeners[type] = [...(this.listeners[type] || []), fn]
  }
  fire(type) {
    for (const fn of this.listeners[type]?.splice(0) || []) fn()
  }
  getAttribute(k) {
    return this.attrs[k] ?? null
  }
  setAttribute(k, v) {
    this.attrs[k] = v
  }
  set src(v) {
    this.attrs.src = v
  }
  get src() {
    return this.attrs.src || ''
  }
  get currentSrc() {
    return this.attrs.src || ''
  }
}
FakeImg.made = []

let env
function load() {
  FakeImg.made = []
  const timers = []
  const win = { addEventListener() {} }
  const api = new Function(
    'window',
    'navigator',
    'Image',
    'HTMLImageElement',
    'setTimeout',
    `${SRC}\nreturn { hsEmoteFell, hsOwnUploadRetry, hsOwnImgFailed, hsFallen, hsUploadWaits }`,
  )(win, { onLine: true }, FakeImg, FakeImg, (fn, ms) => {
    timers.push({ fn, ms })
    return timers.length
  })
  env = {
    ...api,
    timers,
    /** the next wait runs: returns how long it was */
    tick: () => {
      const t = timers.shift()
      t.fn()
      return t.ms
    },
  }
}

/** a row's upload emote that just failed at its original: its box, and the name standing for it */
function fallen(url = UP) {
  const img = new FakeImg()
  img.attrs.src = url
  FakeImg.made.pop()
  const box = { querySelector: () => img }
  const word = {
    isConnected: true,
    replacedWith: null,
    replaceWith(n) {
      this.replacedWith = n
      this.isConnected = false
    },
  }
  env.hsEmoteFell(word, box)
  return { img, box, word }
}
const probes = () => FakeImg.made

beforeEach(load)

describe('a new upload whose file the mirror does not have yet', () => {
  test('404 first, then 200: the row ends up drawn with no tab switch and no network event', () => {
    const f = fallen()
    expect(probes().length).toBe(0) // nothing asked yet: the first wait is 2s
    expect(env.tick()).toBe(2000)
    expect(probes().map((p) => p.src)).toEqual([`${UP}?hsr=1`])
    probes()[0].fire('error') // the mirror still answers 404
    expect(f.word.replacedWith).toBe(null)
    expect(env.tick()).toBe(5000)
    expect(probes()[1].src).toBe(`${UP}?hsr=2`)
    probes()[1].fire('load') // the mirror caught up
    expect(f.word.replacedWith).toBe(f.box)
    expect(f.img.attrs.src).toBe(`${UP}?hsr=2`) // drawn from the address that answered
    expect(env.timers.length).toBe(0) // and it stops asking
    expect(env.hsUploadWaits.size).toBe(0)
  })

  test('waits are 2s, 5s, 15s, 45s, then 2, 4, 8 minutes (15 in all), then it stops: seven asks, no more', () => {
    fallen()
    const waits = []
    while (env.timers.length) {
      waits.push(env.tick())
      probes().at(-1).fire('error')
    }
    expect(waits).toEqual([2000, 5000, 15000, 45000, 120000, 240000, 480000])
    expect(waits.reduce((a, b) => a + b)).toBeGreaterThanOrEqual(15 * 60 * 1000 - 1000)
    expect(probes().length).toBe(7)
    expect(env.hsUploadWaits.size).toBe(0) // a later fall may start it afresh
  })

  test('an ask is a fresh address, so an edge that remembered the 404 is not asked', () => {
    fallen(`${UP}?v=2`)
    env.tick()
    expect(probes()[0].src).toBe(`${UP}?v=2&hsr=1`)
  })

  test('a row that left the page is not asked for', () => {
    const f = fallen()
    f.word.isConnected = false
    env.tick()
    expect(probes().length).toBe(0)
    expect(env.timers.length).toBe(0)
  })

  test('a row that leaves between two asks ends the chain', () => {
    const f = fallen()
    env.tick()
    probes()[0].fire('error')
    f.word.isConnected = false
    env.tick()
    expect(probes().length).toBe(1)
    expect(env.timers.length).toBe(0)
  })

  test('many rows of one emote are one chain, and all come back together', () => {
    const a = fallen()
    const b = fallen()
    const c = fallen()
    expect(env.timers.length).toBe(1)
    env.tick()
    expect(probes().length).toBe(1)
    probes()[0].fire('load')
    expect([a.word.replacedWith, b.word.replacedWith, c.word.replacedWith]).toEqual([a.box, b.box, c.box])
  })

  test('the app-origin address is one of ours too', () => {
    fallen('https://heatsync.org/uploads/abc123.webp')
    expect(env.timers.length).toBe(1)
  })

  test("a third-party provider's picture keeps its own way: no clock", () => {
    fallen('https://cdn.7tv.app/emote/a/1x.webp')
    fallen('https://cdn.heatsync.org/emotes/x.webp')
    fallen('https://cdn.heatsync.org.evil.example/uploads/x.webp')
    expect(env.timers.length).toBe(0)
  })

  test('the probe asks the way the row does (cors mode, referrer)', () => {
    const f = fallen()
    f.img.crossOrigin = 'anonymous'
    f.img.referrerPolicy = 'no-referrer'
    env.hsUploadWaits.clear()
    env.timers.length = 0
    env.hsFallen.clear()
    f.box._hsFalls = 0
    env.hsEmoteFell(f.word, f.box)
    env.tick()
    expect([probes()[0].crossOrigin, probes()[0].referrerPolicy]).toEqual(['anonymous', 'no-referrer'])
  })
})

describe('native chat (content.js): a bare picture in the page', () => {
  test('404 first, then 200: the picture is pointed at the address that answered', () => {
    const img = { src: UP, isConnected: true }
    let ok = env.hsOwnUploadRetry(
      img.src,
      img,
      () => img.isConnected,
      (u) => {
        img.src = u
      },
    )
    expect(ok).toBe(true)
    env.tick()
    probes()[0].fire('error')
    env.tick()
    probes()[1].fire('load')
    expect(img.src).toBe(`${UP}?hsr=2`)
    ok = env.hsOwnUploadRetry(
      'https://cdn.7tv.app/emote/a/1x.webp',
      img,
      () => true,
      () => {},
    )
    expect(ok).toBe(false)
  })

  /** an <img> as the page makes it: a tag, a src, an on-page flag, a dataset */
  const page = (src) => ({ tagName: 'IMG', src, isConnected: true, dataset: {}, crossOrigin: null, referrerPolicy: '' })

  test('a new upload the cdn lacks: our own server first, then the clock, and a picture drawn from the one that answers', () => {
    const img = page('https://cdn.heatsync.org/uploads/abc123-2x.webp')
    expect(env.hsOwnImgFailed(img)).toBe(true)
    expect(img.src).toBe('https://heatsync.org/uploads/abc123.webp') // the original on our server, at once
    expect(env.timers.length).toBe(0)
    // our server's original failed too: the clock starts, once
    expect(env.hsOwnImgFailed(img)).toBe(true)
    expect(env.timers.length).toBe(1)
    expect(env.hsOwnImgFailed(img)).toBe(true)
    expect(env.timers.length).toBe(1)
    env.tick()
    probes()[0].fire('load')
    expect(img.src).toBe('https://heatsync.org/uploads/abc123.webp?hsr=1')
  })

  test('a picture that is not ours is none of its business; one that left the page is not asked for', () => {
    expect(env.hsOwnImgFailed(page('https://cdn.7tv.app/emote/a/1x.webp'))).toBe(false)
    expect(env.hsOwnImgFailed({ tagName: 'DIV' })).toBe(false)
    const gone = page('https://heatsync.org/uploads/abc123.webp')
    env.hsOwnImgFailed(gone)
    gone.isConnected = false
    env.tick()
    expect(probes().length).toBe(0)
  })

  test('it is wired: native chat, the youtube page, the composer and the picker panel', () => {
    const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', f), 'utf8')
    const c = read('content/content.js')
    const fn = c.slice(
      c.indexOf('function hsArmEmoteRetry(img)'),
      c.indexOf('\n  }\n', c.indexOf('function hsArmEmoteRetry(img)')),
    )
    expect(fn).toContain('if (hsOwnImgFailed(img)) return')
    expect(fn.indexOf('hsOwnImgFailed(img)')).toBeLessThan(fn.indexOf('tries >= 3'))
    expect(read('content/youtube-content.js')).toContain("img.addEventListener('error', () => hsOwnImgFailed(img))")
    const input = read('multichat/input.js')
    expect(input.slice(input.indexOf('function attachInputEmoteErrorRecovery'))).toContain(
      'if (hsOwnImgFailed(img)) return',
    )
    expect(read('multichat/main-tabs.js')).toContain(
      "pickerEl.addEventListener('error', (e) => hsOwnImgFailed(/** @type {HTMLImageElement} */ (e.target)), true)",
    )
  })
})
