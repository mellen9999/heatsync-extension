/**
 * heatsync chat in the browser's own side panel (chrome, edge) and sidebar (firefox).
 *
 * The panel is sidepanel.html: the chat's own code run as an extension page, with no tab under it. The worker treats
 * it as one pseudo tab over a port (src/background/01-panel-page.js), and the page hears the worker only down that
 * port (src/content/sidepanel.js). The real source runs here against fakes; scripts/render/side-panel.ts drives the
 * real thing in chrome.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const EXT_ID = 'hsextensionidhsextensionidhsextens'
const PANEL_URL = `chrome-extension://${EXT_ID}/sidepanel.html`

describe('the worker speaks to the panel as one pseudo tab', () => {
  const core = read('src', 'background', '01-core.js')
  const gone = core.slice(core.indexOf('const tabGoneFns = []'), core.indexOf('// --- IndexedDB (service worker) ---'))
  const part = read('src', 'background', '01-panel-page.js')

  function load() {
    const sent = []
    const removed = []
    let onConnect = null
    let idleChecks = 0
    const browser = {
      runtime: {
        id: EXT_ID,
        getURL: (p) => `chrome-extension://${EXT_ID}/${p}`,
        onConnect: { addListener: (fn) => (onConnect = fn) },
      },
      tabs: {
        sendMessage: (id, m) => {
          sent.push([id, m])
          return Promise.resolve('answered')
        },
        onRemoved: { addListener: (fn) => removed.push(fn) },
      },
    }
    const api = new Function(
      'browser',
      'scheduleWsIdleCheck',
      `let _cachedTabs = 'warm'
      ${gone}
      ${part}
      return { PANEL_TAB_ID, panelPorts, isPanelSender, asPanelSender, tabSend, onTabGone, cache: () => _cachedTabs }`,
    )(browser, () => idleChecks++)
    const port = (name = 'hs-panel', sender = { id: EXT_ID, url: PANEL_URL }) => {
      const p = { name, sender, posted: [], cut: false, bye: [] }
      p.postMessage = (m) => p.posted.push(m)
      p.disconnect = () => (p.cut = true)
      p.onDisconnect = { addListener: (fn) => p.bye.push(fn) }
      return p
    }
    return { ...api, sent, removed, port, connect: (p) => onConnect(p), idleChecks: () => idleChecks }
  }

  test('only this extension’s own panel page, with no tab, is the panel', () => {
    const w = load()
    expect(w.isPanelSender({ id: EXT_ID, url: PANEL_URL })).toBe(true)
    expect(w.isPanelSender({ id: 'someotherextensionidsomeotherext', url: PANEL_URL })).toBe(false)
    expect(w.isPanelSender({ id: EXT_ID, url: PANEL_URL, tab: { id: 4, url: PANEL_URL } })).toBe(false)
    expect(w.isPanelSender({ id: EXT_ID, url: `chrome-extension://${EXT_ID}/popup.html` })).toBe(false)
    expect(w.isPanelSender({ id: EXT_ID, url: `${PANEL_URL}?x=1` })).toBe(false)
    expect(w.isPanelSender(undefined)).toBe(false)
  })

  test('the panel asks as pseudo tab -2 in the top frame; anyone else asks as they are', () => {
    const w = load()
    expect(w.asPanelSender({ id: EXT_ID, url: PANEL_URL })).toEqual({
      id: EXT_ID,
      url: PANEL_URL,
      tab: { id: -2, url: PANEL_URL },
      frameId: 0,
    })
    const tab = {
      id: EXT_ID,
      url: 'https://www.twitch.tv/x',
      tab: { id: 9, url: 'https://www.twitch.tv/x' },
      frameId: 0,
    }
    expect(w.asPanelSender(tab)).toBe(tab)
    const popup = { id: EXT_ID, url: `chrome-extension://${EXT_ID}/popup.html` }
    expect(w.asPanelSender(popup)).toBe(popup)
  })

  test('a message for the pseudo tab goes down every open panel’s port; a real tab’s goes to the tab', async () => {
    const w = load()
    const a = w.port()
    const b = w.port()
    w.connect(a)
    w.connect(b)
    expect(await w.tabSend(-2, { type: 'bg_irc_msg' })).toBeUndefined()
    expect(a.posted).toEqual([{ type: 'bg_irc_msg' }])
    expect(b.posted).toEqual([{ type: 'bg_irc_msg' }])
    expect(w.sent).toEqual([])
    expect(await w.tabSend(7, { type: 'x' })).toBe('answered')
    expect(w.sent).toEqual([[7, { type: 'x' }]])
  })

  test('a port from anything but the panel page is cut and never held; another port name is not ours', () => {
    const w = load()
    const stranger = w.port('hs-panel', { id: EXT_ID, url: 'https://www.twitch.tv/x', tab: { id: 3 } })
    w.connect(stranger)
    expect(stranger.cut).toBe(true)
    expect(w.panelPorts.size).toBe(0)
    const other = w.port('heatsync-ctx-death')
    w.connect(other)
    expect(other.cut).toBe(false)
    expect(w.panelPorts.size).toBe(0)
  })

  test('opening a panel wakes the readers; closing the last one runs every tab cleanup for it', () => {
    const w = load()
    const gone = []
    w.onTabGone((id) => gone.push(id))
    expect(w.removed.length).toBe(1) // a real tab's close still runs it
    const a = w.port()
    const b = w.port()
    w.connect(a)
    expect(w.cache()).toBe(null)
    expect(w.idleChecks()).toBe(1)
    w.connect(b)
    for (const fn of a.bye) fn()
    expect(gone).toEqual([]) // another window's panel is still open
    for (const fn of b.bye) fn()
    expect(gone).toEqual([-2])
    expect(w.panelPorts.size).toBe(0)
  })
})

describe('the background routes the panel through the pseudo tab', () => {
  const bg = (f) => read('src', 'background', f)

  test('every per-tab cleanup registers through onTabGone, none on tabs.onRemoved alone', () => {
    for (const f of ['01-core.js', '04-emotes.js', '09-irc.js', '10-kick-yt.js', '05-ws.js', '07-handle-message.js']) {
      const src = bg(f).replace(/function onTabGone\(fn\) \{[\s\S]*?\n\}/, '')
      expect(src).not.toMatch(/tabs\.onRemoved\.addListener/)
    }
  })

  test('the three message listeners take the panel as its pseudo tab only after the sender check', () => {
    for (const [f, check] of [
      ['06-message-gate.js', 'if (!isValidSender) {'],
      ['09-irc.js', 'if (!(_isOwnExt && _isValidOrigin)) {'],
      ['11-boot.js', 'if (!(_isOwnExt2 && _isValidOrigin2)) {'],
    ]) {
      const src = bg(f)
      const at = src.indexOf(check)
      const mapped = src.indexOf('sender = asPanelSender(sender)', at)
      expect(at).toBeGreaterThan(-1)
      expect(mapped).toBeGreaterThan(at)
      expect(src.slice(at, mapped)).toContain("error: 'unauthorized sender'")
    }
  })

  test('a broadcast to the platform tabs lists the panel while one is open', () => {
    expect(bg('05-ws.js')).toContain('if (panelPorts.size) _cachedTabs = [..._cachedTabs, { id: PANEL_TAB_ID')
  })

  test('a youtube tab’s chat, relayed to the other multichat hosts, reaches an open panel too', () => {
    expect(bg('07-handle-message.js')).toContain(
      'if (panelPorts.size) for (const relay of relays) tabSend(PANEL_TAB_ID, relay)',
    )
  })
})

describe('the manifests and the build carry the panel', () => {
  const chrome = JSON.parse(read('src', 'manifests', 'chrome.json'))
  const firefox = JSON.parse(read('src', 'manifests', 'firefox.json'))
  const build = read('build.js')

  test('chrome: the side panel is sidepanel.html, closed until asked for', () => {
    expect(chrome.side_panel).toEqual({ default_path: 'sidepanel.html' })
    expect(chrome.permissions).toContain('sidePanel')
    // the toolbar button still opens the popup, not the panel
    expect(chrome.action.default_popup).toBe('popup.html')
    expect(chrome.minimum_chrome_version >= '116').toBe(true) // sidePanel.open
    // the tracked copy is the src manifest; only the version may run ahead in src, where a release's bump
    // writes it before the build copies the manifest over (scripts/publish.js, then build.js --package)
    expect({ ...JSON.parse(read('chrome', 'manifest.json')), version: chrome.version }).toEqual(chrome)
  })

  test('firefox: the sidebar is sidepanel.html and does not open itself on install', () => {
    expect(firefox.sidebar_action.default_panel).toBe('sidepanel.html')
    expect(firefox.sidebar_action.open_at_install).toBe(false)
    expect(firefox.sidebar_action.default_title).toBe('heatsync')
  })

  test('the page and its script ship, and the page loads the chat as a content script would', () => {
    expect(build).toMatch(/'sidepanel\.html',\s*'sidepanel\.js',/)
    const html = read('chrome', 'sidepanel.html')
    const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1])
    expect(scripts[0]).toBe('sidepanel.js') // its guards are up before any chat code runs
    const entry = chrome.content_scripts.find((c) => c.js.includes('multichat-core.js'))
    const chat = scripts.filter((s) => entry.js.includes(s))
    expect(chat).toEqual(entry.js)
    expect(html).not.toMatch(/<script>|\son[a-z]+=/i)
  })
})

describe('the panel page', () => {
  const SRC = read('src', 'content', 'sidepanel.js')

  function page({ firefox = false, trusted = true } = {}) {
    const win = new Window({ url: PANEL_URL })
    const policies = {}
    if (trusted)
      win.trustedTypes = {
        createPolicy: (name, rules) => {
          policies[name] = rules
          return { createHTML: rules.createHTML }
        },
      }
    const ports = []
    const ev = () => {
      const fns = []
      return { fns, addListener: (fn) => fns.push(fn), removeListener: () => {}, hasListener: () => false }
    }
    const runtime = (promises) => ({
      id: EXT_ID,
      onMessage: ev(),
      lastError: undefined,
      sendMessage: (m, cb) => {
        if (cb) return void cb({ via: promises ? 'browser' : 'chrome', m })
        return promises ? Promise.resolve({ via: 'browser', m }) : undefined
      },
      connect: ({ name }) => {
        const p = { name, onMessage: ev(), onDisconnect: ev() }
        ports.push(p)
        return p
      },
    })
    const g = { trustedTypes: win.trustedTypes, chrome: { runtime: runtime(!firefox) } }
    if (firefox) g.browser = { runtime: runtime(true) }
    const nativeChrome = g.chrome
    g.window = g
    new Function('globalThis', 'window', 'document', SRC)(g, g, win.document)
    return { g, win, policies, ports, nativeChrome }
  }

  test('the default policy passes an ordinary row as written', () => {
    const { policies } = page()
    const row =
      '<span class="hs-mc-msg"><img src="https://cdn.7tv.app/emote/1/1x.webp" alt="Kappa"> hi &lt;b&gt;</span>'
    expect(policies.default.createHTML(row)).toBe(row)
  })

  test('the default policy takes out what could run code or load a page', () => {
    const { policies } = page()
    const clean = (s) => policies.default.createHTML(s)
    expect(clean('<b>ok</b><script>alert(1)</script>')).toBe('<b>ok</b>')
    expect(clean('<img src="x" onerror="alert(1)">')).toBe('<img src="x">')
    expect(clean('<a href="javascript:alert(1)">x</a>')).toBe('<a>x</a>')
    expect(clean('<a href=" JavaScript:alert(1)">x</a>')).toBe('<a>x</a>')
    expect(clean('<iframe srcdoc="<script>1</script>"></iframe>ok')).toBe('ok')
    expect(clean('<form action="https://evil.example"><input></form>')).toBe('')
    expect(clean('<a href="https://heatsync.org" onclick="x()">s</a>')).toBe('<a href="https://heatsync.org">s</a>')
  })

  test('with no trusted types (firefox) no policy is made and nothing breaks', () => {
    const { policies } = page({ firefox: true, trusted: false })
    expect(policies).toEqual({})
  })

  test('the chat’s listeners hear the worker’s port, and only the port', () => {
    const { g, ports, nativeChrome } = page()
    const heard = []
    g.chrome.runtime.onMessage.addListener((m, sender, reply) => heard.push([m, sender, typeof reply]))
    expect(nativeChrome.runtime.onMessage.fns).toEqual([]) // nothing on the page-wide channel tabs also use
    expect(ports.map((p) => p.name)).toEqual(['hs-panel'])
    for (const fn of ports[0].onMessage.fns) fn({ type: 'bg_irc_msg', channel: 'x' })
    expect(heard).toEqual([[{ type: 'bg_irc_msg', channel: 'x' }, { id: EXT_ID }, 'function']])
  })

  test('the worker going to sleep reconnects, and the woken worker hears the panel’s rooms again', async () => {
    const { g, ports } = page()
    const heard = []
    g.chrome.runtime.onMessage.addListener((m) => heard.push(m.type))
    for (const fn of ports[0].onDisconnect.fns) fn()
    await new Promise((r) => setTimeout(r, 400))
    expect(ports.length).toBe(2)
    await new Promise((r) => setTimeout(r, 10))
    expect(heard).toEqual(['bg_irc_rejoin'])
  })

  test('firefox: a chrome.* call with no callback answers with a promise; with one, it calls back', async () => {
    const { g } = page({ firefox: true, trusted: false })
    expect(await g.chrome.runtime.sendMessage({ a: 1 })).toEqual({ via: 'browser', m: { a: 1 } })
    let back = null
    g.chrome.runtime.sendMessage({ a: 2 }, (r) => (back = r))
    expect(back).toEqual({ via: 'chrome', m: { a: 2 } })
    expect(g.chrome.runtime).toBe(g.chrome.runtime) // one wrapper per object: a stored event still matches
    expect(g.chrome.runtime.id).toBe(EXT_ID)
  })

  test('chrome: its own chrome.* is left as it is', () => {
    const { g, nativeChrome } = page()
    expect(g.chrome).toBe(nativeChrome)
  })
})

describe('the popup’s side panel button', () => {
  const POPUP = read('src', 'content', 'popup.js')
  const start = POPUP.indexOf("  // The browser's side panel (chrome, edge) or sidebar (firefox)")
  const end = POPUP.indexOf('  autofillFromActiveTab()', start)
  const BUTTON = POPUP.slice(start, end)

  function popup({ panel = false, bar = false } = {}) {
    const win = new Window({ url: `chrome-extension://${EXT_ID}/popup.html` })
    win.document.body.innerHTML = '<button id="sidebar-btn" hidden>chat in the sidebar</button>'
    const calls = []
    let closed = false
    const browser = { windows: { getCurrent: async () => ({ id: 5 }) } }
    if (bar)
      browser.sidebarAction = {
        open: () => {
          calls.push('sidebar')
          return Promise.resolve()
        },
      }
    const open = (o) => {
      calls.push(['panel', o])
      return Promise.resolve()
    }
    const chrome = panel ? { sidePanel: { open } } : {}
    const g = { chrome, close: () => (closed = true) }
    new Function('globalThis', 'window', 'document', 'browser', BUTTON)(g, g, win.document, browser)
    return { btn: win.document.getElementById('sidebar-btn'), calls, closed: () => closed }
  }

  test('carved from the popup', () => {
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
  })

  test('chrome: shown; a press opens the panel in this window and closes the popup', async () => {
    const p = popup({ panel: true })
    expect(p.btn.hidden).toBe(false)
    await new Promise((r) => setTimeout(r, 0))
    p.btn.click()
    expect(p.calls).toEqual([['panel', { windowId: 5 }]]) // inside the click itself, as chrome requires
    await new Promise((r) => setTimeout(r, 0))
    expect(p.closed()).toBe(true)
  })

  test('firefox: a press opens the sidebar as the click’s first call', () => {
    const p = popup({ bar: true })
    expect(p.btn.hidden).toBe(false)
    p.btn.click()
    expect(p.calls).toEqual(['sidebar'])
  })

  test('a browser with neither never shows the button', () => {
    expect(popup().btn.hidden).toBe(true)
  })
})
