/**
 * diag.js saw a selector that matched and then stopped; it could not see one that matched the WRONG node
 * (12-17: kick's page wrapper took "navbar" into its class list, matched as the top bar, and the panel was 0px
 * tall; the selector never missed, so nothing was said). A named site can say what it expects (a size range or a
 * predicate); a match that is not that is reported once through the same ring, and the node is returned as before.
 * The named kick reads run as written from src/multichat/kick-host.js and chat-position.js.
 */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { hsCheck, hsQuery, hsQueryAll, hsReportOnce } from '../src/lib/diag.js'

let captured = []
let now = 2_000_000
const realNow = Date.now
let win
beforeEach(() => {
  captured = []
  now += 10 * 60 * 1000
  Date.now = () => now
  globalThis.window = {
    __hsErrorReporter: { capture: (r) => captured.push(r), ver: '1', plat: 'kick' },
    innerWidth: 1600,
    innerHeight: 900,
  }
  globalThis.location = { pathname: '/somechannel', href: 'https://kick.com/somechannel' }
})
afterEach(() => {
  Date.now = realNow
  globalThis.window = undefined
  globalThis.location = undefined
  win?.happyDOM.close()
})

/** a node with the box the browser would give it */
const node = (id, w, h, left = 0, top = 0) => ({
  id,
  tagName: 'DIV',
  getBoundingClientRect: () => ({ left, top, width: w, height: h, right: left + w, bottom: top + h }),
})
const root = (map) => ({
  querySelector: (s) => map[s] || null,
  querySelectorAll: (s) => (map[s] ? [map[s]] : []),
})
const insane = () => captured.filter((c) => c.msg.includes('matched but is not sane'))

test('a match that is the wrong size is reported once, and the node is still returned', () => {
  const wrap = node('wrap', 1260, 900)
  const r = root({ nav: wrap })
  const got = hsQuery('kick:top-bar', 'nav', r, { h: [0, 200] })
  expect(got).toBe(wrap)
  expect(insane()).toHaveLength(1)
  expect(insane()[0].msg).toContain('kick:top-bar')
  expect(insane()[0].msg).toContain('box=[0,0,1260,900]')
  expect(insane()[0].msg).toContain('window=1600x900')
  expect(insane()[0].stack).toBe('selector-insane:kick:top-bar')
  now += 6000
  hsQuery('kick:top-bar', 'nav', r, { h: [0, 200] })
  expect(insane()).toHaveLength(1) // once per name per page load
})

test('a match that is the right size, or not drawn at all, is not reported', () => {
  hsQuery('a', 'x', root({ x: node('x', 1600, 80) }), { h: [0, 200] })
  hsQuery('b', 'x', root({ x: node('x', 0, 0) }), { h: [0, 200] }) // hidden is not wrong
  expect(insane()).toEqual([])
})

test('a predicate is judged on a node that is not drawn too', () => {
  hsQuery('p', 'x', root({ x: node('x', 0, 0) }), () => false)
  expect(insane()).toHaveLength(1)
})

test('a site with no check behaves as before', () => {
  expect(hsQuery('c', 'x', root({ x: node('x', 1600, 900) }))).not.toBeNull()
  expect(insane()).toEqual([])
})

test('a node found by the caller (a filter, a closest) counts as a hit, and a miss after it is rot', () => {
  const r = root({})
  hsCheck('k:site', node('m', 800, 600), undefined, 'main')
  for (let i = 0; i < 12; i++) hsCheck('k:site', null, undefined, 'main')
  now += 31000
  hsCheck('k:site', null, undefined, 'main')
  expect(captured.some((c) => c.msg.includes('selector stopped matching: k:site'))).toBe(true)
  expect(r).toBeTruthy()
})

// ---- the named kick reads, as written ----
const read = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')
const fn = (src, name) => {
  const s = src.indexOf(`function ${name}(`)
  return s === -1 ? '' : src.slice(s, src.indexOf('\n}\n', s) + 3)
}
const KICK = read('kick-host.js')
const POS = read('chat-position.js')

function kickPage(html, boxes, size = [1600, 900]) {
  win = new Window()
  win.document.body.innerHTML = html
  for (const [id, b] of Object.entries(boxes))
    win.document.getElementById(id).getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      ...b,
      right: b.width,
      bottom: b.height,
    })
  globalThis.window.innerWidth = size[0]
  globalThis.window.innerHeight = size[1]
  return new Function(
    'document',
    'hsCheck',
    'hsQueryAll',
    'hsReportOnce',
    'innerWidth',
    'innerHeight',
    `${fn(KICK, 'kickPageHidden')}\n${fn(KICK, 'kickChatroom')}\n${fn(KICK, 'kickChatroomSane')}\n${fn(KICK, 'kickPlayerSane')}\nreturn { kickChatroom, kickPlayerSane }`,
  )(win.document, hsCheck, hsQueryAll, hsReportOnce, size[0], size[1])
}

test("kick's chatroom: a page wrapper that took its id is reported, the real 340px column is not", () => {
  const wrong = kickPage('<div id="channel-chatroom"></div>', { 'channel-chatroom': { width: 1500, height: 900 } })
  expect(wrong.kickChatroom()).not.toBeNull()
  expect(insane().map((c) => c.stack)).toEqual(['selector-insane:kick:chatroom'])
  captured = []
  now += 10 * 60 * 1000
  const real = kickPage('<div id="channel-chatroom"></div>', { 'channel-chatroom': { width: 340, height: 820 } })
  real.kickChatroom()
  expect(insane()).toEqual([])
})

test("kick's player: a sliver is reported, a 1000x563 picture is not, a window narrower than 1000 gives the chat its width", () => {
  const g = kickPage('<div id="p"></div>', { p: { width: 1000, height: 563 } })
  expect(g.kickPlayerSane(null, { width: 1000, height: 563 })).toBe(true)
  expect(g.kickPlayerSane(null, { width: 40, height: 563 })).toBe(false)
  expect(g.kickPlayerSane(null, { width: 0, height: 0 })).toBe(true)
  const narrow = kickPage(
    '<div id="channel-chatroom"></div>',
    { 'channel-chatroom': { width: 480, height: 700 } },
    [500, 800],
  )
  narrow.kickChatroom()
  expect(insane()).toEqual([])
})

test('the kick reads are named: top bar, chatroom, player, main', () => {
  expect(fn(POS, 'hostTopBar')).toContain('hsQueryAll(name, sel)')
  expect(KICK).toContain("hostTopBarBottom(KICK_TOP_BAR, 'kick:top-bar')")
  expect(KICK).toContain("hostTopBar(KICK_TOP_BAR, 'kick:top-bar')")
  expect(POS).toContain("hostTopBarBottom('nav, [class*=\"navbar\"]', 'kick:top-bar')")
  expect(POS).toContain("'kick:injected-channel-player'")
  expect(POS).toContain("hsCheck('kick:main'")
  expect(KICK).toContain(
    "hsQuery('kick:injected-channel-player', '#injected-channel-player', undefined, kickPlayerSane)",
  )
})

// last: it spends the page's whole allowance of reports
test('hsReportOnce: one per key, at most 8 in all', () => {
  expect(hsReportOnce('z1', 'one')).toBe(true)
  expect(hsReportOnce('z1', 'again')).toBe(false)
  for (let i = 2; i < 20; i++) hsReportOnce(`z${i}`, 'x')
  expect(captured.filter((c) => c.msg === 'x').length).toBeLessThan(8)
})

// the panel guard's line says a person lost their chat: other findings can not crowd it out, and it can not flood
test('hsReportOnce: the guard keeps two places of its own inside the same bound', () => {
  for (let i = 20; i < 40; i++) expect(hsReportOnce(`y${i}`, 'x')).toBe(false) // the page's others are spent
  expect(hsReportOnce('panel-guard:off', 'guard')).toBe(true)
  expect(hsReportOnce('panel-guard:off', 'guard again')).toBe(false)
  expect(hsReportOnce('panel-guard:tiny', 'guard 2')).toBe(true)
  expect(hsReportOnce('panel-guard:low', 'guard 3')).toBe(false)
  expect(captured.filter((c) => c.msg === 'x').length + 2).toBeLessThanOrEqual(8)
})
