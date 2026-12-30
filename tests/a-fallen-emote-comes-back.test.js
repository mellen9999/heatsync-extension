// An emote whose picture failed drew as its name for as long as its row stayed drawn: one dropped request
// (a laptop back from sleep, a wifi hop) and the line read as words until the tab was switched. The box is
// kept against its name and comes back when the network does (src/multichat/emote-comeback.js): on the
// browser's `online`, or on proof (another chat picture loading), twice an address at most.
//
// And the name came too early: a provider's cdn failing is retried once through heatsync's copy by the
// page-wide fallback (src/content/shared-utils.js), which hears the error before the chat does. The chat saw
// "no other address to try" in that same error and put the name there, so the copy never showed in a row.
import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mainSource } from './main-src.js'

// emote-rungs.js comes first in the bundle: a new upload's name is waited for on a clock it owns
const SRC = ['emote-rungs.js', 'emote-comeback.js']
  .map((f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8'))
  .join('\n')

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
    if (k === 'src') this.reloads = (this.reloads || 0) + 1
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
  const win = {
    listeners: {},
    addEventListener(t, fn) {
      this.listeners[t] = [...(this.listeners[t] || []), fn]
    },
  }
  const nav = { onLine: true }
  const api = new Function(
    'window',
    'navigator',
    'Image',
    'HTMLImageElement',
    'setTimeout',
    `${SRC}\nreturn { hsEmoteFell, hsAPictureLoaded, hsEmoteOnItsCopy, hsFallen, hsFallenTries }`,
  )(win, nav, FakeImg, FakeImg, (fn) => {
    timers.push(fn)
    return timers.length
  })
  env = {
    ...api,
    win,
    nav,
    tick: () => {
      for (const fn of timers.splice(0)) fn()
    },
    online: () => {
      for (const fn of win.listeners.online || []) fn()
    },
  }
}

/** a row's emote that just failed: its box, and the name now standing on the page for it */
function fallen(url = 'https://cdn.7tv.app/emote/a/1x.webp') {
  const img = new FakeImg()
  img.attrs.src = url
  FakeImg.made.pop() // the row's own picture is not a probe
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

describe('an emote standing as its name', () => {
  test('nothing is asked for until the network is heard from', () => {
    fallen()
    expect(probes().length).toBe(0)
    expect(env.hsFallen.size).toBe(1)
  })

  test('the browser says the network is back: the picture is asked for off the page, and the name stays until it loads', () => {
    const f = fallen()
    env.online()
    expect(probes().map((p) => p.src)).toEqual(['https://cdn.7tv.app/emote/a/1x.webp'])
    expect(f.word.replacedWith).toBe(null) // asked, not yet answered: still the name
    probes()[0].fire('load')
    expect(f.word.replacedWith).toBe(f.box)
    expect(f.img.reloads).toBe(1) // the row's own picture is asked for again, from the browser's fresh copy
    expect(env.hsFallen.size).toBe(0)
  })

  test('another chat picture loading is proof: one pass a second, however many pictures land', () => {
    const f = fallen()
    env.hsAPictureLoaded()
    env.hsAPictureLoaded()
    env.hsAPictureLoaded()
    expect(probes().length).toBe(0) // waits for the pass
    env.tick()
    expect(probes().length).toBe(1)
    probes()[0].fire('load')
    expect(f.word.replacedWith).toBe(f.box)
  })

  test("a picture that is truly gone is asked for twice on proof and no more; the browser's own word starts it over", () => {
    const f = fallen()
    for (let i = 0; i < 5; i++) {
      env.hsAPictureLoaded()
      env.tick()
    }
    expect(probes().length).toBe(2)
    expect(f.word.replacedWith).toBe(null)
    env.online()
    expect(probes().length).toBe(3)
    for (let i = 0; i < 5; i++) {
      env.hsAPictureLoaded()
      env.tick()
    }
    expect(probes().length).toBe(5)
  })

  test('the browser thinks it is offline: a picture loading (from its cache) proves nothing', () => {
    fallen()
    env.nav.onLine = false
    env.hsAPictureLoaded()
    env.tick()
    expect(probes().length).toBe(0)
  })

  test('two rows of one emote are one request, and both come back', () => {
    const a = fallen()
    const b = fallen()
    env.online()
    expect(probes().length).toBe(1)
    probes()[0].fire('load')
    expect([a.word.replacedWith, b.word.replacedWith]).toEqual([a.box, b.box])
  })

  test('a name whose row left the page is forgotten, not asked for', () => {
    const f = fallen()
    f.word.isConnected = false
    env.online()
    expect(probes().length).toBe(0)
    expect(env.hsFallen.size).toBe(0)
  })

  test("the probe asks the way the row's picture does (cors mode, referrer): the same cache entry answers both", () => {
    const f = fallen()
    f.img.crossOrigin = 'anonymous'
    f.img.referrerPolicy = 'no-referrer'
    env.online()
    expect([probes()[0].crossOrigin, probes()[0].referrerPolicy]).toEqual(['anonymous', 'no-referrer'])
  })

  test('a box the page can fetch and the row cannot draw is not sent round for ever: after two falls with no load of its own it stays a name', () => {
    const f = fallen()
    env.online()
    probes().at(-1).fire('load') // back once, and it fails again in its row
    env.hsEmoteFell({ isConnected: true, replaceWith() {} }, f.box)
    expect(env.hsFallen.size).toBe(1)
    env.online()
    probes().at(-1).fire('load') // back twice, fails again
    env.hsEmoteFell({ isConnected: true, replaceWith() {} }, f.box)
    expect(env.hsFallen.size).toBe(0)
  })

  test('a comeback that really loads starts the count over: a later drop is kept again', () => {
    const f = fallen()
    env.online()
    probes().at(-1).fire('load')
    f.img.fire('load') // drawn in its row
    for (let i = 0; i < 3; i++) {
      env.hsEmoteFell({ isConnected: true, replaceWith() {} }, f.box)
      expect(env.hsFallen.size).toBe(1)
      env.online()
      probes().at(-1).fire('load')
      f.img.fire('load')
    }
  })

  test('an address that is not a web address (a data: stand-in) is never kept', () => {
    fallen('data:image/png;base64,AAAA')
    expect(env.hsFallen.size).toBe(0)
  })

  test('the list is bounded: past 400 names the oldest goes', () => {
    for (let i = 0; i < 405; i++) fallen(`https://cdn.7tv.app/emote/${i}/1x.webp`)
    expect(env.hsFallen.size).toBe(400)
  })
})

describe("a provider's picture that heatsync keeps a copy of", () => {
  const PROVIDER = 'https://cdn.7tv.app/emote/a/2x.webp'
  const COPY = `https://heatsync.org/api/emotes/cdn?u=${encodeURIComponent(PROVIDER)}`
  /** as the page-wide fallback leaves a picture it has put on the copy */
  function onCopy() {
    const f = fallen(COPY)
    f.img.dataset.hsEcFb = '2'
    f.img.dataset.hsEcSrc = PROVIDER
    f.img.dataset.hsEcSrcset = `${PROVIDER} 1x, https://cdn.7tv.app/emote/a/4x.webp 2x`
    // fallen() registered it under the copy's address: file it again as the row would, flags in place
    env.hsFallen.clear()
    f.box._hsFalls = 0
    env.hsEmoteFell(f.word, f.box)
    return f
  }

  test('the copy is asked first: the caller is told to wait once, and not the second time', () => {
    const img = new FakeImg()
    expect(env.hsEmoteOnItsCopy(img)).toBe(false) // a picture the fallback does not cover
    img.dataset.hsEcFb = '1' // the fallback has just swapped the copy in
    expect(env.hsEmoteOnItsCopy(img)).toBe(true)
    expect(env.hsEmoteOnItsCopy(img)).toBe(false) // the copy failed too: nothing left
    expect(img.dataset.hsEcFb).toBe('2') // still set: the fallback never runs twice
  })

  test("it is asked for again at the address it was first drawn from, not at the copy's", () => {
    onCopy()
    FakeImg.made = []
    env.online()
    expect(probes().map((p) => p.src)).toEqual([PROVIDER])
  })

  test('the provider is still down but the network is up: the copy answering is enough', () => {
    const f = onCopy()
    FakeImg.made = []
    env.online()
    probes()[0].fire('error')
    expect(probes().map((p) => p.src)).toEqual([PROVIDER, COPY])
    probes()[1].fire('load')
    expect(f.word.replacedWith).toBe(f.box)
  })

  test('back in its row it is as first drawn: its own address and sizes, every one-time fallback free again', () => {
    const f = onCopy()
    f.img.dataset.hsStaticFell = '1'
    FakeImg.made = []
    env.online()
    probes()[0].fire('load')
    expect(f.img.attrs.src).toBe(PROVIDER)
    expect(f.img.attrs.srcset).toBe(`${PROVIDER} 1x, https://cdn.7tv.app/emote/a/4x.webp 2x`)
    expect(f.img.dataset).toEqual({})
  })

  test('a picture with no copy (an upload, a host the fallback does not cover) is asked for once, at its own address', () => {
    fallen('https://cdn.heatsync.org/emotes/x.webp')
    env.online()
    probes()[0].fire('error')
    expect(probes().length).toBe(1)
  })
})

describe('where it is wired', () => {
  const MAIN = mainSource()
  test('a fallen emote hands its box and its name over', () => {
    const a = MAIN.indexOf('function hsEmoteAsName(')
    const fn = MAIN.slice(a, MAIN.indexOf('\n}\n', a))
    expect(fn).toContain('const word = document.createTextNode(name)')
    expect(fn).toContain('hsEmoteFell(word, wrap || img)')
  })

  test('a chat emote that loads is the proof', () => {
    const at = MAIN.indexOf("if (e?.type === 'load') {", MAIN.indexOf('const onImgLoadOrError = (e) => {'))
    expect(MAIN.slice(at, at + 500)).toContain('hsAPictureLoaded()')
  })

  test('the chat waits for the copy: asked before any of its own fallbacks, and each of them stands aside', () => {
    const at = MAIN.indexOf('const onImgLoadOrError = (e) => {')
    const handler = MAIN.slice(at, MAIN.indexOf("if (e?.type === 'load')", at))
    const order = [
      'const onCopy = t instanceof HTMLImageElement && hsEmoteOnItsCopy(t)',
      'hsProxyFell',
      'hsStaticFell',
      'hsAvifFell',
      'hsEmoteAsName(t)',
    ].map((x) => handler.indexOf(x))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // the three address swaps and the name: none of them on the error that put the picture on the copy
    expect(handler.match(/!onCopy &&/g)?.length).toBe(4)
  })

  test("a log card's emote waits for the copy too, then reads as its name", () => {
    const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'chat-logs.js'), 'utf8')
    const a = src.indexOf('function clEmoteImg(')
    const fn = src.slice(a, src.indexOf('\n}\n', a))
    expect(fn).toContain('if (hsEmoteOnItsCopy(img)) return')
    expect(fn.indexOf('if (hsEmoteOnItsCopy(img)) return')).toBeLessThan(fn.indexOf('hsEmoteAsName(img)'))
    expect(fn).not.toContain('{ once: true }') // one error is not the last word any more
  })

  test('the page-wide fallback keeps what the picture was first drawn from', () => {
    const src = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'shared-utils.js'), 'utf8')
    const a = src.indexOf("img.dataset.hsEcFb = '1'")
    const swap = src.slice(a, src.indexOf("img.src = 'https://heatsync.org/api/emotes/cdn?u='", a))
    expect(swap).toContain("img.dataset.hsEcSrc = img.getAttribute('src') || src")
    expect(swap).toContain("img.dataset.hsEcSrcset = img.getAttribute('srcset')")
    // kept before the sizes are dropped
    expect(swap.indexOf('hsEcSrcset')).toBeLessThan(swap.indexOf("img.removeAttribute('srcset')"))
  })

  test('the file is in the bundle', () => {
    expect(readFileSync(join(import.meta.dir, '..', 'build.js'), 'utf8')).toContain("'emote-comeback.js',")
  })
})
