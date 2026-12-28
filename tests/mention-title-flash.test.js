/**
 * The mention title flash hands the tab title back as the PAGE has it now. Twitch rewrites document.title itself
 * (a channel change, live/offline) and holds it blank between pages, so the flash must never write back the title it
 * saw when it began, never keep writing over a new one, and never leave its own "@name ← ..." text behind. The real
 * block of src/multichat/mentions.js, cut out of the shipped source and run against a fake page and a manual clock.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MENTIONS = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'mentions.js'), 'utf8')
const BLOCK = MENTIONS.slice(MENTIONS.indexOf('let _titleFlashOriginal'), MENTIONS.indexOf('// User-tunable settings'))

// one page: a title, a focus flag, window + document listeners, an abort signal, a ticking interval
function world(startTitle = 'chan - Twitch') {
  const w = { focused: false, hidden: false, tick: null, listeners: {}, abort: null }
  const doc = {
    _t: startTitle,
    get title() {
      return this._t
    },
    set title(v) {
      this._t = String(v)
    },
    hasFocus: () => w.focused,
    get hidden() {
      return w.hidden
    },
    addEventListener: () => {},
  }
  const signal = { addEventListener: (_e, fn) => (w.abort = fn) }
  const win = { addEventListener: (e, fn) => (w.listeners[e] = fn) }
  const cleanup = {
    setPageInterval: (fn) => {
      w.tick = fn
      return 1
    },
    clearInterval: () => {
      w.tick = null
    },
  }
  const start = new Function(
    'document',
    'window',
    'mcSignal',
    'cleanup',
    '_onceGuardsMentions',
    `${BLOCK}\nreturn { start: _titleFlashStart, stop: _titleFlashStop }`,
  )(doc, win, signal, cleanup, {})
  return { w, doc, ...start }
}

describe('mention title flash', () => {
  test('flashes while unfocused, restores the title on focus', () => {
    const { w, doc, start } = world()
    start('alice')
    w.tick()
    expect(doc.title).toBe('@alice ← chan - Twitch')
    w.tick()
    expect(doc.title).toBe('chan - Twitch')
    w.tick()
    w.focused = true
    w.listeners.focus()
    expect(doc.title).toBe('chan - Twitch')
    expect(w.tick).toBeNull()
  })

  test('a title the page sets mid-flash is the new original, and is what focus leaves', () => {
    const { w, doc, start } = world()
    start('alice')
    w.tick() // on
    doc.title = 'chan is live - Twitch' // twitch, mid-flash
    w.tick() // off: the page's title, not the old one
    expect(doc.title).toBe('chan is live - Twitch')
    w.tick()
    expect(doc.title).toBe('@alice ← chan is live - Twitch')
    w.listeners.focus()
    expect(doc.title).toBe('chan is live - Twitch')
  })

  test('a title the page set between two ticks is left alone when focus returns first', () => {
    const { w, doc, start } = world()
    start('alice')
    w.tick() // "@alice ← chan - Twitch"
    doc.title = 'other - Twitch'
    w.listeners.focus()
    expect(doc.title).toBe('other - Twitch')
  })

  test('a blank title when the mention lands, set a moment later, ends as the set one', () => {
    const { w, doc, start } = world('')
    start('alice')
    w.tick()
    expect(doc.title).toBe('@alice ← ')
    doc.title = 'offline - Twitch'
    w.tick()
    w.tick()
    w.listeners.focus()
    expect(doc.title).toBe('offline - Twitch')
  })

  test('a blank title nobody ever filled stays as it was', () => {
    const { w, doc, start } = world('')
    start('alice')
    w.tick()
    w.listeners.focus()
    expect(doc.title).toBe('')
  })

  test('the flash never takes its own text for the page title, across a second mention and a stop', () => {
    const { w, doc, start, stop } = world()
    start('alice')
    w.tick() // on
    start('bob') // a second mention while the title shows the flash
    w.tick() // off
    w.tick() // on
    expect(doc.title).toBe('@bob ← chan - Twitch')
    stop()
    expect(doc.title).toBe('chan - Twitch')
  })

  test('teardown while the flash text is up puts the title back', () => {
    const { w, doc, start } = world()
    start('alice')
    w.tick()
    expect(doc.title).toBe('@alice ← chan - Twitch')
    w.abort()
    expect(doc.title).toBe('chan - Twitch')
    // the next copy of the script starts from the page's own title, not the flash text
    const next = world(doc.title)
    next.start('bob')
    next.w.tick()
    next.w.tick()
    expect(next.doc.title).toBe('chan - Twitch')
  })

  test('focus on its own tick stops it and restores', () => {
    const { w, doc, start } = world()
    start('alice')
    w.tick()
    w.focused = true
    w.tick()
    expect(doc.title).toBe('chan - Twitch')
    expect(w.tick).toBeNull()
  })
})
