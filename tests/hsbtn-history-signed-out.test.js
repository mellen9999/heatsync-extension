// the picker's undo / redo walk the account's emote history. signed out they walk the list on this device
// (the worker's trail_state), so the pair shows with its real state; a lapsed login (401) hides it.
// Real code: fetchHistoryStatus out of heatsync-button.js, stubs for the page and the background.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'heatsync-button.js'), 'utf8')
const start = SRC.indexOf('async function fetchHistoryStatus()')
const FN = SRC.slice(start, SRC.indexOf('\n    }\n', start) + 7)

const DEVICE = readFileSync(join(import.meta.dir, '..', 'src', 'content', 'native-device-trail.js'), 'utf8')

function run({ token, reply }) {
  const undo = { hidden: true, disabled: true }
  const redo = { hidden: true, disabled: true }
  const asked = []
  const els = { 'heatsync-undo-btn': undo, 'heatsync-redo-btn': redo }
  const fetchHistoryStatus = new Function(
    'document',
    'browser',
    'cachedAuthToken',
    't',
    `${DEVICE}\n${FN}\nreturn fetchHistoryStatus`,
  )(
    { getElementById: (id) => els[id] },
    {
      runtime: {
        sendMessage: async (m) => {
          asked.push(m)
          return reply
        },
      },
    },
    token,
    (k) => k,
  )
  return { undo, redo, asked, run: fetchHistoryStatus }
}

test('signed out: the pair shows with the device list’s own state', async () => {
  const h = run({ token: null, reply: { ok: true, canUndo: true, canRedo: false } })
  await h.run()
  expect([h.undo.hidden, h.redo.hidden]).toEqual([false, false])
  expect([h.undo.disabled, h.redo.disabled]).toEqual([false, true])
  expect(h.asked).toEqual([{ type: 'emote_list', op: 'trail_state' }])
})

test('a lapsed login (401): the pair is hidden, not left disabled and silent', async () => {
  const h = run({ token: 'tok', reply: { ok: false, status: 401, error: '401' } })
  h.undo.hidden = false
  h.redo.hidden = false
  await h.run()
  expect([h.undo.hidden, h.redo.hidden]).toEqual([true, true])
})

test('signed in: the pair shows with the account’s real state', async () => {
  const h = run({ token: 'tok', reply: { ok: true, data: { canUndo: true, canRedo: false } } })
  await h.run()
  expect([h.undo.hidden, h.redo.hidden]).toEqual([false, false])
  expect([h.undo.disabled, h.redo.disabled]).toEqual([false, true])
})

test('a server error leaves the buttons as they were', async () => {
  const h = run({ token: 'tok', reply: { ok: false, status: 500, error: '500' } })
  await h.run()
  expect([h.undo.hidden, h.redo.hidden]).toEqual([true, true])
})

test('the panel no longer draws them hidden for want of a login', () => {
  expect(SRC).not.toMatch(/id="heatsync-undo-btn"[^>]*disabled\$\{isLoggedIn/)
  expect(SRC).toContain('.heatsync-settings-cog[hidden]')
})
