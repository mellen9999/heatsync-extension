import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SETTINGS } from '../src/lib/settings-schema.js'
import { mainSource } from './main-src.js'

/**
 * hoverReply: ↪ on the hovered row, default ON (12-06; off by the setting). hover-reply.js runs for
 * real against a happy-dom document; wiring checks read the source. The row
 * menu and the button share rowReplyState, so they reach the same rows.
 */
const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const SRC = read('src', 'multichat', 'hover-reply.js')
const INPUT = read('src', 'multichat', 'input.js')
const MAIN = mainSource()

import { Window } from 'happy-dom'

let win
let api
let replies
let ctl

function mount() {
  const d = win.document
  d.body.innerHTML = `<div id="hs-mc-messages">
    <div class="hs-mc-msg" data-msg-id="m1" data-msg-user="alice" data-msg-channel="chan" data-msg-platform="twitch"><span class="x">hi</span></div>
    <div class="hs-mc-msg"><span class="x">no id</span></div></div>`
  ctl = new AbortController()
  const state = { enabled: false }
  const make = new Function(
    'document',
    'mcSignal',
    'setReplyState',
    't',
    'state',
    `${SRC}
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

  test('with the setting off: hovering a row puts no button in the DOM', () => {
    const d = mount()
    over(d.querySelector('.x'))
    expect(d.querySelector('.hs-mc-hover-reply')).toBeNull()
  })

  test('on: hover shows it; click starts the same reply the menu does; id-less rows get none', () => {
    const d = mount()
    api.state.enabled = true
    over(d.querySelectorAll('.x')[1])
    expect(d.querySelector('.hs-mc-hover-reply')).toBeNull()
    over(d.querySelector('.x'))
    const btn = d.querySelector('.hs-mc-msg > .hs-mc-hover-reply')
    expect(btn).not.toBeNull()
    btn.dispatchEvent(new win.MouseEvent('click', { bubbles: true }))
    expect(replies).toEqual([{ msgId: 'm1', user: 'alice', channel: 'chan', platform: 'twitch' }])
    expect(replies[0]).toEqual(api.rowReplyState(d.querySelector('.hs-mc-msg')))
  })

  test('the mentions tab gets none: a click on that line is "go to it", reply stays in the row menu', () => {
    const d = mount()
    api.state.enabled = true
    api.state.tab = 'mentions'
    over(d.querySelector('.x'))
    expect(d.querySelector('.hs-mc-hover-reply')).toBeNull()
    api.state.tab = 'live'
    over(d.querySelector('.x'))
    expect(d.querySelector('.hs-mc-hover-reply')).not.toBeNull()
  })

  test('touch never summons it', () => {
    const d = mount()
    api.state.enabled = true
    over(d.querySelector('.x'), 'touch')
    expect(d.querySelector('.hs-mc-hover-reply')).toBeNull()
  })

  test('toggled live: appears and disappears without a reload', () => {
    const d = mount()
    api.state.enabled = true
    over(d.querySelector('.x'))
    expect(d.querySelectorAll('.hs-mc-hover-reply').length).toBe(1)
    api.state.enabled = false
    expect(d.querySelector('.hs-mc-hover-reply')).toBeNull()
    over(d.querySelector('.x'))
    expect(d.querySelector('.hs-mc-hover-reply')).toBeNull()
  })

  test('the menu and the button read one source, wired at init', () => {
    expect(INPUT).toContain('rowReplyState(msg, username)')
    expect(INPUT).toContain('initHoverReply()')
    expect(SRC).toContain('rowReplyState(btn.closest')
    expect(read('build.js')).toContain("'hover-reply.js'")
  })
})
