import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SETTINGS } from '../src/lib/settings-schema.js'
import { mainSource } from './main-src.js'

/**
 * hoverReply: ⧉ copy + ↪ reply on the hovered row, default ON (12-06; one setting turns both off). hover-reply.js
 * runs for real against a happy-dom document; wiring checks read the source. The row menu and the reply button
 * share rowReplyState, the menu and the copy button share copyRowMessage (input.js, run for real here too).
 */
const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const SRC = read('src', 'multichat', 'hover-reply.js')
const INPUT = read('src', 'multichat', 'input.js')
const MAIN = mainSource()

import { Window } from 'happy-dom'
import { encodeTicket, stripWireMarks } from '../src/lib/emote-ticket.js'

// the menu's "copy message", sliced out of input.js and run for real (its clipboard call is the spy)
const COPY_SRC = INPUT.slice(
  INPUT.indexOf('const MC_ROW_FURNITURE ='),
  INPUT.indexOf('\nfunction _prefillMcInput(text) {'),
)

let win
let api
let replies
let copies
let ctl

function mount() {
  const d = win.document
  d.body.innerHTML = `<div id="hs-mc-messages">
    <div class="hs-mc-msg" data-msg-id="m1" data-msg-user="alice" data-msg-channel="chan" data-msg-platform="twitch"><a class="hs-mc-user">alice</a>: <span class="x">hi${encodeTicket(777)} \u{E0000}</span></div>
    <div class="hs-mc-msg"><span class="x">no id</span></div>
    <div class="hs-mc-msg" data-msg-id="m3" data-hs-replay="1"><a class="hs-mc-user">bob</a>: <span class="x">old line</span></div>
    <div class="hs-mc-msg"><a class="hs-mc-user">sys</a><span class="x"></span></div></div>`
  ctl = new AbortController()
  const state = { enabled: false }
  const make = new Function(
    'document',
    'mcSignal',
    'setReplyState',
    't',
    'state',
    'copies',
    'stripWireMarks',
    `${SRC}
    ${COPY_SRC}
    function mcCopyToClipboard(text, ok) { copies.push([text, ok]); return Promise.resolve(true) }
    var hoverReplyEnabled = false
    var currentTab = 'live'
    Object.defineProperty(state, 'tab', { get: () => currentTab, set: (v) => { currentTab = v } })
    Object.defineProperty(state, 'enabled', { get: () => hoverReplyEnabled, set: (v) => { hoverReplyEnabled = v; if (!v) hoverReplyOff() } })
    return { initHoverReply, rowReplyState, state }`,
  )
  api = make(
    d,
    ctl.signal,
    (s) => replies.push(s),
    (k) => k,
    state,
    copies,
    stripWireMarks,
  )
  api.initHoverReply()
  return d
}
const over = (el, type = 'mouse') =>
  el.dispatchEvent(new win.PointerEvent('pointerover', { bubbles: true, pointerType: type }))

describe('hoverReply', () => {
  beforeEach(() => {
    win = new Window()
    replies = []
    copies = []
  })
  afterEach(() => {
    ctl?.abort()
    win.close()
  })

  test('schema: a synced bool, default on, bridged to hoverReplyEnabled, no host filter', () => {
    const def = SETTINGS.find((s) => s.key === 'hoverReply')
    expect(def.type).toBe('bool')
    expect(def.default).toBe(true)
    expect(def.scope).toBe('sync')
    expect(def.hosts).toBeUndefined()
    expect(MAIN).toContain('hoverReplyEnabled: {')
  })

  const btns = (d) => [...d.querySelectorAll('.hs-mc-msg > button')].map((b) => b.className)
  const click = (b) => b.dispatchEvent(new win.MouseEvent('click', { bubbles: true }))

  test('with the setting off: hovering a row puts no button in the DOM', () => {
    const d = mount()
    over(d.querySelector('.x'))
    expect(btns(d)).toEqual([])
  })

  test('on: hover shows [copy][reply] in that order, reply last (far right)', () => {
    const d = mount()
    api.state.enabled = true
    over(d.querySelector('.x'))
    expect(btns(d)).toEqual(['hs-mc-hover-copy', 'hs-mc-hover-reply'])
    expect(d.querySelector('.hs-mc-hover-copy').textContent).toBe('⧉')
    expect(d.querySelector('.hs-mc-hover-reply').textContent).toBe('↪︎')
    expect(d.querySelector('.hs-mc-msg').dataset.hsHover).toBe('2')
  })

  test('reply click starts the same reply the menu does', () => {
    const d = mount()
    api.state.enabled = true
    over(d.querySelector('.x'))
    click(d.querySelector('.hs-mc-hover-reply'))
    expect(replies).toEqual([{ msgId: 'm1', user: 'alice', channel: 'chan', platform: 'twitch' }])
    expect(replies[0]).toEqual(api.rowReplyState(d.querySelector('.hs-mc-msg')))
  })

  test("copy click runs the menu's copy message, and a ticketed line copies clean", () => {
    const d = mount()
    api.state.enabled = true
    over(d.querySelector('.x'))
    click(d.querySelector('.hs-mc-hover-copy'))
    expect(copies).toEqual([['hi', 'mc_input_message_copied']])
    expect(INPUT).toContain('fn: () => copyRowMessage(msg),')
    expect(SRC).toContain('copyRowMessage(row)')
  })

  test('a row with no reply target (no id, or a replay line) keeps copy alone, far right', () => {
    const d = mount()
    api.state.enabled = true
    const rows = d.querySelectorAll('.hs-mc-msg')
    for (const i of [1, 2]) {
      over(rows[i].querySelector('.x'))
      expect(btns(d)).toEqual(['hs-mc-hover-copy'])
      expect(rows[i].dataset.hsHover).toBe('1')
      expect(d.querySelectorAll('.hs-mc-hover-reply').length).toBe(0)
    }
    click(d.querySelector('.hs-mc-hover-copy'))
    expect(copies).toEqual([['old line', 'mc_input_message_copied']])
  })

  test('a row with no message text gets none; the mark leaves with the row', () => {
    const d = mount()
    api.state.enabled = true
    over(d.querySelectorAll('.hs-mc-msg')[3].querySelector('.x'))
    expect(btns(d)).toEqual([])
    over(d.querySelector('.x'))
    over(d.querySelectorAll('.hs-mc-msg')[1].querySelector('.x'))
    expect(d.querySelector('.hs-mc-msg').dataset.hsHover).toBeUndefined()
  })

  test('the mentions tab: copy only (that line is one big "go to it" click; reply stays in the row menu)', () => {
    const d = mount()
    api.state.enabled = true
    api.state.tab = 'mentions'
    over(d.querySelector('.x'))
    expect(btns(d)).toEqual(['hs-mc-hover-copy'])
    api.state.tab = 'live'
    over(d.querySelectorAll('.hs-mc-msg')[1].querySelector('.x'))
    over(d.querySelector('.x'))
    expect(btns(d)).toEqual(['hs-mc-hover-copy', 'hs-mc-hover-reply'])
  })

  test('touch never summons them', () => {
    const d = mount()
    api.state.enabled = true
    over(d.querySelector('.x'), 'touch')
    expect(btns(d)).toEqual([])
  })

  test('toggled live: both appear and both disappear without a reload', () => {
    const d = mount()
    api.state.enabled = true
    over(d.querySelector('.x'))
    expect(d.querySelectorAll('.hs-mc-hover-reply, .hs-mc-hover-copy').length).toBe(2)
    api.state.enabled = false
    expect(btns(d)).toEqual([])
    expect(d.querySelector('.hs-mc-msg').dataset.hsHover).toBeUndefined()
    over(d.querySelector('.x'))
    expect(btns(d)).toEqual([])
  })

  test('the menu and the buttons read one source, wired at init', () => {
    expect(INPUT).toContain('rowReplyState(msg, username)')
    expect(INPUT).toContain('initHoverReply()')
    expect(SRC).toContain('rowReplyState(row)')
    expect(read('build.js')).toContain("'hover-reply.js'")
  })

  test('the mod bar sits left of both buttons', () => {
    const css = read('src', 'multichat', 'styles', '08-message-rows.css')
    expect(css).toContain(".hs-mc-msg[data-hs-hover='2'] > .hs-mod-toolbar")
    expect(css).toContain(".hs-mc-msg[data-hs-hover='1'] > .hs-mod-toolbar")
  })
})
