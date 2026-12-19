import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * /hide on kick never landed (nightly s18, 12-18 and 12-19): the hide waited for the heatsync profile lookup
 * before touching the tab, and a kick lookup queues in the server's paced lane for up to 20s, so the rows
 * stayed, the box kept "/hide name" and its receipt sat pending. The name's own keys now land at once, the
 * profile's linked names follow when it answers, and a lookup that never answers costs at most ALIAS_LOOKUP_MS.
 * _tabHide, userAliasKeysNow and expandUserAliasKeys run for real.
 */
const SRC = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'input.js'), 'utf8')
const cut = (start, end) => {
  const s = SRC.indexOf(start)
  return SRC.slice(s, SRC.indexOf(end, s))
}
const BODY =
  cut('function userAliasKeysNow(', 'async function _toggleMcMute(') +
  cut('async function _tabHide(', '\n// Build the plain-text dump')

function harness(resolveIdentity) {
  const perTabHidden = new Map()
  const draws = []
  const env = { currentTab: 'k1' }
  const userKey = (u, p) => (u ? `${p}:${String(u).toLowerCase()}` : '') // the real one keys nothing for no name
  const isUserHiddenInTab = (u, p, tab) => !!perTabHidden.get(tab)?.has(userKey(u, p))
  const fn = new Function(
    'perTabHidden',
    'userKey',
    'getUserAliasKeys',
    'resolveIdentity',
    'isUserHiddenInTab',
    'renderMessages',
    'showToast',
    't',
    'env',
    `let currentTab = env.currentTab\n${BODY}\nreturn { _tabHide, expandUserAliasKeys, ALIAS_LOOKUP_MS }`,
  )(
    perTabHidden,
    userKey,
    () => [],
    resolveIdentity,
    isUserHiddenInTab,
    (tab) => draws.push(tab),
    () => {},
    (k) => k,
    env,
  )
  return { ...fn, perTabHidden, draws }
}

describe('/hide does not wait for the profile lookup', () => {
  test('the name is hidden in the tab before a lookup that never answers', async () => {
    const h = harness(() => new Promise(() => {}))
    await h._tabHide('Someone', 'kick', 'hide')
    expect([...h.perTabHidden.get('k1')]).toEqual(['kick:someone'])
    expect(h.draws).toEqual(['k1'])
  })

  test("the profile's linked names follow when it answers", async () => {
    let answer
    const h = harness(() => new Promise((r) => (answer = r)))
    await h._tabHide('someone', 'kick', 'hide')
    answer({ profile: { twitch_username: 'SomeoneTw', kick_username: 'someone' } })
    await new Promise((r) => setTimeout(r, 0))
    expect([...h.perTabHidden.get('k1')].sort()).toEqual(['kick:someone', 'twitch:someonetw'])
  })

  test('an unhide given meanwhile is not undone by the late answer', async () => {
    let answer
    const h = harness(() => new Promise((r) => (answer = r)))
    await h._tabHide('someone', 'kick', 'hide')
    await h._tabHide('someone', 'kick', 'unhide')
    answer({ profile: { twitch_username: 'someonetw' } })
    await new Promise((r) => setTimeout(r, 0))
    expect(h.perTabHidden.has('k1')).toBe(false)
  })

  test('mute and block stop waiting on a lookup that never answers', async () => {
    const h = harness(() => new Promise(() => {}))
    const t0 = Date.now()
    expect(await h.expandUserAliasKeys('someone', 'kick')).toEqual(['kick:someone'])
    expect(Date.now() - t0).toBeLessThan(h.ALIAS_LOOKUP_MS + 1000)
  }, 10_000)
})
