import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

/**
 * Signed out, the feed tab is the hot list: a tall youtube embed row, a kick link, short text rows.
 * A heat beat, a live post or a refresh rebuilds the list, and the rebuild wrote scrollTop = 0, so a
 * reader who scrolled up to the tweets was thrown to the top again and again. The real renderFeed
 * runs here over a page with mixed row heights and a scroller that clamps like a browser's.
 */
const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'social.js'), 'utf8')
const from = SRC.indexOf('let _feedListProbe')
const BODY = SRC.slice(from, SRC.indexOf('\n}\n', SRC.indexOf('\nfunction renderFeed(')) + 3)

const PANE_H = 300
const row = (id, h) => ({ base36_id: id, h, content: id })

function page(initial) {
  const win = new Window()
  const document = win.document
  const msgsEl = document.createElement('div')
  msgsEl.id = 'hs-mc-messages'
  document.body.appendChild(msgsEl)
  let raw = 0
  const total = () => [...msgsEl.children].reduce((n, c) => n + (c.__h || 0), 0)
  Object.defineProperty(msgsEl, 'scrollTop', {
    get: () => Math.max(0, Math.min(raw, total() - PANE_H)),
    set: (v) => {
      raw = v
    },
  })
  msgsEl.getBoundingClientRect = () => ({ top: 0, bottom: PANE_H })
  const heights = new Map()
  const fetches = []
  const env = {
    document,
    hsPaneTaken: () => false,
    setupFeedPostLinkHover() {},
    t: (k) => k,
    FEED_STALE_MS: 120000,
    fetchFeed: () => fetches.push(1),
    FEED_FIRST_PAINT: 8,
    hsAuthToken: '',
    requestAnimationFrame: () => {},
    mcSignal: null,
    cleanup: { setTimeout: () => 0 },
    renderThreadView() {},
    _feedVirtualTeardown() {},
    getLiveChannel: () => '',
    feedFillPane() {},
    buildFeedMessageDiv(m) {
      const div = document.createElement('div')
      div.className = 'hs-feed-msg'
      div.dataset.msgId = m.base36_id
      div.__h = heights.get(m.base36_id) ?? m.h
      div.getBoundingClientRect = () => {
        let top = -msgsEl.scrollTop
        for (const c of msgsEl.children) {
          if (c === div) break
          top += c.__h || 0
        }
        return { top, bottom: top + div.__h }
      }
      return div
    },
  }
  const names = Object.keys(env)
  const api = new Function(
    ...names,
    `let currentTab = 'feed', tabBarElement = null, activeThread = null, feedLoaded = true, feedLoading = false
     let feedLastFetch = Date.now(), feedRendered = 0, feedHasMore = false, feedFromHotFallback = true
     let feedFallbackIsCold = false, zebraEnabled = false, isProgrammaticScroll = false
     const ResizeObserver = undefined, resolvePendingFeedEmbeds = undefined, config = { channels: [] }
     let feedMessages = []
     ${BODY}
     return {
       render: renderFeed,
       msgs: (m) => { feedMessages = m },
       stale: () => { feedLastFetch = 0 },
       thread: (v) => { activeThread = v },
     }`,
  )(...names.map((k) => env[k]))
  api.msgs(initial)
  return {
    msgsEl,
    heights,
    api,
    fetches,
    top: (id) => msgsEl.querySelector(`[data-msg-id="${id}"]`).getBoundingClientRect().top,
  }
}

// a tall youtube facade, a kick link, then short tweets
const hot = () => [
  row('yt', 327),
  row('kick', 120),
  ...Array.from({ length: 20 }, (_, i) => row(`t${i}`, 32 + (i % 3) * 20)),
]

describe('the feed keeps the reader where they are', () => {
  test('a rebuild with nothing new leaves the reader on the same row', () => {
    const p = page(hot())
    p.api.render()
    p.msgsEl.scrollTop = 400
    const before = p.top('t2')
    p.api.render() // a heat beat
    expect(p.msgsEl.scrollTop).toBe(400)
    expect(p.top('t2')).toBe(before)
  })

  test('the list asks the browser to anchor it, and says so only while it is the list', () => {
    const p = page(hot())
    p.api.render()
    expect(p.msgsEl.classList.contains('hs-feed-anchor')).toBe(true)
    const css = readFileSync(
      join(import.meta.dir, '..', 'src', 'multichat', 'styles', '03-overlay-container.css'),
      'utf8',
    )
    expect(css).toMatch(/#hs-mc-messages\.hs-feed-anchor \{ overflow-anchor: auto/)
    expect(readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-live.js'), 'utf8')).toContain(
      "classList.remove('hs-feed-anchor')",
    )
  })

  test('a live post above does not move the row being read', () => {
    const p = page(hot())
    p.api.render()
    p.msgsEl.scrollTop = 400
    const before = p.top('t2')
    p.api.msgs([row('new', 90), ...hot()])
    p.api.render()
    expect(p.top('t2')).toBe(before)
    expect(p.msgsEl.scrollTop).toBe(490)
  })

  test('rows above changing height (a card resolved) do not move it', () => {
    const p = page(hot())
    p.api.render()
    p.msgsEl.scrollTop = 400
    const before = p.top('t2')
    p.heights.set('yt', 77)
    p.api.render()
    expect(p.top('t2')).toBe(before)
  })

  test('a reader at the top keeps following the top', () => {
    const p = page(hot())
    p.api.render()
    p.api.msgs([row('new', 90), ...hot()])
    p.api.render()
    expect(p.msgsEl.scrollTop).toBe(0)
    expect(p.msgsEl.querySelector('.hs-feed-msg').dataset.msgId).toBe('new')
  })

  test('a row far down is rebuilt even when only a first screenful was built', () => {
    const many = Array.from({ length: 60 }, (_, i) => row(`r${i}`, 40))
    const p = page(many)
    p.api.render()
    p.msgsEl.scrollTop = 40 * 5
    p.api.render()
    // pretend the buffer grew and the cursor reset (a refetch sets feedRendered = 0)
    expect(p.msgsEl.querySelector('[data-msg-id="r5"]')).toBeTruthy()
  })

  test('a stale list is refreshed behind its rows, not wiped for a loading line', () => {
    const p = page(hot())
    p.api.render()
    p.msgsEl.scrollTop = 400
    p.api.stale()
    p.api.render()
    expect(p.fetches.length).toBe(1)
    expect(p.msgsEl.querySelectorAll('.hs-feed-msg').length).toBeGreaterThan(5)
    expect(p.msgsEl.scrollTop).toBe(400)
  })

  test('arriving from another pane starts at the top', () => {
    const p = page(hot())
    p.api.render()
    p.msgsEl.scrollTop = 400
    p.msgsEl.textContent = '' // the chat tab (or a thread) took the pane
    for (let i = 0; i < 30; i++) {
      const d = p.msgsEl.ownerDocument.createElement('div')
      d.__h = 40
      p.msgsEl.appendChild(d)
    }
    p.msgsEl.scrollTop = 700
    p.api.render()
    expect(p.msgsEl.scrollTop).toBe(0)
  })
})
