// @ts-check
// The browser's side panel (chrome) and sidebar (firefox) page, sidepanel.html: the panel's own code draws its rows as
// escaped html strings, and an extension page here requires trusted types (manifest csp). This default policy lets
// those strings through after taking out anything that could load a page or run code: script-src 'self' already stops
// inline scripts and handlers on this page, so this is the second lock, not the first. Loaded before the panel's code.
;(() => {
  const tt = /** @type {any} */ (window).trustedTypes
  if (!tt?.createPolicy) return
  // a string with none of these is drawn as written: nearly every row, so the parse below stays off the hot path
  const RISKY =
    /<\s*\/?\s*(?:script|iframe|frame|object|embed|base|meta|link|form|style)\b|\son[a-z]+\s*=|(?:java|vb)script:|srcdoc/i
  const DROP = 'script,iframe,frame,object,embed,base,meta,link,form,style'
  const URL_ATTRS = ['href', 'src', 'action', 'formaction', 'xlink:href', 'poster', 'background']
  const BAD_URL = /^\s*(?:javascript|vbscript|data:text)/i
  // parsing goes through its own policy: an innerHTML here would ask the default policy again, forever
  const raw = tt.createPolicy('hs-panel-parse', { createHTML: (/** @type {string} */ s) => s })
  /** @param {string} html */
  const clean = (html) => {
    const t = document.createElement('template')
    t.innerHTML = raw.createHTML(html) // a template's content is inert: nothing in it loads or runs
    for (const el of t.content.querySelectorAll(DROP)) el.remove()
    for (const el of t.content.querySelectorAll('*')) {
      for (const a of [...el.attributes]) {
        const n = a.name.toLowerCase()
        if (n.startsWith('on') || n === 'srcdoc' || (URL_ATTRS.includes(n) && BAD_URL.test(a.value)))
          el.removeAttribute(a.name)
      }
    }
    return t.innerHTML
  }
  tt.createPolicy('default', { createHTML: (/** @type {string} */ s) => (RISKY.test(s) ? clean(s) : s) })
})()

// Firefox gives an extension page a chrome.* that only takes callbacks: called without one it returns nothing, where
// the panel's code (written for content scripts, which get promises) waits on what it returns. Here a call with a
// callback goes to chrome.* as written, and one without goes to the same function on browser.*, which answers with a
// promise. Chrome's own chrome.* does both already, so there this changes nothing.
;(() => {
  const g = /** @type {any} */ (globalThis)
  if (!g.browser?.runtime || !g.chrome?.runtime || g.chrome === g.browser) return
  const seen = new WeakMap()
  /** @param {any} c @param {any} b */
  const both = (c, b) => {
    if (seen.has(c)) return seen.get(c)
    const p = new Proxy(c, {
      get(t, k) {
        const v = t[k]
        const bv = b?.[k]
        if (typeof v === 'function' && typeof bv === 'function')
          return (/** @type {any[]} */ ...a) => (typeof a[a.length - 1] === 'function' ? v.apply(t, a) : bv.apply(b, a))
        if (v && typeof v === 'object' && bv && typeof bv === 'object') return both(v, bv)
        return v
      },
    })
    seen.set(c, p)
    return p
  }
  g.chrome = both(g.chrome, g.browser)
})()

// The worker speaks to this page down one port (src/background/01-panel-page.js), as it would to a tab. The panel's
// own code listens on runtime.onMessage, which on an extension page would also hear every tab asking the worker
// something, and could answer in the worker's place: here it hears the port, and only the port.
;(() => {
  const g = /** @type {any} */ (globalThis)
  const api = g.browser || g.chrome
  /** @type {Set<Function>} */
  const fns = new Set()
  const self = { id: api.runtime.id }
  for (const ev of new Set([g.chrome?.runtime?.onMessage, g.browser?.runtime?.onMessage])) {
    if (!ev) continue
    ev.addListener = (/** @type {Function} */ fn) => fns.add(fn)
    ev.removeListener = (/** @type {Function} */ fn) => fns.delete(fn)
    ev.hasListener = (/** @type {Function} */ fn) => fns.has(fn)
    ev.hasListeners = () => fns.size > 0
  }
  /** @param {any} msg */
  const deliver = (msg) => {
    for (const fn of [...fns]) {
      try {
        fn(msg, self, () => {})
      } catch (e) {
        console.error('[HS] panel listener', e)
      }
    }
  }
  let wait = 250
  let first = true
  const connect = () => {
    const port = api.runtime.connect({ name: 'hs-panel' })
    port.onMessage.addListener((/** @type {any} */ msg) => {
      wait = 250
      deliver(msg)
    })
    port.onDisconnect.addListener(() => {
      void api.runtime.lastError
      setTimeout(connect, wait)
      wait = Math.min(wait * 2, 10_000)
    })
    // the worker slept and woke with no memory of this page's rooms: ask again for them, as a woken worker asks a tab
    if (!first) setTimeout(() => deliver({ type: 'bg_irc_rejoin' }), 0)
    first = false
  }
  connect()
})()
