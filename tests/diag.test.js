import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CSP_MAX_REPORTS,
  diagSnapshot,
  hsQuery,
  hsQueryAll,
  installDiagHandle,
  isOurCspViolation,
  MISS_MS,
  MISS_STREAK,
  swallow,
} from '../src/lib/diag.js'

// Behaviour test, not a source-text contract: it drives the real module against
// a fake DOM and a fake clock. The whole point of diag.js is that it must never
// cry wolf — a false "selector stopped matching" report is worse than none,
// because it burns the one signal a real user hands us.

/** Minimal ParentNode stand-in. `map` is selector → element (or null). */
function fakeRoot(map) {
  return {
    querySelector(sel) {
      return map[sel] || null
    },
    querySelectorAll(sel) {
      const el = map[sel]
      return el ? [el] : []
    },
  }
}

let captured = []
let now = 0
const _realDateNow = Date.now

beforeEach(() => {
  captured = []
  now = 1_000_000
  Date.now = () => now
  globalThis.window = {
    __hsErrorReporter: {
      capture: (rec) => captured.push(rec),
      ver: '9.9.9',
      plat: 'twitch',
    },
  }
  globalThis.location = { pathname: '/somechannel', href: 'https://twitch.tv/somechannel' }
})

afterEach(() => {
  Date.now = _realDateNow
  globalThis.window = undefined
  globalThis.location = undefined
})

/** Drive `name` past both gates: streak AND elapsed time. */
function rot(name, sel, root) {
  now += MISS_MS + 1
  for (let i = 0; i < MISS_STREAK; i++) hsQuery(name, sel, root)
}

describe('hsQuery', () => {
  test('returns the element and reports nothing while the selector matches', () => {
    const el = { tag: 'div' }
    const root = fakeRoot({ '.ok': el })
    for (let i = 0; i < 50; i++) expect(hsQuery('t:ok', '.ok', root)).toBe(el)
    expect(captured).toHaveLength(0)
  })

  test('walks a fallback array and stops at the first match', () => {
    const el = { tag: 'div' }
    const root = fakeRoot({ '.second': el })
    expect(hsQuery('t:fallback', ['.first', '.second', '.third'], root)).toBe(el)
    expect(captured).toHaveLength(0)
  })

  test('a selector that NEVER matched is never reported', () => {
    // A twitch selector on a kick page misses forever — correct, not a defect.
    const root = fakeRoot({})
    rot('t:never', '.nope', root)
    rot('t:never', '.nope', root)
    expect(captured).toHaveLength(0)
    expect(diagSnapshot().selectors['t:never'].reported).toBe(false)
  })

  test("a stream's player that goes away on its page is not rot", () => {
    // the player leaves with the stream (ended, offline, a mature or region gate) while the page and its chat stay
    const live = fakeRoot({ '#injected-channel-player': { tag: 'div' } })
    const gone = fakeRoot({})
    hsQuery('kick:injected-channel-player', '#injected-channel-player', live)
    rot('kick:injected-channel-player', '#injected-channel-player', gone)
    rot('kick:injected-channel-player', '#injected-channel-player', gone)
    expect(captured).toHaveLength(0)
    expect(diagSnapshot().selectors['kick:injected-channel-player'].misses).toBeGreaterThan(0)
  })

  test('a never-matched selector is not reported even when the path is unreadable', () => {
    // Isolates the `!lastHitAt` guard specifically. With a readable path the
    // navigation guard incidentally covers this case, so it has to be tested
    // where _path() returns the same empty string at hit-time and miss-time.
    globalThis.location = { pathname: '', href: '' }
    const root = fakeRoot({})
    rot('t:nopath', '.nope', root)
    rot('t:nopath', '.nope', root)
    expect(captured).toHaveLength(0)
  })

  test('reports once when a previously-matching selector rots', () => {
    const el = { tag: 'div' }
    const live = fakeRoot({ '.shell': el })
    const dead = fakeRoot({})
    hsQuery('t:shell', '.shell', live)
    rot('t:shell', '.shell', dead)
    expect(captured).toHaveLength(1)
    expect(captured[0].msg).toContain('selector stopped matching: t:shell')
    expect(captured[0].msg).toContain('.shell')
    expect(captured[0].stack).toBe('selector-rot:t:shell')
    expect(captured[0].type).toBe('diag')
    expect(captured[0].ver).toBe('9.9.9')
  })

  test('never reports the same selector twice', () => {
    const live = fakeRoot({ '.shell': {} })
    const dead = fakeRoot({})
    hsQuery('t:once', '.shell', live)
    rot('t:once', '.shell', dead)
    rot('t:once', '.shell', dead)
    rot('t:once', '.shell', dead)
    expect(captured).toHaveLength(1)
  })

  test('a long miss streak inside the time window does not report', () => {
    // A re-render can burn the streak in one frame. Time is the second gate.
    const live = fakeRoot({ '.shell': {} })
    const dead = fakeRoot({})
    hsQuery('t:burst', '.shell', live)
    for (let i = 0; i < MISS_STREAK * 5; i++) hsQuery('t:burst', '.shell', dead)
    expect(captured).toHaveLength(0)
  })

  test('a long elapsed time with a short streak does not report', () => {
    const live = fakeRoot({ '.shell': {} })
    const dead = fakeRoot({})
    hsQuery('t:slow', '.shell', live)
    now += MISS_MS * 10
    for (let i = 0; i < MISS_STREAK - 1; i++) hsQuery('t:slow', '.shell', dead)
    expect(captured).toHaveLength(0)
  })

  test('navigating away resets instead of accumulating', () => {
    // The selector is not gone, the page is. This is the guard that keeps SPA
    // navigation from generating a false rot report on every channel hop.
    const live = fakeRoot({ '.shell': {} })
    const dead = fakeRoot({})
    hsQuery('t:nav', '.shell', live)
    globalThis.location.pathname = '/otherchannel'
    rot('t:nav', '.shell', dead)
    rot('t:nav', '.shell', dead)
    expect(captured).toHaveLength(0)
  })

  test('a hit resets the streak', () => {
    const live = fakeRoot({ '.shell': {} })
    const dead = fakeRoot({})
    hsQuery('t:reset', '.shell', live)
    now += MISS_MS + 1
    for (let i = 0; i < MISS_STREAK - 1; i++) hsQuery('t:reset', '.shell', dead)
    hsQuery('t:reset', '.shell', live)
    rot('t:reset', '.shell', dead)
    // Streak restarted from zero at the hit, so this run reports — but only
    // after a full fresh streak, never on the leftovers from the last one.
    expect(captured).toHaveLength(1)
  })

  test('survives a throwing scope and a missing reporter', () => {
    const bad = {
      querySelector() {
        throw new Error('detached')
      },
    }
    expect(hsQuery('t:throw', '.x', bad)).toBe(null)
    globalThis.window = undefined
    const dead = fakeRoot({})
    const live = fakeRoot({ '.shell': {} })
    hsQuery('t:noreporter', '.shell', live)
    expect(() => rot('t:noreporter', '.shell', dead)).not.toThrow()
  })
})

describe('hsQueryAll', () => {
  test('returns the first selector that matches anything', () => {
    const el = { tag: 'li' }
    const root = fakeRoot({ '.b': el })
    expect(hsQueryAll('t:all', ['.a', '.b'], root)).toEqual([el])
    expect(captured).toHaveLength(0)
  })

  test('an empty result counts as a miss', () => {
    const live = fakeRoot({ '.rows': {} })
    const dead = fakeRoot({})
    hsQueryAll('t:allrot', '.rows', live)
    now += MISS_MS + 1
    for (let i = 0; i < MISS_STREAK; i++) hsQueryAll('t:allrot', '.rows', dead)
    expect(captured).toHaveLength(1)
    expect(captured[0].msg).toContain('t:allrot')
  })

  test('returns an array, never null, when nothing matches', () => {
    expect(hsQueryAll('t:empty', '.gone', fakeRoot({}))).toEqual([])
  })
})

describe('swallow', () => {
  test('counts without reporting when verbose is off', () => {
    swallow(new Error('boom'), 'unit:quiet')
    swallow(new Error('boom'), 'unit:quiet')
    expect(captured).toHaveLength(0)
    expect(diagSnapshot().swallowed['unit:quiet']).toBe(2)
  })

  test('reports when verbose is armed', () => {
    globalThis.window.__hsDiagVerbose = true
    swallow(new Error('boom'), 'unit:loud')
    expect(captured).toHaveLength(1)
    expect(captured[0].msg).toContain('swallowed at unit:loud')
    expect(captured[0].msg).toContain('boom')
  })

  test('never throws on an unreadable error', () => {
    globalThis.window.__hsDiagVerbose = true
    const hostile = {
      get message() {
        throw new Error('nope')
      },
    }
    expect(() => swallow(hostile, 'unit:hostile')).not.toThrow()
    expect(diagSnapshot().swallowed['unit:hostile']).toBe(1)
  })
})

describe('host-page CSP violations', () => {
  // We inject into three documents whose CSP we do not control. Those pages
  // generate a constant stream of their OWN violations (youtube especially), so
  // the classifier is the whole feature: claim too much and the 50-entry ring
  // buffer fills with someone else's problems, claim too little and a tightened
  // img-src kills emote rendering silently.

  test('claims a blocked emote CDN', () => {
    for (const uri of [
      'https://cdn.7tv.app/emote/1234/2x.webp',
      'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0',
      'https://cdn.betterttv.net/emote/abc/2x',
      'https://cdn.frankerfacez.com/emote/1/2',
      'https://files.kick.com/emotes/9/fullsize',
      'https://cdn.heatsync.org/e/abc.webp',
    ]) {
      expect(isOurCspViolation({ blockedURI: uri }), uri).toBe(true)
    }
  })

  test('claims anything sourced from the extension itself', () => {
    expect(isOurCspViolation({ blockedURI: 'inline', sourceFile: 'chrome-extension://abc/content.js' })).toBe(true)
    expect(isOurCspViolation({ blockedURI: 'eval', sourceFile: 'moz-extension://abc/content.js' })).toBe(true)
  })

  test("does NOT claim the host page's own violations", () => {
    expect(isOurCspViolation({ blockedURI: 'https://www.google-analytics.com/x.js' })).toBe(false)
    expect(isOurCspViolation({ blockedURI: 'https://i.ytimg.com/vi/x/hq.jpg' })).toBe(false)
    expect(isOurCspViolation({ blockedURI: 'https://assets.twitch.tv/x.js' })).toBe(false)
  })

  test('does not claim host-page inline/eval it cannot trace to us', () => {
    // With no extension sourceFile there is nothing tying these to us, and
    // youtube trips them constantly.
    expect(isOurCspViolation({ blockedURI: 'inline', sourceFile: 'https://www.youtube.com/' })).toBe(false)
    expect(isOurCspViolation({ blockedURI: 'eval' })).toBe(false)
    expect(isOurCspViolation({ blockedURI: 'data' })).toBe(false)
  })

  test('does not claim a report-only policy: it blocked nothing', () => {
    // youtube ships img-src as report-only; the emote still drew
    const uri = 'https://static-cdn.jtvnw.net/emoticons/v2/1/default/dark/1.0'
    expect(isOurCspViolation({ blockedURI: uri, disposition: 'report' })).toBe(false)
    expect(isOurCspViolation({ blockedURI: uri, disposition: 'enforce' })).toBe(true)
  })

  test('survives junk input', () => {
    expect(isOurCspViolation(null)).toBe(false)
    expect(isOurCspViolation({})).toBe(false)
    expect(isOurCspViolation({ blockedURI: 42, sourceFile: {} })).toBe(false)
  })

  test('the report ceiling is small enough not to swamp a 50-entry buffer', () => {
    expect(CSP_MAX_REPORTS).toBeLessThanOrEqual(10)
  })
})

describe('diag is actually wired, not just shipped', () => {
  // swallow() and hsQuery() are bundled into every content script. Shipping an
  // instrumentation helper that nothing calls is worse than not having it: it
  // reads as covered.
  const SRC = (rel) => readFileSync(join(import.meta.dir, '..', rel), 'utf8')

  test('swallow() has real call sites', () => {
    const files = [
      'src/content/content.js',
      'src/multichat/bootstrap.js',
      'src/multichat/kick-host.js',
      'src/multichat/feed-embed.js',
    ]
    const tags = new Set()
    for (const f of files) {
      for (const m of SRC(f).matchAll(/swallow\(\w+, '([a-z0-9-]+)'\)/g)) tags.add(m[1])
    }
    // Each tag names one failure whose only symptom would otherwise be a
    // feature quietly not working.
    expect(tags.size).toBeGreaterThanOrEqual(3)
    expect(tags).toContain('feed-player-observe')
  })

  test('hsQuery() is wired into every platform host adapter', () => {
    for (const f of ['twitch-host.js', 'kick-host.js', 'youtube-host.js', 'native-tap.js']) {
      expect(SRC(`src/multichat/${f}`), f).toContain('hsQuery(')
    }
  })

  test('the two busy-listener copies stay instrumented together', () => {
    // content.js and bootstrap.js carry the same block; this repo's recorded
    // bug shape is one copy of a duplicated thing drifting.
    expect(SRC('src/content/content.js')).toContain("swallow(e, 'busy-listener-content')")
    expect(SRC('src/multichat/bootstrap.js')).toContain("swallow(e, 'busy-listener-multichat')")
  })
})

describe('__hsDiag handle survives either load order', () => {
  const ringFn = () => function hsDiag() {}

  test('diag.js after bootstrap: ring function stays, gains snapshot/verbose', () => {
    const w = { __hsDiag: ringFn() }
    const fn = w.__hsDiag
    installDiagHandle(w)
    expect(w.__hsDiag).toBe(fn)
    expect(w.__hsDiag.snapshot).toBe(diagSnapshot)
    expect(w.__hsDiag.verbose(true)).toBe(true)
  })

  test('diag.js alone: plain handle', () => {
    const w = {}
    installDiagHandle(w)
    expect(typeof w.__hsDiag.snapshot).toBe('function')
  })

  test('bootstrap after diag.js: the exact bootstrap lines keep snapshot/verbose', () => {
    const src = readFileSync(join(import.meta.dir, '../src/multichat/bootstrap.js'), 'utf8')
    const m = src.match(
      /(if \(window\.__hsDiag && typeof window\.__hsDiag === 'object'\)[^\n]*\nwindow\.__hsDiag = hsDiag)/,
    )
    expect(m).not.toBeNull()
    const w = {}
    installDiagHandle(w)
    const hsDiag = () => {}
    new Function('window', 'hsDiag', m[1])(w, hsDiag)
    expect(w.__hsDiag).toBe(hsDiag)
    expect(w.__hsDiag.snapshot).toBe(diagSnapshot)
    expect(typeof w.__hsDiag.verbose).toBe('function')
  })
})
