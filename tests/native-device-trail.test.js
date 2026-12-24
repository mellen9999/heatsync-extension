// the native picker's undo, redo, history and sets with no heatsync login (src/content/native-device-trail.js): it asks the
// worker's `emote_list` message and says the answer in plain words. Real code; the picker's wiring is read from source.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (p) => readFileSync(join(import.meta.dir, '..', p), 'utf8')
const SRC = read('src/content/native-device-trail.js')
const BUTTON = read('src/content/heatsync-button.js')
const SETEDIT = read('src/content/native-set-edit.js')

function load(answer, throws = false) {
  const sent = []
  const browser = {
    runtime: {
      sendMessage: async (m) => {
        sent.push(m)
        if (throws) throw new Error('worker gone')
        return answer
      },
    },
  }
  const t = (k, a) => (a ? `${k}:${a.join('|')}` : k)
  const m = new Function(
    'browser',
    't',
    `${SRC}\nreturn { hsDeviceTrail, hsDeviceStepWords, hsDeviceRestoreWords, hsDeviceSetSaveWords, hsDeviceSetApplyWords, hsDeviceRemovedRows, hsDeviceSetRows }`,
  )(browser, t)
  return { ...m, sent }
}

test('a move is one emote_list message to the worker; a worker that does not answer is null, never a throw', async () => {
  const w = load({ ok: true })
  expect(await w.hsDeviceTrail({ op: 'undo' })).toEqual({ ok: true })
  expect(w.sent).toEqual([{ type: 'emote_list', op: 'undo' }])
  expect(await load(undefined).hsDeviceTrail({ op: 'redo' })).toBeNull()
  expect(await load(null, true).hsDeviceTrail({ op: 'redo' })).toBeNull()
})

test('every answer has words: undone, redone, nothing to do, a restore as word2, the set answers', () => {
  const w = load()
  expect(w.hsDeviceStepWords({ ok: true }, false)).toBe('hsbtn_dev_undone')
  expect(w.hsDeviceStepWords({ ok: true }, true)).toBe('hsbtn_dev_redone')
  expect(w.hsDeviceStepWords({ ok: false, result: 'nothing' }, false)).toBe('hsbtn_dev_nothing')
  expect(w.hsDeviceStepWords(null, false)).toBe('hsbtn_failed')
  expect(w.hsDeviceRestoreWords({ ok: true, word: 'Kappa' }, 'Kappa')).toBe('hsbtn_restored')
  expect(w.hsDeviceRestoreWords({ ok: true, word: 'Kappa2', renamed: true }, 'Kappa')).toBe(
    'hsbtn_dev_restored_as:Kappa|Kappa2',
  )
  expect(w.hsDeviceSetSaveWords({ ok: true })).toBe('hsbtn_set_saved')
  expect(w.hsDeviceSetSaveWords({ ok: false, result: 'exists' })).toBe('hsbtn_set_already')
  expect(w.hsDeviceSetSaveWords({ ok: false, result: 'full' })).toBe('hsbtn_dev_set_full')
  expect(w.hsDeviceSetSaveWords({ ok: false, result: 'empty' })).toBe('hsbtn_dev_set_bad')
  expect(w.hsDeviceSetApplyWords({ ok: true, added: 2, have: 1 }, 'mix')).toBe('hsbtn_dev_set_applied:mix|2|1')
})

test('the removed pictures and the sets are read into the rows the picker already draws', () => {
  const w = load()
  const state = {
    removed: [
      { key: '7tv:abc', word: 'Kappa', item: { url: 'https://cdn.7tv.app/emote/abc/2x.webp' } },
      { key: 'hs:h', word: 'x', item: null },
    ],
    sets: [{ name: 'mix', count: 3 }],
  }
  expect(w.hsDeviceRemovedRows(state)).toEqual([
    { id: '7tv:abc', name: 'Kappa', custom_name: 'Kappa', url: 'https://cdn.7tv.app/emote/abc/2x.webp' },
    { id: 'hs:h', name: 'x', custom_name: 'x', url: '' },
  ])
  expect(w.hsDeviceSetRows(state)).toEqual([{ id: 'mix', name: 'mix', starred: false, emote_count: 3 }])
  expect(w.hsDeviceRemovedRows(null)).toEqual([])
})

test('the picker takes the device path with no login: undo, redo, history, sets, restore, apply', () => {
  expect(BUTTON).toContain("hsDeviceTrail({ op: path.endsWith('/redo') ? 'redo' : 'undo' })")
  expect(BUTTON).toContain("hsDeviceTrail({ op: 'trail_state' })")
  expect(BUTTON).toContain("hsDeviceTrail({ op: 'restore', key: emoteId })")
  expect(BUTTON).toContain("hsDeviceTrail({ op: 'set_apply', name: setId })")
  expect(BUTTON).toContain('device: () => cachedAuthToken === null')
  // the login walls of the history and sets tabs are gone
  expect(BUTTON).not.toContain("t('hsbtn_login_removed')")
  expect(BUTTON).not.toMatch(/renderSetsList[\s\S]{0,200}mc_needs_account/)
  expect(SETEDIT).toContain("hsDeviceTrail({ op: 'set_save', name })")
  expect(SETEDIT).toContain("hsDeviceTrail({ op: 'set_delete'")
})

test('the picker module is embedded in the heatsync-button bundle ahead of the set editor that calls it', () => {
  const build = read('build.js')
  expect(build.indexOf("'content/native-device-trail.js'")).toBeGreaterThan(0)
  expect(build.indexOf("'content/native-device-trail.js'")).toBeLessThan(build.indexOf("'content/native-set-edit.js'"))
})

test('the overlay list answers z Z o s n x with no login, never with one (the account has its own)', () => {
  const panel = read('src/multichat/your-emotes.js')
  expect(panel).toContain('const device = () => !hsAuthToken')
  expect(panel).toContain("device() && (e.key === 'z' || e.key === 'Z')")
  expect(panel).toContain("device() && (e.key === 'o' || e.key === 's')")
  expect(panel).toContain("trailMove('set_save'")
  expect(panel).toContain('changes.emote_history')
  for (const k of ['mc_yours_keys_trail', 'mc_yours_keys_sub', 'hsbtn_dev_undone', 'hsbtn_dev_set_applied'])
    expect(panel + SRC).toContain(k)
})
