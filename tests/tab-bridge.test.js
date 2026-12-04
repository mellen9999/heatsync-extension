/**
 * The tab bridge: youtube sends ride one implementation (createTabBridge).
 * Kick has no bridge any more: its calls go from an open kick tab or the
 * service worker itself (kick-send-direct.test.js, kick-mod-direct.test.js),
 * and a guard test there pins that no kick window can open.
 *
 * The real bridge code is carved out of the background parts and run against a
 * fake browser: tabs that load slowly, answer pings, die, get closed by the user.
 */

import { describe, expect, test } from 'bun:test'
import { bgLibSource, bgSource } from './bg-src.js'

const SRC = bgSource()
function carve(from, to) {
  const a = SRC.indexOf(from)
  const b = SRC.indexOf(to, a)
  if (a < 0 || b < a) throw new Error(`carve: ${from} … ${to} not found — a part moved`)
  return SRC.slice(a, b)
}
const BRIDGE = carve('const TAB_BRIDGE_MARK', '// ========== COSMETICS')
const PROGRAM = `${bgLibSource()}\n${BRIDGE}\nreturn { ytBridge, sendYoutubeChat, sweepBridgeTabs, TAB_BRIDGE_MARK }`

const realSetTimeout = globalThis.setTimeout
const KICK_LEFTOVER = 'https://kick.com/privacy-policy#hs-bridge'
const VID = '0sfDth4lMLc'
const YT_URL = `https://www.youtube.com/live_chat?v=${VID}#hs-bridge`

function matches(pattern, url) {
  const bare = String(url).split('#')[0]
  const re = new RegExp(
    `^${pattern
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace('://*\\.', '://(?:.*\\.)?')
      .replace(/\*/g, '.*')}$`,
  )
  return re.test(bare)
}

/**
 * A fake browser. A tab's `onMessage(msg, tab)` is the page: return a value to
 * answer, undefined for "nothing heard it", or throw. A youtube bridge page
 * (`ytPage`) is ready after `readyAfter` pings; `windowPage` is what a bridge
 * WINDOW's page does when it differs from a tab's.
 */
function world({
  ytPage: ytOpts = {},
  createFails = false,
  windows: hasWindows = true, // false = a browser with no windows API
  windowCreateFails = false,
  windowSilent = false, // a window-hosted page never answers
  windowStealsFocus = false,
  closeOnPing = 0, // how many bridge tabs the user closes on their first ping
  tabs: initial = [],
} = {}) {
  const clock = { t: 1_700_000_000_000 }
  const tabs = new Map()
  const created = []
  const removed = []
  const wins = new Map() // windowId → tabId, for the popup windows we opened
  const focusLog = []
  const removedListeners = []
  let nextId = 100
  let nextWin = 900
  let closesLeft = closeOnPing

  const page = (msg, tab) => {
    if (tab.windowId != null && windowSilent) return undefined
    if (msg.type === 'youtube_bridge_ping') {
      tab.pings = (tab.pings || 0) + 1
      if (tab.pings < (ytOpts.readyAfter ?? 1)) return { ok: true, hasInput: false }
      return { ok: true, hasInput: true, disabled: !!ytOpts.disabled }
    }
    return { ok: true, ytUsername: 'mellen' }
  }
  const addTab = (t) => {
    const tab = { status: 'complete', active: false, ...t }
    tabs.set(tab.id, tab)
    return tab
  }
  for (const t of initial) addTab(t)

  const browser = {
    tabs: {
      onRemoved: { addListener: (fn) => removedListeners.push(fn) },
      get: async (id) => {
        const t = tabs.get(id)
        if (!t) throw new Error(`No tab with id: ${id}`)
        return t
      },
      query: async ({ url }) => [...tabs.values()].filter((t) => matches(url, t.url)),
      create: async (opts) => {
        created.push(opts)
        if (createFails) throw new Error('cannot create')
        return addTab({ id: nextId++, url: opts.url, active: opts.active, pinned: opts.pinned, bridge: true })
      },
      remove: async (id) => {
        tabs.delete(id)
        removed.push(id)
        for (const [wid, tid] of wins) if (tid === id) wins.delete(wid) // a popup's only tab closes its window
        for (const f of removedListeners) f(id)
      },
      update: async () => {},
      sendMessage: async (id, msg) => {
        const tab = tabs.get(id)
        if (!tab) throw new Error(`No tab with id: ${id}`)
        if (tab.bridge && closesLeft > 0 && msg.type === 'youtube_bridge_ping') {
          closesLeft -= 1
          await browser.tabs.remove(id) // the user closes it while we wait
          throw new Error('Could not establish connection. Receiving end does not exist.')
        }
        if (tab.onMessage) return tab.onMessage(msg, tab)
        return tab.bridge ? page(msg, tab) : undefined
      },
    },
  }
  if (hasWindows) {
    browser.windows = {
      getLastFocused: async () => ({ id: 1 }),
      create: async (opts) => {
        created.push(opts)
        if (createFails || windowCreateFails) throw new Error('cannot create window')
        const id = nextWin++
        const tab = addTab({ id: nextId++, url: opts.url, bridge: true, windowId: id })
        wins.set(id, tab.id)
        return { id, focused: windowStealsFocus, tabs: [tab] }
      },
      update: async (id, props) => {
        focusLog.push({ id, ...props })
      },
      remove: async (id) => {
        const tid = wins.get(id)
        wins.delete(id)
        if (tid != null) await browser.tabs.remove(tid)
      },
    }
  }
  // virtual time for the readiness poll
  const fakeSetTimeout = (fn, ms) => {
    clock.t += ms
    return realSetTimeout(fn, 0)
  }
  const FakeDate = { now: () => clock.t }
  const api = new Function('browser', 'log', 'setTimeout', 'Date', PROGRAM)(browser, () => {}, fakeSetTimeout, FakeDate)
  return { ...api, browser, tabs, created, removed, clock, addTab, wins, focusLog }
}

// what the bridge asks of the browser for its window: a small unfocused popup, not a tab and not minimized
const WINDOW_OPTS = { type: 'popup', focused: false, width: 280, height: 200, left: 10000, top: 10000 }
const PINNED = { url: YT_URL, active: false, pinned: true }
const send = (w) => w.sendYoutubeChat({ videoId: VID, text: 'hi' })

describe('tab bridge: carve markers', () => {
  test('found', () => {
    expect(BRIDGE.length).toBeGreaterThan(500)
  })
})

describe('youtube bridge', () => {
  test('no yt tab: a bridge window on the live_chat for that exact stream', async () => {
    const w = world()
    expect(await send(w)).toEqual({ ok: true, ytUsername: 'mellen' })
    expect(w.created).toEqual([{ url: YT_URL, ...WINDOW_OPTS }])
    expect(w.wins.size).toBe(1)
  })

  test('the window is reused across sends: one window', async () => {
    const w = world()
    await send(w)
    await send(w)
    expect(w.created.length).toBe(1)
  })

  test('concurrent sends share ONE window', async () => {
    const w = world({ ytPage: { readyAfter: 4 } })
    const out = await Promise.all([1, 2, 3].map(() => send(w)))
    expect(out.every((r) => r.ok)).toBe(true)
    expect(w.created.length).toBe(1)
    expect(w.wins.size).toBe(1)
  })

  test('closed while we wait: replaced once, window first again', async () => {
    const w = world({ closeOnPing: 1, ytPage: { readyAfter: 2 } })
    expect((await send(w)).ok).toBe(true)
    expect(w.created.length).toBe(2)
    expect(w.wins.size).toBe(1)
  })

  test('logged out: the tab is brought forward and chat_disabled is reported', async () => {
    const w = world({ ytPage: { disabled: true } })
    let activated = null
    w.browser.tabs.update = async (id, props) => {
      activated = { id, ...props }
    }
    const r = await send(w)
    expect(r.error).toBe('chat_disabled')
    expect(activated).toEqual({ id: 100, active: true })
  })
})

describe('the bridge lives in its own window, not the tab strip', () => {
  test('the window is tried first and no pinned tab is made', async () => {
    const w = world()
    expect((await send(w)).ok).toBe(true)
    expect(w.created).toEqual([{ url: YT_URL, ...WINDOW_OPTS }])
    expect(WINDOW_OPTS.type).toBe('popup')
  })

  test('a page that never answers in the window: window closed, ONE pinned tab takes over', async () => {
    const w = world({ windowSilent: true })
    expect((await send(w)).ok).toBe(true)
    expect(w.created).toEqual([{ url: YT_URL, ...WINDOW_OPTS }, PINNED])
    expect(w.wins.size).toBe(0)
    // the fallback tab is the bridge now: the next send does not open a window again
    await send(w)
    expect(w.created.length).toBe(2)
  })

  test('the browser refuses the window: the pinned tab', async () => {
    const w = world({ windowCreateFails: true })
    expect((await send(w)).ok).toBe(true)
    expect(w.created.at(-1)).toEqual(PINNED)
  })

  test('no windows API at all: the pinned tab', async () => {
    const w = world({ windows: false })
    expect((await send(w)).ok).toBe(true)
    expect(w.created).toEqual([PINNED])
  })

  test('a browser that rejects bounds gets a second try with only url, type and size', async () => {
    const w = world()
    const orig = w.browser.windows.create
    w.browser.windows.create = async (o) => {
      if ('left' in o) throw new Error('bounds must be on screen')
      return orig(o)
    }
    expect((await send(w)).ok).toBe(true)
    expect(w.wins.size).toBe(1)
    expect(w.created.at(-1)).toEqual({ url: YT_URL, type: 'popup', width: 280, height: 200 })
  })

  test('a browser that focuses the new window hands focus back to where the user was', async () => {
    const w = world({ windowStealsFocus: true })
    await send(w)
    expect(w.focusLog).toEqual([{ id: 1, focused: true }])
  })
})

describe('sweep', () => {
  const MIN = 60 * 1000

  test('an idle bridge window is closed; a fresh one is kept', async () => {
    const w = world()
    await send(w)
    await w.sweepBridgeTabs()
    expect(w.removed).toEqual([])
    w.clock.t += 21 * MIN
    await w.sweepBridgeTabs()
    expect(w.removed).toEqual([100])
    expect(w.wins.size).toBe(0)
  })

  test('using the bridge keeps it alive past the idle window', async () => {
    const w = world()
    await send(w)
    w.clock.t += 15 * MIN
    await send(w)
    w.clock.t += 15 * MIN
    await w.sweepBridgeTabs()
    expect(w.removed).toEqual([])
  })

  test('an orphaned youtube bridge (worker restarted) is closed; a user tab never is', async () => {
    const w = world()
    w.addTab({ id: 3, url: 'https://www.youtube.com/watch?v=abc', active: true })
    w.addTab({ id: 4, url: YT_URL })
    await w.sweepBridgeTabs()
    expect(w.removed).toEqual([4])
  })

  test('a bridge the worker forgot is re-adopted when a send uses it, then survives the sweep', async () => {
    const w = world()
    w.addTab({
      id: 4,
      url: YT_URL,
      onMessage: (m) => (m.type === 'youtube_bridge_ping' ? { ok: true, hasInput: true } : { ok: true }),
    })
    expect((await send(w)).ok).toBe(true)
    await w.sweepBridgeTabs()
    expect(w.removed).toEqual([])
    expect(w.created.length).toBe(0)
  })

  test('a tab the user closes is forgotten at once; the next send opens a new one', async () => {
    const w = world()
    await send(w)
    await w.browser.tabs.remove(100)
    expect((await send(w)).ok).toBe(true)
    expect(w.created.length).toBe(2)
  })

  test('a bridge window an older build left on kick is closed on sight, a kick page of the user never is', async () => {
    const w = world()
    w.addTab({ id: 3, url: 'https://kick.com/privacy-policy', active: true })
    w.addTab({ id: 4, url: KICK_LEFTOVER })
    w.addTab({ id: 5, url: 'https://kick.com/somebody', active: true })
    await w.sweepBridgeTabs()
    expect(w.removed).toEqual([4])
  })
})
