/**
 * a mute sent again with a different end (a timed mute made longer, made permanent, or cut short on the site or
 * another device) used to be dropped because the name was already muted: the old end stayed until the next full
 * read. These run the real handler over stubbed state.
 */
import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const BG = bgSource()

function extractFn(code, name) {
  const start = code.indexOf(`function ${name}(`)
  if (start === -1) throw new Error(`${name} not found — source drifted`)
  return code.slice(start, code.indexOf('\n}', start) + 2)
}

function world(muted = {}) {
  const sent = []
  const state = { mutedUsers: new Map(Object.entries(muted)), persisted: 0 }
  const run = new Function(
    'state',
    'sent',
    `const mutedUsers = state.mutedUsers
     const log = () => {}
     const broadcastToTabs = (m) => sent.push(m)
     const persistMutedUsers = () => { state.persisted++ }
     ${extractFn(BG, 'handleWSMessage')}
     return handleWSMessage`,
  )(state, sent)
  return { run, sent, state }
}

describe('mute:added for a name that is already muted', () => {
  test('a new end is taken and stored, and the panels are not told again (they hold names only)', () => {
    const w = world({ alice: 1000 })
    w.run({ type: 'mute:added', username: 'Alice', expires_at: new Date(9_000_000).toISOString() })
    expect(w.state.mutedUsers.get('alice')).toBe(9_000_000)
    expect(w.state.persisted).toBe(1)
    expect(w.sent).toEqual([])
  })

  test('a timed mute made permanent: the end goes', () => {
    const w = world({ alice: 1000 })
    w.run({ type: 'mute:added', username: 'alice', expires_at: null })
    expect(w.state.mutedUsers.get('alice')).toBe(null)
    expect(w.state.persisted).toBe(1)
  })

  test('the same end again writes nothing', () => {
    const w = world({ alice: 9_000_000 })
    w.run({ type: 'mute:added', username: 'alice', expires_at: new Date(9_000_000).toISOString() })
    expect(w.state.persisted).toBe(0)
    expect(w.sent).toEqual([])
  })

  test('a name not muted yet is added and the panels hear it', () => {
    const w = world()
    w.run({ type: 'mute:added', username: 'bob', expires_at: null })
    expect(w.state.mutedUsers.get('bob')).toBe(null)
    expect(w.sent).toEqual([{ type: 'user_muted', username: 'bob', expiresAt: null }])
  })
})
