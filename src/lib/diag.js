// @ts-check
// Runtime diagnostics — turn silent decay into a signal.
//
// Two blind spots this closes:
//
// 1. SELECTOR ROT. We query someone else's DOM ~500 times. When Twitch renames
//    `.chat-shell`, the query returns null, the caller takes a falsy branch or
//    hits a `catch {}`, and the feature just stops. Nothing logs, nothing counts.
//    The user says "it broke"; we start from zero. hsQuery/hsQueryAll name each
//    query site and report a selector that USED TO MATCH ON THIS PAGE and then
//    stopped.
//
// 2. SWALLOWED ERRORS. ~350 `catch (_) {}` blocks. Most are legitimately
//    defensive (DOM ops on removed nodes, chrome.* on an orphaned context), but
//    the code cannot tell those apart from "a feature just died" — both are
//    spelled the same. src/lib/cleanup.js records the cost: youtube native
//    chat and the button's SPA-nav timers were dead for ~10 weeks behind
//    debug-gated catches. swallow() gives a catch a name and a count.
//
// Both feed the ring buffer that already exists (src/lib/error-reporter.js),
// which the popup already exposes via "copy errors". No new transport, no
// network, no background beacon — the user hands us the report, as today.

// Consecutive misses before a previously-matching selector is considered rotted.
const MISS_STREAK = 10
// ...and it must have been missing this long. Both gates must pass: a burst of
// 10 queries inside one animation frame during a re-render is not rot.
const MISS_MS = 30000

// Names for an element the page itself takes away and puts back: a stream's player goes when the stream ends, is
// gated (mature, region) or the channel is offline, with the page and its chat still up. Its absence says nothing about
// the selector, so a miss here is counted and never reported as rot. (host-canary names the player a required landmark
// on a live page, which is the check that a rename gets caught by.)
const COMES_AND_GOES = new Set(['kick:injected-channel-player'])

/** @type {Map<string, {hits:number, misses:number, streak:number, lastHitAt:number, path:string, reported:boolean, judgedAt?:number}>} */
const _watch = new Map()
/** @type {Map<string, number>} */
const _swallowed = new Map()

/** Page identity for a watcher. A selector that vanishes because the user
 * navigated has not rotted — it is simply not on this page. Comparing the path
 * at hit-time against the path at miss-time is what keeps SPA navigation from
 * generating false reports. */
function _path() {
  try {
    return location.pathname || ''
  } catch (_) {
    return ''
  }
}

function _report(msg, tag) {
  try {
    const r = typeof window !== 'undefined' && window.__hsErrorReporter
    if (!r || typeof r.capture !== 'function') return
    r.capture({
      ts: Date.now(),
      type: 'diag',
      plat: r.plat,
      ver: r.ver,
      url: (() => {
        try {
          return location.href.slice(0, 200)
        } catch (_) {
          return ''
        }
      })(),
      msg,
      stack: tag || '',
    })
  } catch (_) {}
}

// Reports a host-page finding from our own checks (a panel that is no use, a size we refused): once
// per key per page load, and at most this many in all, so the 50-entry ring is never ours alone.
// The panel guard's own keys ('panel-guard:') say a person lost their chat: two of the places are
// theirs, so a page full of other findings can not crowd that line out.
const REPORT_ONCE_MAX = 8
const REPORT_GUARD_ROOM = 2
/** @type {Set<string>} */
const _reportedOnce = new Set()
let _reportedGuard = 0
/**
 * @param {string} key one report per key per page load
 * @param {string} msg
 * @param {string} [tag]
 * @returns {boolean} whether it was written
 */
function hsReportOnce(key, msg, tag) {
  if (_reportedOnce.has(key)) return false
  const guard = key.startsWith('panel-guard:')
  if (
    guard
      ? _reportedGuard >= REPORT_GUARD_ROOM
      : _reportedOnce.size - _reportedGuard >= REPORT_ONCE_MAX - REPORT_GUARD_ROOM
  )
    return false
  _reportedOnce.add(key)
  if (guard) _reportedGuard++
  _report(msg, tag)
  return true
}

function _state(name) {
  let s = _watch.get(name)
  if (!s) {
    s = { hits: 0, misses: 0, streak: 0, lastHitAt: 0, path: '', reported: false }
    _watch.set(name, s)
  }
  return s
}

function _hit(name) {
  const s = _state(name)
  s.hits++
  s.streak = 0
  s.lastHitAt = Date.now()
  s.path = _path()
}

function _miss(name, selectors) {
  const s = _state(name)
  s.misses++
  if (COMES_AND_GOES.has(name)) return
  // Never matched here yet — nothing to conclude. A twitch selector on a kick
  // page misses forever and that is correct, not a defect.
  if (!s.lastHitAt) return
  // Navigated since the last hit: reset rather than accumulate. The selector
  // isn't gone, the page is.
  if (s.path !== _path()) {
    s.streak = 0
    s.lastHitAt = 0
    return
  }
  s.streak++
  if (s.reported) return
  if (s.streak < MISS_STREAK) return
  if (Date.now() - s.lastHitAt < MISS_MS) return
  s.reported = true
  const sel = Array.isArray(selectors) ? selectors.join(' | ') : String(selectors)
  _report(
    `[heatsync] selector stopped matching: ${name} (${s.streak} misses over ${Math.round((Date.now() - s.lastHitAt) / 1000)}s) — ${sel.slice(0, 300)}`,
    `selector-rot:${name}`,
  )
}

// A matched node is judged at most this often per name: the judgement reads a box, and a named site
// can be asked for many times a second.
const JUDGE_MS = 5000

/**
 * Whether a node a named site found is believable. `sane` is a predicate (el, rect) → boolean, or
 * {w:[min,max], h:[min,max]} (either may be left out), which only judges a node that is drawn: a node
 * with no box at all is hidden, and hidden is not wrong.
 * @param {((el: Element, r: {left:number, top:number, width:number, height:number}) => boolean)|{w?:number[], h?:number[]}} sane
 * @param {Element} el
 */
function _isSane(sane, el) {
  const r = el.getBoundingClientRect()
  if (typeof sane === 'function') return !!sane(el, r)
  if (!r.width && !r.height) return true
  const [wMin, wMax] = sane.w || [0, Infinity]
  const [hMin, hMax] = sane.h || [0, Infinity]
  return r.width >= wMin && r.width <= wMax && r.height >= hMin && r.height <= hMax
}

/** Says, once per name, that a named site matched something that is not what it names. */
function _insane(name, el, desc) {
  let box = ''
  try {
    const r = el.getBoundingClientRect()
    box = [r.left, r.top, r.width, r.height].map(Math.round).join(',')
  } catch (_) {}
  const sel = Array.isArray(desc) ? desc.join(' | ') : String(desc || '')
  const what = `${String(el.tagName || '').toLowerCase()}${el.id ? `#${el.id}` : ''}`
  hsReportOnce(
    `insane:${name}`,
    `[heatsync] selector matched but is not sane: ${name} matched ${what} box=[${box}] window=${window.innerWidth}x${window.innerHeight} — ${sel.slice(0, 200)}`,
    `selector-insane:${name}`,
  )
}

/**
 * Record what a named site found, however it found it (a filter on top of the selector, a closest()).
 * A node: counts as a hit, and when `sane` says it is not what the name stands for, says so once. No node:
 * counts as a miss, which reports a selector that matched on this page and stopped. Returns `el`.
 * @param {string} name
 * @param {Element|null|undefined} el
 * @param {Parameters<typeof _isSane>[0]|undefined} [sane]
 * @param {string|string[]} [desc] what to show in the report
 * @returns {Element|null}
 */
function hsCheck(name, el, sane, desc) {
  try {
    if (!el) {
      _miss(name, desc || name)
      return null
    }
    _hit(name)
    if (sane) {
      const s = _state(name)
      const now = Date.now()
      if (!s.judgedAt || now - s.judgedAt >= JUDGE_MS) {
        s.judgedAt = now
        if (!_isSane(sane, el)) _insane(name, el, desc || name)
      }
    }
  } catch (_) {}
  return el || null
}

/**
 * querySelector with a name, so a selector that rots reports itself.
 * Accepts a single selector or an ordered fallback array (same contract as
 * qsArray in src/lib/utils.js — first match wins). `sane`, when given, also
 * reports a match that is the wrong thing (see hsCheck); the node is returned either way.
 * @param {string} name stable identifier for this query site, e.g. 'TWITCH_CHAT_SHELL'
 * @param {string|string[]} selectors
 * @param {ParentNode} [root]
 * @param {Parameters<typeof _isSane>[0]} [sane]
 * @returns {Element|null}
 */
function hsQuery(name, selectors, root, sane) {
  const scope = root || (typeof document !== 'undefined' ? document : null)
  if (!scope) return null
  let el = null
  try {
    if (typeof selectors === 'string') {
      el = scope.querySelector(selectors)
    } else if (Array.isArray(selectors)) {
      for (const sel of selectors) {
        el = scope.querySelector(sel)
        if (el) break
      }
    }
  } catch (_) {
    return null
  }
  return hsCheck(name, el, sane, selectors)
}

/**
 * querySelectorAll counterpart. Returns the results of the FIRST selector that
 * matches anything — fallbacks describe whole markup revisions, they are not
 * merged (same contract as qsaArray in src/lib/utils.js).
 * @param {string} name
 * @param {string|string[]} selectors
 * @param {ParentNode} [root]
 * @returns {NodeListOf<Element>|Element[]}
 */
function hsQueryAll(name, selectors, root) {
  const scope = root || (typeof document !== 'undefined' ? document : null)
  if (!scope) return []
  let out = null
  try {
    if (typeof selectors === 'string') {
      const r = scope.querySelectorAll(selectors)
      out = r.length ? r : null
    } else if (Array.isArray(selectors)) {
      for (const sel of selectors) {
        const r = scope.querySelectorAll(sel)
        if (r.length) {
          out = r
          break
        }
      }
    }
  } catch (_) {
    return []
  }
  try {
    if (out) _hit(name)
    else _miss(name, selectors)
  } catch (_) {}
  return out || []
}

/**
 * Give a swallowed error a name. Counts always (in memory, free); writes to the
 * error buffer only when verbose diagnostics are armed, so the 50-entry ring
 * stays focused on real failures during normal use.
 *
 * Replaces `catch (_) {}` at sites where a throw means a feature stopped —
 * init, transport, selector resolution — not at sites where a throw is expected
 * (DOM ops on a node that may have been removed).
 *
 * @param {unknown} err
 * @param {string} tag stable identifier, e.g. 'yt-native-chat-init'
 */
function swallow(err, tag) {
  try {
    _swallowed.set(tag, (_swallowed.get(tag) || 0) + 1)
    if (typeof window === 'undefined' || window.__hsDiagVerbose !== true) return
    let msg = ''
    try {
      msg = String((err && /** @type {any} */ (err).message) || err || '')
    } catch (_) {
      msg = '(unreadable)'
    }
    _report(`[heatsync] swallowed at ${tag}: ${msg.slice(0, 300)}`, `swallow:${tag}`)
  } catch (_) {}
}

// ── host-page CSP ───────────────────────────────────────────────────────────
//
// We inject images, styles and elements into twitch, kick and youtube — three
// documents whose Content-Security-Policy we do not control and cannot see
// coming. If any of them tightens img-src, whatever we injected that trips it
// simply stops rendering. No error, no exception, no console line we own.
//
// Reading the policy is not enough to predict this: a header can look
// permissive and still kill inline handlers, because a nonce or 'strict-dynamic'
// makes the browser ignore an 'unsafe-inline' that is right there in the policy.
// The securitypolicyviolation event is the only thing that reports what the
// browser ACTUALLY refused.
//
// This project has already lost a day to a CSP that silently froze the data
// layer (a default-src that blocked everything the policy did not list; the
// manifest now holds default-src to 'self' on purpose). That was our own
// policy. This is the half we don't own.

// Host pages generate their own violations constantly (youtube especially), so
// only violations traceable to something WE put on the page are reported.
const CSP_OURS_RE = /(heatsync\.org|7tv\.app|betterttv\.net|frankerfacez\.com|jtvnw\.net|files\.kick\.com)/i
// Hard ceiling on top of per-key dedupe: one broken CDN across a busy page can
// trip the same directive from many elements, and the ring buffer only holds 50.
const CSP_MAX_REPORTS = 8
const _cspSeen = new Set()

/**
 * Did the host page block something we injected, rather than its own business?
 * Pure, so the classification is testable.
 * @param {{blockedURI?: string, sourceFile?: string, disposition?: string}} ev
 * @returns {boolean}
 */
function isOurCspViolation(ev) {
  if (!ev) return false
  // A report-only policy (youtube's img-src) blocks nothing: the image
  // still loads. Claiming it filed "blocked" errors for emotes on screen.
  if (ev.disposition === 'report') return false
  const src = typeof ev.sourceFile === 'string' ? ev.sourceFile : ''
  if (src.includes('chrome-extension://') || src.includes('moz-extension://')) return true
  const blocked = typeof ev.blockedURI === 'string' ? ev.blockedURI : ''
  // 'inline' / 'eval' / 'data' carry no host — without an extension sourceFile
  // there is nothing tying them to us, and claiming them would drown the buffer
  // in the host page's own violations.
  if (!blocked?.includes('://')) return false
  return CSP_OURS_RE.test(blocked)
}

/** Stable dedupe key: one report per directive per blocked origin. */
function _cspKey(ev) {
  const directive = ev?.effectiveDirective || ev?.violatedDirective || '?'
  let origin = ''
  try {
    origin = new URL(ev.blockedURI).origin
  } catch (_) {
    origin = String(ev?.blockedURI || '?')
  }
  return `${directive}|${origin}`
}

function _onCspViolation(ev) {
  try {
    if (!isOurCspViolation(ev)) return
    if (_cspSeen.size >= CSP_MAX_REPORTS) return
    const key = _cspKey(ev)
    if (_cspSeen.has(key)) return
    _cspSeen.add(key)
    _report(
      `[heatsync] host page CSP blocked one of ours: ${key} (${String(ev.blockedURI).slice(0, 200)})`,
      `csp:${key}`,
    )
  } catch (_) {}
}

// Installed only where a report can actually be written — the MAIN-world copy of
// this bundle sees the same violations but has no chrome.storage, so letting it
// listen would double-count into a sink it cannot reach.
try {
  if (
    typeof document !== 'undefined' &&
    typeof window !== 'undefined' &&
    !window.__hsCspWatch &&
    typeof chrome !== 'undefined' &&
    typeof chrome?.storage?.local?.set === 'function'
  ) {
    window.__hsCspWatch = true
    document.addEventListener('securitypolicyviolation', _onCspViolation)
  }
} catch (_) {}

/** Snapshot for the debug probe / console. Read-only. */
function diagSnapshot() {
  /** @type {Record<string, unknown>} */
  const selectors = {}
  for (const [name, s] of _watch) {
    // Only the interesting ones: something that has ever missed after matching.
    if (!s.misses) continue
    selectors[name] = {
      hits: s.hits,
      misses: s.misses,
      streak: s.streak,
      reported: s.reported,
      lastHitAt: s.lastHitAt,
    }
  }
  /** @type {Record<string, number>} */
  const swallowed = {}
  for (const [tag, n] of _swallowed) swallowed[tag] = n
  return { selectors, swallowed, csp: [..._cspSeen] }
}

// Console handle: __hsDiag.snapshot() to read counters, __hsDiag.verbose(true)
// to start writing swallowed-error tags into the error buffer. __hsDiag is
// ALSO the multichat ring-writer function (bootstrap.js), and the two scripts
// load in either order — so attach onto whatever is there, never replace it.
function installDiagHandle(w) {
  const handle = {
    snapshot: diagSnapshot,
    verbose: (/** @type {boolean} */ on) => {
      w.__hsDiagVerbose = on !== false
      return w.__hsDiagVerbose
    },
  }
  const cur = w.__hsDiag
  if (typeof cur === 'function') Object.assign(cur, handle)
  else w.__hsDiag = handle
}
try {
  if (typeof window !== 'undefined') installDiagHandle(window)
} catch (_) {}

export {
  CSP_MAX_REPORTS,
  diagSnapshot,
  hsCheck,
  hsQuery,
  hsQueryAll,
  hsReportOnce,
  installDiagHandle,
  isOurCspViolation,
  MISS_MS,
  MISS_STREAK,
  swallow,
}
