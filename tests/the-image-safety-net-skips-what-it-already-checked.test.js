// autocomplete-hook's 2s image safety net walked every img in the chat and measured every emote-looking element on each tick,
// in hidden tabs too, because it marked an element done only when it fixed it. It now skips hidden tabs and remembers a
// miss, until the emote list or the element itself changes. What it fixes still gets fixed. Real code, stub page.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'autocomplete-hook.js'), 'utf8')
const a = SRC.indexOf('    let _lastEmoteCount = 0')
const endMark = "      'image-polling',\n    )"
const b = SRC.indexOf(endMark, a)
if (a === -1 || b === -1) throw new Error('image-polling markers missing')
const BLOCK = SRC.slice(a, b + endMark.length)

const HASH = 'a'.repeat(24)
function page(emotes) {
  const state = { ticks: [], computed: 0, hidden: false, emotes }
  const imgs = []
  const bgs = []
  const cleanup = { setIntervalIfVisible: (fn) => state.ticks.push(fn) }
  const window = {
    getComputedStyle: (el) => {
      state.computed++
      return { backgroundImage: el.bg }
    },
  }
  new Function('cleanup', 'document', 'window', 'getHeatsyncEmotes', `${BLOCK}`)(
    cleanup,
    {
      querySelector: () => null,
      querySelectorAll: (sel) => (sel === 'img' ? imgs : sel.includes('emote-autocomplete-provider__image') ? bgs : []),
    },
    window,
    () => state.emotes,
  )
  const img = (src, srcset = '') => {
    const el = { src, srcset, dataset: {} }
    imgs.push(el)
    return el
  }
  const bg = (cls, bgImage) => {
    const el = { className: cls, bg: bgImage, dataset: {}, style: {}, getAttribute: () => '' }
    bgs.push(el)
    return el
  }
  return { state, img, bg, tick: () => state.ticks[0](), emotes: (l) => (state.emotes = l) }
}
const EMOTE = { hash: HASH, url: 'https://cdn.example/e.webp' }

describe('the image safety net', () => {
  test('is a visible-tab interval', () => {
    const p = page([EMOTE])
    expect(p.state.ticks.length).toBe(1)
    expect(BLOCK).toContain('cleanup.setIntervalIfVisible(')
  })
  test('still fixes a placeholder image and a placeholder background', () => {
    const p = page([EMOTE])
    const i = p.img(`https://x/__FFZ__999999::${HASH}__FFZ__.png`)
    const b = p.bg('emote-image', `url("https://x/__FFZ__999999::${HASH}__FFZ__")`)
    p.tick()
    expect(i.src).toBe(EMOTE.url)
    expect(i.dataset.heatsyncFixed).toBe('true')
    expect(b.style.backgroundImage).toBe(`url("${EMOTE.url}")`)
    expect(b.dataset.heatsyncBgFixed).toBe('true')
  })
  test('a native element with nothing to fix is measured once, not every tick', () => {
    const p = page([EMOTE])
    p.bg('native-emote-image', 'none')
    for (let i = 0; i < 10; i++) p.tick()
    expect(p.state.computed).toBe(1)
  })
  test('a reused row that now holds a placeholder is looked at again', () => {
    const p = page([EMOTE])
    const b = p.bg('row', 'none')
    p.tick()
    b.className = 'row other'
    b.bg = `url("https://x/__FFZ__999999::${HASH}__FFZ__")`
    p.tick()
    expect(b.dataset.heatsyncBgFixed).toBe('true')
  })
  test('an image whose emote list arrives later is fixed then (the list changing clears the misses)', () => {
    const p = page([{ hash: 'b'.repeat(24), url: 'https://cdn.example/other.webp' }])
    const i = p.img(`https://x/__FFZ__999999::${HASH}__FFZ__.png`)
    p.tick()
    expect(i.dataset.heatsyncFixed).toBeUndefined()
    p.emotes([{ hash: 'b'.repeat(24), url: 'https://cdn.example/other.webp' }, EMOTE])
    p.tick()
    expect(i.src).toBe(EMOTE.url)
  })
  test('an image that changes its address is checked again', () => {
    const p = page([EMOTE])
    const i = p.img('https://x/plain.png')
    p.tick()
    i.src = `https://x/__FFZ__999999::${HASH}__FFZ__.png`
    p.tick()
    expect(i.src).toBe(EMOTE.url)
  })
})

describe('the hook lifecycle helper', () => {
  test('setIntervalIfVisible runs the tick only while the tab is shown', () => {
    const a = SRC.indexOf('  const cleanup = {')
    const b2 = SRC.indexOf("  acSignal.addEventListener('abort'", a)
    const ticks = []
    const doc = { hidden: false }
    const c = new Function('document', 'setInterval', 'clearInterval', `${SRC.slice(a, b2)}\nreturn cleanup`)(
      doc,
      (fn) => ticks.push(fn) && ticks.length,
      () => {},
    )
    let ran = 0
    c.setIntervalIfVisible(() => ran++, 2000)
    ticks[0]()
    doc.hidden = true
    ticks[0]()
    ticks[0]()
    doc.hidden = false
    ticks[0]()
    expect(ran).toBe(2)
  })
})
