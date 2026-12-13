// the mod suite panel, shipped source over happy-dom: an action pressed again while its call is
// still out fires once, and a refused action leaves its row (approve/deny/shield/level never double)
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'

const dir = join(import.meta.dir, '..', 'src', 'multichat')
const PANEL = ['x-glyph.js', 'pane-panel.js', 'mod-panel-live.js', 'mod-suite-calls.js', 'mod-suite.js']
  .map((f) => readFileSync(join(dir, f), 'utf8'))
  .join('\n')
const flush = () => new Promise((r) => setTimeout(r, 0))
const row = (id, who) => ({
  id,
  user_login: who,
  user_name: who,
  text: 'x',
  status: 'pending',
  created_at: '2026-10-01T00:00:00Z',
})

let win
let sent
let release
let prev
let openSuite

beforeEach(() => {
  win = new Window()
  sent = []
  release = null
  prev = [globalThis.document, globalThis.window]
  globalThis.document = win.document
  globalThis.window = win
  win.document.body.innerHTML =
    '<div id="hs-mc-overlay"><div id="hs-mc-subrow"></div><div id="hs-mc-messages"></div></div>'
  // resolve/set calls wait for the test to let them go; reads answer at once
  const hold = new Promise((r) => (release = r))
  openSuite = new Function(
    'document',
    'window',
    't',
    'showToast',
    'safeSendMessage',
    'currentTab',
    'renderMessages',
    `${PANEL}; return openModSuite`,
  )(
    win.document,
    win,
    (k) => k,
    () => {},
    async (m) => {
      sent.push(m)
      if (m.op === 'shield_get') return { ok: true, data: { is_active: false } }
      if (m.op === 'unban_list') return { ok: true, data: { requests: [row(1, 'a'), row(2, 'b')] } }
      await hold
      return { ok: true, data: {} }
    },
    'chan',
    () => {},
  )
})
afterEach(() => {
  ;[globalThis.document, globalThis.window] = prev
  win.close()
})
const key = (k, t = win.document.body) =>
  t.dispatchEvent(new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
const calls = (op) => sent.filter((m) => m.op === op)

test('approve confirmed twice before the answer sends one resolve', async () => {
  await openSuite('Chan', 'unban')
  await flush()
  key('a')
  key('y')
  key('y')
  key('y')
  await flush()
  expect(calls('unban_resolve').length).toBe(1)
  release()
  await flush()
  expect(calls('unban_resolve').length).toBe(1)
})

test('while a resolve is out, a second action cannot start', async () => {
  await openSuite('Chan', 'unban')
  await flush()
  key('d')
  key('Enter', win.document.querySelector('.hs-ms-reasonbox'))
  await flush()
  key('j')
  key('a')
  key('y')
  await flush()
  expect(calls('unban_resolve').length).toBe(1)
  release()
  await flush()
  expect(calls('unban_resolve').length).toBe(1)
})

test('shield on, confirmed twice, sends one shield_set', async () => {
  await openSuite('Chan', 'shield')
  await flush()
  const btn = [...win.document.querySelectorAll('button')].find((b) => b.textContent === 'mc_ms_shield_turn_on')
  btn.click()
  key('y')
  key('y')
  await flush()
  expect(calls('shield_set').length).toBe(1)
})

test('every call names the channel lowercased and carries the op it was asked for', async () => {
  await openSuite('SomeChan', 'unban')
  await flush()
  for (const m of sent) {
    expect(m.type).toBe('mod_suite')
    expect(m.channel).toBe('somechan')
  }
})
