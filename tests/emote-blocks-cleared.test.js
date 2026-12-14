/**
 * "clear all blocked emotes" on heatsync.org sends the account one frame, emote:blocks-cleared, with no hashes (the
 * set is empty). The extension handled emote:unblocked, one hash at a time, and nothing for the whole list going at
 * once, so every emote you had blocked stayed hidden here until a reload, and the blocked list in the picker kept
 * them. These run the real handler over stubbed state.
 */
import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const BG = bgSource()

function extractFn(code, name) {
  const start = code.indexOf(`function ${name}(`)
  if (start === -1) throw new Error(`${name} not found — source drifted`)
  return code.slice(start, code.indexOf('\n}', start) + 2)
}

function world({ blocked = [], local = [] } = {}) {
  const sent = []
  const calls = { persisted: 0, refreshed: 0 }
  const state = { blockedEmotes: new Set(blocked), localBlockedEmotes: new Set(local) }
  const run = new Function(
    'state',
    'sent',
    'calls',
    `let blockedEmotes = state.blockedEmotes
     const localBlockedEmotes = state.localBlockedEmotes
     const log = () => {}
     const broadcastToTabs = (m) => sent.push(m)
     const persistServerBlockedEmotes = () => { calls.persisted++; calls.after = [...blockedEmotes] }
     const scheduleInventoryRefresh = () => { calls.refreshed++ }
     const recentBlockToggleState = () => null
     ${extractFn(BG, 'handleWSMessage')}
     return handleWSMessage`,
  )(state, sent, calls)
  return { run, sent, calls, state }
}

describe('emote:blocks-cleared', () => {
  test('the account blocks leave: the set is emptied and stored empty, the inventory is read again', () => {
    const w = world({ blocked: ['aaa', 'bbb'] })
    w.run({ type: 'emote:blocks-cleared' })
    expect(w.calls.persisted).toBe(1)
    expect(w.calls.after).toEqual([])
    expect(w.calls.refreshed).toBe(1)
  })

  test('tabs hear the truth once and each hash as an unblock, so the page shows them again', () => {
    const w = world({ blocked: ['aaa', 'bbb'], local: ['mine'] })
    w.run({ type: 'emote:blocks-cleared' })
    expect(w.sent.filter((m) => m.type === 'blocked_update')).toEqual([{ type: 'blocked_update', blocked: ['mine'] }])
    expect(w.sent.filter((m) => m.type === 'emote_unblocked').map((m) => m.hash)).toEqual(['aaa', 'bbb'])
  })

  test("a block made on this device (no login) is not the account's and stays", () => {
    const w = world({ blocked: ['aaa'], local: ['mine'] })
    w.run({ type: 'emote:blocks-cleared' })
    expect([...w.state.localBlockedEmotes]).toEqual(['mine'])
  })

  test('nothing blocked by the account: nothing is written or sent', () => {
    const w = world({ local: ['mine'] })
    w.run({ type: 'emote:blocks-cleared' })
    expect(w.calls.persisted).toBe(0)
    expect(w.sent).toEqual([])
  })

  test('a huge list is bounded: every hash leaves the set, only a few hundred go out one by one', () => {
    const all = Array.from({ length: 5000 }, (_, i) => `h${i}`)
    const w = world({ blocked: all })
    w.run({ type: 'emote:blocks-cleared' })
    expect(w.calls.after).toEqual([])
    expect(w.sent.filter((m) => m.type === 'emote_unblocked').length).toBeLessThanOrEqual(500)
  })
})
