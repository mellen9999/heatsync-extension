/**
 * Your own heatsync dm can be deleted from the whispers tab, like the site's dm view (same call:
 * DELETE /api/dm/threads/:thread/messages/:id): the row's menu has "delete", the menu asks once
 * ("delete this dm for both sides?"), the row leaves at once and comes back where it was, with the
 * site's words "delete failed", if the server says no. Runs the real dm-delete.js.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ml = (f) => readFileSync(join(import.meta.dir, '..', 'src', 'multichat', f), 'utf8')

function load({ answers = {}, calls = [], toasts = [], renders = [] } = {}) {
  const whisperTimeline = [
    { id: '1', key: 'hs:u2', self: true, platform: 'heatsync', time: 1, text: 'a' },
    { id: '2', key: 'hs:u2', self: false, platform: 'heatsync', time: 2, text: 'b' },
    { id: '3', key: 'hs:u2', self: true, platform: 'heatsync', time: 3, text: 'c' },
    { id: '', key: 'hs:u2', self: true, platform: 'heatsync', time: 4, text: 'unsent' },
    { id: '9', key: 'twitch:7', self: true, platform: 'twitch', time: 5, text: 'whisper' },
  ]
  const apiFetch = async (path, opts = {}) => {
    calls.push(`${opts.method || 'GET'} ${path}`)
    const a = answers[`${opts.method || 'GET'} ${path}`]
    return a ?? { ok: false, error: 'no answer' }
  }
  const src = `${ml('dm-delete.js')}; return { dmDeleteMenu, deleteOwnDm }`
  const m = new Function(
    'whisperTimeline',
    'apiFetch',
    't',
    'showToast',
    'renderWhispersTab',
    'whisperSaveDebounced',
    'currentTab',
    'showHsCtxMenu',
    'dmGroupId',
    src,
  )(
    whisperTimeline,
    apiFetch,
    (k) => k,
    (text, kind) => toasts.push([text, kind]),
    () => renders.push(whisperTimeline.map((w) => w.id)),
    () => {},
    'whispers',
    () => {},
    (key) => (typeof key === 'string' && key.startsWith('hsg:') ? key.slice(4) : ''),
  )
  return { ...m, whisperTimeline, calls, toasts, renders }
}
const THREADS = {
  ok: true,
  data: {
    threads: [
      { id: '5', is_group: true, members: [{ user_id: 'u2' }, { user_id: 'u3' }] },
      { id: '6', is_group: false, members: [{ user_id: 'u1' }, { user_id: 'u2' }] },
    ],
  },
}
const row = (id) => ({ dataset: { dmId: id } })
const EV = { clientX: 10, clientY: 20, hsKeyboard: true }

describe('the menu', () => {
  test('only your own sent heatsync dm has one', () => {
    const { dmDeleteMenu, whisperTimeline } = load()
    expect(dmDeleteMenu({ dataset: { dmId: '1' } }, EV)).not.toBeNull()
    expect(dmDeleteMenu({ dataset: { dmId: '2' } }, EV)).toBeNull() // theirs
    expect(dmDeleteMenu({ dataset: { dmId: '9' } }, EV)).toBeNull() // a twitch whisper
    expect(dmDeleteMenu({ dataset: {} }, EV)).toBeNull() // no id yet (not sent / not echoed)
    expect(dmDeleteMenu({ dataset: { dmId: 'nope' } }, EV)).toBeNull()
    expect(whisperTimeline.length).toBe(5)
  })
  test('one item, "delete"; using it opens the question, and only "yes" deletes', () => {
    const { dmDeleteMenu, calls } = load()
    const asked = []
    const menu = dmDeleteMenu(row('1'), EV, (x, y, header, items, opts) => asked.push({ x, y, header, items, opts }))
    expect(menu.items.map((i) => i.label)).toEqual(['mc_input_delete'])
    menu.items[0].fn()
    expect(calls).toEqual([]) // nothing deleted by the first click
    expect(asked[0].header).toBe('mc_dm_delete_ask')
    expect([asked[0].x, asked[0].y, asked[0].opts]).toEqual([10, 20, { keyboard: true }]) // opens where the first did
    expect(asked[0].items.map((i) => i.label)).toEqual(['mc_bt_yes', 'mc_bt_no'])
    asked[0].items[1].fn()
    expect(calls).toEqual([])
  })
})

describe('the delete', () => {
  test('the row leaves at once; the call is the site call under the 1:1 thread', async () => {
    const t = load({ answers: { 'GET /api/dm/threads': THREADS, 'DELETE /api/dm/threads/6/messages/3': { ok: true } } })
    const p = t.deleteOwnDm('3')
    expect(t.whisperTimeline.map((w) => w.id)).toEqual(['1', '2', '', '9']) // gone before any answer
    expect(await p).toBe(true)
    expect(t.calls).toEqual(['GET /api/dm/threads', 'DELETE /api/dm/threads/6/messages/3'])
    expect(t.toasts).toEqual([])
  })
  test('a refusal puts the row back where it was and says the site words', async () => {
    const t = load({
      answers: { 'GET /api/dm/threads': THREADS, 'DELETE /api/dm/threads/6/messages/1': { ok: false, status: 500 } },
    })
    expect(await t.deleteOwnDm('1')).toBe(false)
    expect(t.whisperTimeline.map((w) => w.id)).toEqual(['1', '2', '3', '', '9'])
    expect(t.toasts).toEqual([['mc_dm_delete_failed', 'error']])
    expect(t.renders.at(-1)).toEqual(['1', '2', '3', '', '9'])
  })
  test('no 1:1 thread found (list failed): same rollback, no delete call', async () => {
    const t = load({ answers: {} })
    expect(await t.deleteOwnDm('1')).toBe(false)
    expect(t.calls).toEqual(['GET /api/dm/threads'])
    expect(t.whisperTimeline.length).toBe(5)
    expect(t.toasts).toEqual([['mc_dm_delete_failed', 'error']])
  })
  test('a group thread with the same person is never the one deleted from', async () => {
    const t = load({ answers: { 'GET /api/dm/threads': { ok: true, data: { threads: [THREADS.data.threads[0]] } } } })
    expect(await t.deleteOwnDm('1')).toBe(false)
    expect(t.calls).toEqual(['GET /api/dm/threads'])
  })
  test('only your own message id is ever sent: theirs, a twitch whisper and an unsent row never reach the server', async () => {
    const t = load({ answers: { 'GET /api/dm/threads': THREADS } })
    for (const id of ['2', '9', '']) expect(await t.deleteOwnDm(id)).toBe(false)
    expect(t.calls).toEqual([])
    expect(t.whisperTimeline.length).toBe(5)
  })
  test("your own line in a group is deleted on the group's own route, without the list", async () => {
    const t = load({ answers: { 'DELETE /api/dm/threads/5/messages/40': { ok: true } } })
    t.whisperTimeline.push({ id: '40', key: 'hsg:5', self: true, platform: 'heatsync', time: 6, text: 'g' })
    expect(await t.deleteOwnDm('40')).toBe(true)
    expect(t.calls).toEqual(['DELETE /api/dm/threads/5/messages/40'])
    expect(t.whisperTimeline.some((w) => w.id === '40')).toBe(false)
  })
  test('a group line the server refuses comes back with the site words', async () => {
    const t = load({ answers: { 'DELETE /api/dm/threads/5/messages/40': { ok: false, status: 403 } } })
    t.whisperTimeline.push({ id: '40', key: 'hsg:5', self: true, platform: 'heatsync', time: 6, text: 'g' })
    expect(await t.deleteOwnDm('40')).toBe(false)
    expect(t.whisperTimeline.some((w) => w.id === '40')).toBe(true)
    expect(t.toasts).toEqual([['mc_dm_delete_failed', 'error']])
  })
  test('a group key that is not a thread number never reaches the network', async () => {
    const t = load()
    t.whisperTimeline.push({ id: '41', key: 'hsg:../x', self: true, platform: 'heatsync', time: 6, text: 'g' })
    expect(await t.deleteOwnDm('41')).toBe(false)
    expect(t.calls).toEqual([])
  })
  test('a row that is not there is a no-op', async () => {
    const t = load()
    expect(await t.deleteOwnDm('404')).toBe(false)
    expect(t.calls).toEqual([])
    expect(t.toasts).toEqual([])
  })
})

describe('wiring', () => {
  test('the whisper row carries its dm id, the menu is asked for it, the module is bundled', () => {
    expect(ml('whispers.js')).toMatch(/dmId/)
    expect(ml('input.js')).toMatch(/dmDeleteMenu\(/)
    expect(readFileSync(join(import.meta.dir, '..', 'build.js'), 'utf8')).toContain("'dm-delete.js'")
  })
})
