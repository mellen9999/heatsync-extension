/**
 * The follows feed takes a live post only from someone you follow.
 *
 * The socket hands every new post on the site to every panel (feed:new, for the chat's [OP] rows), and the
 * new-message handler used to unshift each one onto the follows feed whoever wrote it: strangers sat on top
 * of a feed that loads follows only (12-23, seen in the extension). feedLiveOpAction decides; the handler
 * acts on its answer. Tests the shipped source, sliced out of social.js like feed-post-toplevel.test.js.
 */

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'social.js'), 'utf8')
const start = SRC.indexOf('let feedFollowedNames = null')
const end = SRC.indexOf('\n}\n', SRC.indexOf('function feedLiveOpAction')) + 3
const block = SRC.slice(start, end)

function harness(fallback = false) {
  const make = new Function('feedFromHotFallback', `${block}\nreturn { setFeedFollowedNames, feedLiveOpAction }`)
  return make(fallback)
}

describe('feedLiveOpAction', () => {
  test('a post by someone you follow goes on top, whatever the case of the name', () => {
    const h = harness()
    h.setFeedFollowedNames(['Alice', 'bob'])
    expect(h.feedLiveOpAction({ username: 'alice' })).toBe('add')
    expect(h.feedLiveOpAction({ username: 'BOB' })).toBe('add')
  })

  test("a stranger's post stays out of the follows feed", () => {
    const h = harness()
    h.setFeedFollowedNames(['alice'])
    expect(h.feedLiveOpAction({ username: 'carol' })).toBe('skip')
  })

  test('before the list has come, nothing live joins', () => {
    const h = harness()
    expect(h.feedLiveOpAction({ username: 'alice' })).toBe('skip')
  })

  test('a post with no name, or a list that is not a list, joins nothing', () => {
    const h = harness()
    h.setFeedFollowedNames(null)
    expect(h.feedLiveOpAction({ username: '' })).toBe('skip')
    expect(h.feedLiveOpAction(null)).toBe('skip')
  })

  test('a follow posting while the tab shows the hot fallback asks for the follows list again', () => {
    const h = harness(true)
    h.setFeedFollowedNames(['alice'])
    expect(h.feedLiveOpAction({ username: 'alice' })).toBe('refetch')
    expect(h.feedLiveOpAction({ username: 'carol' })).toBe('skip')
  })
})

describe('the new-message handler', () => {
  const handler = SRC.slice(
    SRC.indexOf("if (msg.type === 'new-message' && msg.data)"),
    SRC.indexOf("if (msg.type === 'dm_new'"),
  )

  test('unshifts a live [OP] only on the answer add', () => {
    expect(handler).toContain('feedLiveOpAction(msg.data)')
    expect(handler).toMatch(/if \(act === 'add'\) \{\s*feedMessages\.unshift\(msg\.data\)/)
    expect(handler.match(/feedMessages\.unshift/g)?.length).toBe(1)
  })

  test('the panel keeps the list fresh from the background', () => {
    expect(SRC).toContain("sendMessage({ type: 'get_followed_users' })")
    expect(SRC).toMatch(/msg\?\.type === 'followed_users_updated'\) \{\s*setFeedFollowedNames\(msg\.users\)/)
  })
})
