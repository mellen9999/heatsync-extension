/**
 * The chat filter box (#hs-mc-search-bar) is hidden until asked for: ctrl+f in the chat, a bare `/` (composer
 * blurred) or the vi <Space> / leader open it with focus in it; a query keeps it up, and Escape on an empty box or
 * leaving it with nothing typed puts it away. The setting chatFilterBar keeps it showing, as it always was, and
 * flips live. The real search-bar.js, the real createOverlay (its markup, input / blur / Escape wiring), the real
 * isLiveSearchTab, focusLiveSearch and the bare-`/` listener run on a happy-dom page; names a function reads from the
 * rest of the bundle are stubs that answer, so each one is only as real as the test needs.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { SETTINGS } from '../src/lib/settings-schema.js'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const BAR = read('src', 'multichat', 'search-bar.js')
const OVERLAY = read('src', 'multichat', 'main-overlay.js')
const MESSAGES = read('src', 'multichat', 'main-messages.js')
const TABS = read('src', 'multichat', 'main-tabs.js')
const slice = (src, from, to) => {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a)
  if (a < 0 || b < 0) throw new Error(`slice not found: ${from}`)
  return src.slice(a, b)
}
const CREATE = slice(OVERLAY, 'function createOverlay()', 'function renderSearchResults')
// createOverlay defers its message-list wiring through cleanup.setTimeout; a timer left running fired in the
// NEXT file (tour.test.js) and threw there, failing 26 of its tests. timers end with their test
const pending = new Set()
afterEach(() => {
  for (const id of pending) clearTimeout(id)
  pending.clear()
})
const FOCUS = slice(OVERLAY, 'function focusLiveSearch()', '// n / N')
const SLASH = slice(OVERLAY, '// Bare-key entry points, composer blurred.', 'initSearchWalkKeys(mcSignal')
const LIVE = slice(MESSAGES, 'const _SERVER_TABS', '// Clear the n/N match cursor')

function page({ tab = 'live', on = false, popout = false } = {}) {
  const win = new Window()
  const doc = win.document
  if (popout) doc.body.classList.add('hs-popout')
  doc.body.innerHTML =
    '<div id="hs-mc-container"><div id="hs-mc-inputbar"><input id="hs-mc-input"></div></div><div id="host"></div>'
  const ctl = new win.AbortController()
  const calls = { layout: 0, render: 0 }
  const g = {
    document: doc,
    window: win,
    Event: win.Event,
    mcSignal: ctl.signal,
    currentTab: tab,
    settings: { chatFilterBar: on },
    getSetting: (k) => g.settings[k],
    t: (k) => k,
    HS_DIR: () => 'ltr',
    srLogLiveAttr: () => '',
    cleanup: {
      setTimeout: (f, ms) => {
        const id = setTimeout(() => {
          pending.delete(id)
          f()
        }, ms)
        pending.add(id)
        return id
      },
      clearTimeout: (id) => {
        pending.delete(id)
        clearTimeout(id)
      },
      addEventListener: (el, ev, fn, opts) => el.addEventListener(ev, fn, opts),
    },
    renderMessages: () => {
      calls.render++
    },
    _updateMcLayout: () => {
      calls.layout++
    },
    ownKeyup: () => {},
    _clearLiveSearchCursor: () => {},
    liveSearchMatcherFor: () => null,
    apiFetch: async () => ({}),
  }
  const names = Object.keys(g)
  // everything else the code names is a stub function (the bundle's other files)
  const proxy = new Proxy(g, {
    has: (o, k) => k in o || (typeof k === 'string' && !(k in globalThis)),
    get: (o, k) => (k in o ? o[k] : typeof k === 'symbol' ? undefined : () => ''),
  })
  const run = new Function(
    '__g',
    `with (__g) {\n${LIVE}\n${BAR}\n${FOCUS}\n${CREATE}\n${SLASH}\ninitFindKey(mcSignal)\n` +
      'return { createOverlay, syncSearchBar, searchBarTabChanged, openSearchBar, focusLiveSearch }\n}',
  )
  const api = run(proxy)
  const overlay = api.createOverlay()
  doc.querySelector('#hs-mc-container').append(overlay)
  const bar = doc.getElementById('hs-mc-search-bar')
  const input = doc.getElementById('hs-mc-search-input')
  const shown = () => bar.classList.contains('visible')
  const key = (k, o = {}, target = doc.body) => {
    const e = new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o })
    target.dispatchEvent(e)
    return e
  }
  const type = (v) => {
    input.value = v
    input.dispatchEvent(new win.Event('input', { bubbles: true }))
  }
  // what switchTab does around the box, in its order: the query is reset, then the box is judged
  const switchTo = (id) => {
    g.currentTab = id
    input.value = ''
    api.searchBarTabChanged(id)
  }
  return { win, doc, g, api, bar, input, shown, key, type, switchTo, calls, names }
}

describe('hidden by default', () => {
  test('on a live tab and on mentions the box takes no row until asked for', () => {
    const p = page({ tab: 'live' })
    p.switchTo('live')
    expect(p.shown()).toBe(false)
    p.switchTo('mentions')
    expect(p.shown()).toBe(false)
  })
  test('css: the box is display none without class visible, so a hidden box has no height', () => {
    const css = read('src', 'multichat', 'styles', '16-social-feed.css')
    expect(css).toMatch(/#hs-mc-search-bar \{\s*display: none;/)
    expect(css).toMatch(/#hs-mc-search-bar\.visible \{\s*display: flex;/)
  })
  test('the setting is a synced bool, off, in the display layout section, with words in all 34 languages', () => {
    const d = SETTINGS.find((s) => s.key === 'chatFilterBar')
    expect(d).toMatchObject({
      type: 'bool',
      default: false,
      scope: 'sync',
      category: 'display',
      section: 'chat messages',
      apply: 'chatFilterBar',
    })
    for (const l of readdirSync(join(ROOT, 'src', '_locales'))) {
      const cat = JSON.parse(read('src', '_locales', l, 'messages.json'))
      expect(cat[d.labelKey]?.message, `${l} label`).toBeTruthy()
      expect(cat[d.tipKey]?.message, `${l} tip`).toContain('ctrl+f')
      expect(cat[d.tipKey]?.message, `${l} tip`).toContain('/')
    }
  })
})

// the target is the message list, not the composer: tests/yt-keyboard-guard-pause.test.js patches the shared EventTarget
// so key listeners ignore a key typed in #hs-mc-input for the rest of the run (in the page that wrap lives in the
// host's own world and never touches ours), which would blind this test whenever that file runs first
describe('the keys open it and focus it', () => {
  test('a bare / with the composer blurred opens the box on a live tab and focuses it', () => {
    const p = page()
    p.switchTo('live')
    const e = p.key('/')
    expect(e.defaultPrevented).toBe(true)
    expect(p.shown()).toBe(true)
    expect(p.doc.activeElement).toBe(p.input)
  })
  test('the vi leader (focusLiveSearch is what <Space> / runs) opens it too, and says so', () => {
    const p = page()
    p.switchTo('live')
    expect(p.api.focusLiveSearch()).toBe(true)
    expect(p.shown()).toBe(true)
    expect(p.doc.activeElement).toBe(p.input)
    expect(OVERLAY).toContain("registerOverlayKey('/', () => focusLiveSearch())")
  })
  test('ctrl+f inside the chat opens it, the browser find does not', () => {
    const p = page()
    p.switchTo('live')
    const e = p.key('f', { ctrlKey: true }, p.doc.getElementById('hs-mc-messages'))
    expect(e.defaultPrevented).toBe(true)
    expect(p.shown()).toBe(true)
    expect(p.doc.activeElement).toBe(p.input)
  })
  test('cmd+f does the same; ctrl+shift+f and alt+ctrl+f are left alone', () => {
    const p = page()
    p.switchTo('live')
    expect(p.key('F', { metaKey: true }, p.doc.getElementById('hs-mc-messages')).defaultPrevented).toBe(true)
    const q = page()
    q.switchTo('live')
    expect(q.key('f', { ctrlKey: true, shiftKey: true }, q.doc.getElementById('hs-mc-messages')).defaultPrevented).toBe(
      false,
    )
    expect(q.key('f', { ctrlKey: true, altKey: true }, q.doc.getElementById('hs-mc-messages')).defaultPrevented).toBe(
      false,
    )
    expect(q.shown()).toBe(false)
  })
  test('ctrl+f on the host page (outside the chat) stays the browser find', () => {
    const p = page()
    p.switchTo('live')
    const e = p.key('f', { ctrlKey: true }, p.doc.getElementById('host'))
    expect(e.defaultPrevented).toBe(false)
    expect(p.shown()).toBe(false)
  })
  test('in a popout, which is all chat, ctrl+f works from anywhere', () => {
    const p = page({ popout: true })
    p.switchTo('live')
    expect(p.key('f', { ctrlKey: true }, p.doc.getElementById('host')).defaultPrevented).toBe(true)
    expect(p.shown()).toBe(true)
  })
  test('on mentions the keys open the box too (it is the only way to a server search)', () => {
    const p = page({ tab: 'mentions' })
    p.switchTo('mentions')
    expect(p.key('f', { ctrlKey: true }, p.doc.getElementById('hs-mc-messages')).defaultPrevented).toBe(true)
    expect(p.shown()).toBe(true)
  })
  test('on a tab with no box (feed, settings) the keys do nothing and ctrl+f stays the browser find', () => {
    for (const tab of ['feed', 'settings', 'whispers']) {
      const p = page({ tab, on: true })
      p.switchTo(tab)
      expect(p.api.focusLiveSearch(), tab).toBe(false)
      expect(p.key('f', { ctrlKey: true }, p.doc.getElementById('hs-mc-messages')).defaultPrevented, tab).toBe(false)
      expect(p.key('/').defaultPrevented, tab).toBe(false)
      expect(p.shown(), tab).toBe(false)
    }
  })
  test('opening it moves the notice strip (the layout is recomputed once it shows)', () => {
    const p = page()
    p.switchTo('live')
    const before = p.calls.layout
    p.api.openSearchBar()
    expect(p.calls.layout).toBe(before + 1)
    p.api.openSearchBar() // already up: nothing moved
    expect(p.calls.layout).toBe(before + 1)
  })
})

describe('what keeps it up and what puts it away', () => {
  test('a query keeps it shown after the focus leaves', () => {
    const p = page()
    p.switchTo('live')
    p.api.openSearchBar()
    p.type('/gg/i')
    p.input.blur()
    expect(p.shown()).toBe(true)
  })
  test('blur with nothing typed hides it', () => {
    const p = page()
    p.switchTo('live')
    p.api.openSearchBar()
    p.input.blur()
    expect(p.shown()).toBe(false)
  })
  test('Escape on an empty box hides it', () => {
    const p = page()
    p.switchTo('live')
    p.api.openSearchBar()
    p.key('Escape', {}, p.input)
    expect(p.shown()).toBe(false)
    expect(p.doc.activeElement).not.toBe(p.input)
  })
  test('Escape on a box with a query clears the query and hides it', () => {
    const p = page()
    p.switchTo('live')
    p.api.openSearchBar()
    p.type('hello')
    p.key('Escape', {}, p.input)
    expect(p.input.value).toBe('')
    expect(p.shown()).toBe(false)
  })
  test('emptying the box while it still has focus does not pull it away mid-edit', () => {
    const p = page()
    p.switchTo('live')
    p.api.openSearchBar()
    p.type('hello')
    p.type('')
    expect(p.shown()).toBe(true)
    p.input.blur()
    expect(p.shown()).toBe(false)
  })
  test('a name filtered from a row menu (value set, input fired, then focused) brings the box up', () => {
    const p = page()
    p.switchTo('live')
    p.type('@someone')
    p.input.focus()
    expect(p.shown()).toBe(true)
    p.input.blur()
    expect(p.shown()).toBe(true)
  })
  test('a tab switch clears the query and puts the box away; a box opened on one tab is not open on the next', () => {
    const p = page()
    p.switchTo('live')
    p.api.openSearchBar()
    p.type('hello')
    p.input.blur()
    p.switchTo('mentions')
    expect(p.shown()).toBe(false)
    p.switchTo('live')
    expect(p.shown()).toBe(false)
  })
  test('a box still open (focus never left it) is put away by the tab switch, not carried to the next tab', () => {
    const p = page()
    p.switchTo('live')
    p.api.openSearchBar()
    expect(p.doc.activeElement).toBe(p.input)
    p.switchTo('mentions')
    expect(p.shown()).toBe(false)
  })
  test('with the setting on a tab switch leaves the focus where it was', () => {
    const p = page({ on: true })
    p.switchTo('live')
    p.api.openSearchBar()
    p.switchTo('mentions')
    expect(p.doc.activeElement).toBe(p.input)
    expect(p.shown()).toBe(true)
  })
  test('switchTab judges the box after it resets the query, through search-bar.js', () => {
    const i = TABS.indexOf("_searchInputEl.value = ''")
    expect(i).toBeGreaterThan(0)
    expect(TABS.indexOf('searchBarTabChanged(id)', i)).toBeGreaterThan(i)
    expect(TABS).not.toContain("searchBar.classList.toggle('visible'")
  })
})

describe('the setting', () => {
  test('on: the box shows on live and mentions, and stays through blur, Escape and tab switches', () => {
    const p = page({ on: true })
    p.switchTo('live')
    expect(p.shown()).toBe(true)
    p.api.openSearchBar()
    p.input.blur()
    expect(p.shown()).toBe(true)
    p.api.openSearchBar()
    p.key('Escape', {}, p.input)
    expect(p.shown()).toBe(true)
    p.switchTo('mentions')
    expect(p.shown()).toBe(true)
    p.switchTo('feed')
    expect(p.shown()).toBe(false)
  })
  test('flipping it live shows and hides the box with no tab switch', () => {
    const p = page()
    p.switchTo('live')
    expect(p.shown()).toBe(false)
    p.g.settings.chatFilterBar = true
    p.api.syncSearchBar()
    expect(p.shown()).toBe(true)
    p.g.settings.chatFilterBar = false
    p.api.syncSearchBar()
    expect(p.shown()).toBe(false)
  })
  test('flipping it off never hides a box that holds a query or has focus', () => {
    const p = page({ on: true })
    p.switchTo('live')
    p.type('x')
    p.g.settings.chatFilterBar = false
    p.api.syncSearchBar()
    expect(p.shown()).toBe(true)
  })
  test('the settings applier is wired: a flip (and the load) runs syncSearchBar', () => {
    expect(read('src', 'multichat', 'main-settings.js')).toContain('chatFilterBar: () => syncSearchBar()')
    expect(SETTINGS.find((s) => s.key === 'chatFilterBar').applyOnLoad).toBe(true)
  })
})

describe('what assumed the box was always there', () => {
  test('the layout signature still reads the box as shown or not, and search-bar.js re-runs the layout when it flips', () => {
    expect(TABS).toContain("document.getElementById('hs-mc-search-bar')?.classList.contains('visible')")
    expect(BAR).toContain('_updateMcLayout?.()')
  })
  test('the notice strip offset and the callout insert read the live box, not the tab', () => {
    expect(read('src', 'multichat', 'notifs.js')).toContain("sb?.classList.contains('visible') ? sb.offsetHeight : 0")
    expect(read('src', 'multichat', 'panel-actions.js')).toContain("getElementById('hs-mc-search-bar')")
  })
  test('n / N still need a box that is up (a query holds it up, so a walk is never blind)', () => {
    const p = page()
    p.switchTo('live')
    p.type('hi')
    p.input.blur()
    expect(p.shown()).toBe(true)
    expect(OVERLAY).toContain("if (!bar?.classList.contains('visible')) return false")
  })
})
