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
 * A skeleton older than 21 days fails with how to refresh it: a page that moved on is a page the
 * finders were never run against.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { realBar } from '../scripts/canary/landmarks.ts'

const SRC = process.env.HOST_SRC_DIR || join(import.meta.dir, '..', 'src', 'multichat')
const FIX = join(import.meta.dir, 'fixtures', 'host')
const read = (f) => readFileSync(join(SRC, f), 'utf8')
/** one top-level function's text, '' when the file has none by that name */
function fn(src, name) {
  const s = src.indexOf(`function ${name}(`)
  return s === -1 ? '' : src.slice(s, src.indexOf('\n}\n', s) + 3)
}
const POS = read('chat-position.js')
const KICK = read('kick-host.js')
const TWITCH = read('twitch-host.js')
// the bar selector kick's panel offset uses (a named constant since 12-17; a literal in the call before)
const KICK_TOP_BAR = /^const KICK_TOP_BAR = .*$/m.exec(KICK)?.[0] ?? ''
// the selector the player's size uses for the same bar (chat-position.js, kick branch)
const PLAYER_BAR_SEL = /theatreMode \? 0 : hostTopBarBottom\(('[^']*')\)/.exec(POS)?.[1] ?? '\'nav, [class*="navbar"]\''
const BODY = [
  KICK_TOP_BAR,
  fn(POS, 'hostTopBar'),
  fn(POS, 'hostTopBarBottom'),
  fn(KICK, 'getKickSidebarWidth'),
  fn(KICK, 'updateKickTopNavHeight'),
  fn(KICK, 'setupKickTopNavObserver'),
  fn(KICK, 'kickPageHidden'),
  fn(KICK, 'kickChatroom'),
  fn(TWITCH, 'updateTwitchSideNavWidth'),
  fn(TWITCH, 'updateTwitchTopNavHeight'),
].join('\n')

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
  const api = new Function(
    'document',
    'innerHeight',
    'getComputedStyle',
    'ResizeObserver',
    'hsQuery',
    'cleanup',
    `const isKick = ${host === 'kick'}
const hostPlatform = '${host}'
const chatPosition = 'right'
const TWITCH_SIDE_NAV_WIDTH = 240
let _kickTopNavObs = null
let _kickTopNavH = 60
let _twitchSideNavW = 0
let _twitchTopNavH = -1
function applyPlatformPositionOverrides() {}
${BODY}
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
    sk.viewport[1],
    (e) => style.get(e),
    RO,
    (_name, sel) =>
      []
        .concat(sel)
        .map((s) => doc.querySelector(s))
        .find(Boolean) ?? null,
    { trackObserver() {} },
  )
  const root = () => doc.documentElement.style
  return { api, doc, els, watched, nodes: sk.nodes, root, var: (v) => Number.parseFloat(root().getPropertyValue(v)) }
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

describe('a record of the page is not left to age', () => {
  const day = 86_400_000
  for (const f of readdirSync(FIX).filter((x) => x.endsWith('.skeleton.json'))) {
    test(`${f} is under 21 days old`, () => {
      const sk = load(f)
      const age = Math.floor((Date.now() - Date.parse(`${sk.taken}T00:00:00Z`)) / day)
      expect(
        age,
        `${f} was taken ${sk.taken}, ${age} days ago. The finders were last run against a page that has since moved on. Refresh it: on a machine with the built extension run \`bun run build.js chrome --no-test && bun scripts/canary/snapshot.ts\` (live pages, signed out, read-only), read what changed in the diff of tests/fixtures/host/, and commit it.`,
      ).toBeLessThanOrEqual(21)
    })
  }
})
