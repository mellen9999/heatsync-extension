/**
 * The extension's finders, run on the real shape of each host's page.
 *
 * tests/fixtures/host/<host>.skeleton.json is what the live canary (scripts/canary) saw on the real
 * page: every node the extension looks for, its ancestors, class tokens, computed position /
 * pointer-events / visibility and box. It is built here in happy-dom with those boxes handed in (it
 * does no layout), and the REAL functions out of src/multichat run on it: the top-bar finder, the
 * kick panel's offset, the kick sidebar and chatroom reads, twitch's two nav reads, youtube's bar.
 * Each answer must be sane, and equal what a person sees (the bar's own edge).
 *
 * broken/ holds the two shapes kick had on 12-17 (a page-wide wrapper with "navbar" in its class
 * list ahead of the bar; a see-through blur layer ahead of a header): the finders of the day fail
 * them, today's pass. HOST_SRC_DIR=<dir with kick-host.js, chat-position.js, twitch-host.js> runs
 * the same test on an older copy of the source, to see it fail.
 *
 * No date in here: this suite gates every push and release. How old each skeleton is, is said (and
 * paged once past 21 days) by the host canary run, scripts/canary/page.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { realBar } from '../scripts/canary/landmarks.ts'

const SRC = process.env.HOST_SRC_DIR || join(import.meta.dir, '..', 'src', 'multichat')
const FIX = join(import.meta.dir, 'fixtures', 'host')

// The finders are carved out of the real source files and run as they are. What a finder uses
// (another function, a flag, a constant) is found by walking the names its text mentions and
// pulling each one's top-level declaration from the files next to it, so the next helper a
// finder grows is picked up with no list to edit. A name nothing declares is a global the page
// gives (document, Math ...) or a thing this harness does not know: the second says so by name.
const FILES = readdirSync(SRC)
  .filter((f) => f.endsWith('.js'))
  .sort()
  .map((f) => readFileSync(join(SRC, f), 'utf8'))
/** the harness's own: a page, its window, the page's errors (recorded, never sent); hsCheck gives the node back either way, as the real one does */
const PROVIDED = new Set([
  'isKick',
  'hostPlatform',
  'chatPosition',
  'applyPlatformPositionOverrides',
  'hsReportOnce',
  'hsCheck',
  'document',
  'innerWidth',
  'innerHeight',
  'getComputedStyle',
  'ResizeObserver',
  'hsQuery',
  'hsQueryAll',
  'cleanup',
  'reports',
])

/** name -> text of its top-level declaration (a function, or a const / let up to the next top-level line) */
const DECLS = (() => {
  const out = new Map()
  for (const src of FILES) {
    const re = /^(?:async\s+)?function\s+([\w$]+)\s*\(|^(?:const|let|var)\s+([\w$]+)\b/gm
    for (let m = re.exec(src); m; m = re.exec(src)) {
      const name = m[1] || m[2]
      if (out.has(name)) continue
      const end = m[1]
        ? src.indexOf('\n}\n', m.index) + 3
        : (/\n(?=[A-Za-z/@])/g.exec(src.slice(m.index + 1)) ?? { index: src.length - m.index - 1 }).index + m.index + 1
      out.set(name, src.slice(m.index, end > m.index ? end : src.length))
    }
  }
  return out
})()

/** the names a piece of code mentions, comments and strings left out */
const mentions = (code) =>
  new Set(
    code
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/.*$/gm, ' ')
      .replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''")
      .match(/[A-Za-z_$][\w$]*/g) ?? [],
  )

/**
 * the finders' own text plus every top-level thing they use, each after what it needs (a const
 * that reads another const must come second; functions hoist, so their order does not matter)
 */
function carve(roots) {
  const seen = new Set()
  const out = []
  const visit = (name) => {
    if (seen.has(name) || PROVIDED.has(name) || !DECLS.has(name)) return
    seen.add(name)
    for (const m of mentions(DECLS.get(name))) visit(m)
    out.push(DECLS.get(name))
  }
  for (const r of roots) visit(r)
  return out.join('\n')
}
const FINDERS = [
  'KICK_TOP_BAR',
  'hostTopBar',
  'hostTopBarBottom',
  'getKickSidebarWidth',
  'updateKickTopNavHeight',
  'setupKickTopNavObserver',
  'kickPageHidden',
  'kickChatroom',
  'updateTwitchSideNavWidth',
  'updateTwitchTopNavHeight',
]
const BODY = carve(FINDERS)
// the bar selector the player's size uses for the same bar (chat-position.js, kick branch)
const PLAYER_BAR_SEL =
  /theatreMode \? 0 : hostTopBarBottom\(('[^']*')/.exec(FILES.join('\n'))?.[1] ?? '\'nav, [class*="navbar"]\''

let win
afterEach(() => win?.happyDOM.close())

/** the skeleton as a page: elements in page order, boxes and computed styles handed in */
function page(sk) {
  win = new Window()
  const doc = win.document
  const els = sk.nodes.map((n) => {
    const e = doc.createElement(n.tag)
    if (n.id) e.id = n.id
    if (n.cls.length) e.setAttribute('class', n.cls.join(' '))
    const [x, y, w, h] = n.box
    e.getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h })
    Object.defineProperty(e, 'offsetWidth', { value: w })
    return e
  })
  sk.nodes.forEach((n, i) => {
    ;(n.parent === null ? doc.body : els[n.parent]).appendChild(els[i])
  })
  const style = new Map(
    sk.nodes.map((n, i) => [els[i], { pointerEvents: n.pe, visibility: n.vis, display: '', position: n.pos }]),
  )
  const watched = []
  class RO {
    observe(el) {
      watched.push(els.indexOf(el))
    }
    disconnect() {}
  }
  const host = sk.host
  const reports = []
  const raw = new Function(
    'document',
    'innerWidth',
    'innerHeight',
    'getComputedStyle',
    'ResizeObserver',
    'hsQuery',
    'hsQueryAll',
    'cleanup',
    'reports',
    `const isKick = ${host === 'kick'}
const hostPlatform = '${host}'
const chatPosition = 'right'
function applyPlatformPositionOverrides() {}
function hsReportOnce(key, msg) { reports.push(msg) }
function hsCheck(name, el) { return el }
${BODY}
// both start unread, so a read that equals the file's own starting number is still seen as a change
if (typeof _twitchTopNavH !== 'undefined') _twitchTopNavH = -1
if (typeof _twitchSideNavW !== 'undefined') _twitchSideNavW = -1
const has = (f) => (typeof f === 'function' ? f : null)
return {
  topBarBottom: has(hostTopBarBottom),
  sidebar: has(getKickSidebarWidth),
  setupKickTop: has(setupKickTopNavObserver),
  chatroom: has(kickChatroom),
  twitchSide: has(updateTwitchSideNavWidth),
  twitchTop: has(updateTwitchTopNavHeight),
}`,
  )(
    doc,
    sk.viewport[0],
    sk.viewport[1],
    (e) => style.get(e),
    RO,
    (_name, sel) =>
      []
        .concat(sel)
        .map((s) => doc.querySelector(s))
        .find(Boolean) ?? null,
    // the first selector that matches anything wins, as src/lib/diag.js hsQueryAll does
    (_name, sel) => {
      for (const q of [].concat(sel)) {
        const r = doc.querySelectorAll(q)
        if (r.length) return r
      }
      return []
    },
    { trackObserver() {} },
    reports,
  )
  // a name the finder uses that the source files do not declare: say so by name, not as a bare ReferenceError
  const api = {}
  for (const [k, f] of Object.entries(raw)) {
    api[k] =
      f &&
      ((...a) => {
        try {
          return f(...a)
        } catch (e) {
          if (e instanceof ReferenceError)
            throw new Error(
              `the finder now uses ${/(\S+) is not defined/.exec(e.message)?.[1] ?? e.message}, which the harness could not find: declare it in src/multichat or give it to the harness (tests/host-skeleton-replays.test.js)`,
            )
          throw e
        }
      })
  }
  const root = () => doc.documentElement.style
  return {
    api,
    reports,
    doc,
    els,
    watched,
    nodes: sk.nodes,
    root,
    var: (v) => Number.parseFloat(root().getPropertyValue(v)),
  }
}

const load = (f) => JSON.parse(readFileSync(join(FIX, f), 'utf8'))
const nodesOf = (sk, name) => sk.landmarks[name].map((i) => sk.nodes[i])

describe('the real finders on the real page', () => {
  const kick = load('kick.skeleton.json')
  const bar = realBar(kick, nodesOf(kick, 'topBar'))

  test('kick: the panel starts at the real bar, and that bar is the one watched', () => {
    const p = page(kick)
    p.api.setupKickTop()
    expect(bar).not.toBeNull()
    expect(p.var('--hs-kick-topnav-h')).toBe(bar.box[1] + bar.box[3])
    expect(p.var('--hs-kick-topnav-h')).toBeLessThanOrEqual(200)
    expect(p.watched.map((i) => p.nodes[i].box[3])).toEqual([bar.box[3]])
  })

  test("kick: the player's size reads the same bar", () => {
    const p = page(kick)
    expect(p.api.topBarBottom(PLAYER_BAR_SEL.slice(1, -1))).toBe(bar.box[1] + bar.box[3])
  })

  test('kick: the sidebar is read at its own width, a sane one, and the chatroom is found', () => {
    const p = page(kick)
    const sidebar = nodesOf(kick, 'sidebar')[0]
    expect(p.api.sidebar()).toBe(sidebar.box[2])
    expect(p.api.sidebar()).toBeLessThanOrEqual(400)
    expect(p.api.chatroom()?.id).toBe('channel-chatroom')
  })

  test('twitch: both nav reads are the nav boxes themselves, a sane size', () => {
    const tw = load('twitch.skeleton.json')
    const p = page(tw)
    p.api.twitchTop()
    p.api.twitchSide()
    const top = nodesOf(tw, 'topBar')[0]
    const side = nodesOf(tw, 'sideNav')[0]
    expect(p.var('--hs-twitch-topnav-h')).toBe(top.box[3])
    expect(p.var('--hs-twitch-topnav-h')).toBeLessThanOrEqual(200)
    expect(p.var('--hs-twitch-sidenav-w')).toBe(side.box[2])
    expect(p.var('--hs-twitch-sidenav-w')).toBeLessThanOrEqual(400)
  })

  test("youtube: the player's top is where the bar ends", () => {
    const yt = load('youtube.skeleton.json')
    const p = page(yt)
    const bar = nodesOf(yt, 'topBar')[0]
    expect(p.api.topBarBottom('#masthead-container')).toBe(bar.box[1] + bar.box[3])
  })
})

describe('the two shapes kick had on 12-17', () => {
  for (const [file, ends, what] of [
    [
      'kick-1217-wrapper.skeleton.json',
      60,
      "a page-wide wrapper with navbar in its class list ahead of the bar: the panel's top at the bottom of the window",
    ],
    [
      'kick-1217-blur.skeleton.json',
      80,
      'a see-through blur layer taller than the bar, ahead of it: the panel 36px under the bar',
    ],
  ]) {
    test(what, () => {
      const p = page(load(join('broken', file)))
      p.api.setupKickTop()
      expect(p.var('--hs-kick-topnav-h')).toBe(ends)
      expect(p.api.topBarBottom(PLAYER_BAR_SEL.slice(1, -1))).toBe(ends)
    })
  }
})
