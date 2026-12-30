import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { t } from './en-t.js'

/**
 * Follows with no account: kept on this browser (lib/local-follows.js), read by the feed, the inline
 * [OP]/[RE] filter and the follow button, moved to the account on sign-in. Real code, sliced.
 */
const SRC = join(import.meta.dir, '..', 'src')
const read = (f) => readFileSync(join(SRC, f), 'utf8')
const carve = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)))
const LIB = read('lib/local-follows.js').replace(/^export /gm, '')

function fakeStore(init) {
  const data = init ? { heatsync_local_follows: init } : {}
  return {
    data,
    get: async (k) => ({ [k]: data[k] }),
    set: async (o) => {
      Object.assign(data, o)
    },
  }
}
const lib = (store) =>
  new Function('store', `${LIB}\nreturn { lfRead, lfAdd, lfRemove, lfMerge, lfFollowPath, LF_CAP }`)(store)
const ids = (s) => (s.data.heatsync_local_follows || []).map((e) => e.id)

describe('the local list', () => {
  test('add, repeat, remove', async () => {
    const s = fakeStore()
    const l = lib(s)
    expect(await l.lfAdd(s, 'a1', 'bob')).toBe('added')
    expect(await l.lfAdd(s, 'a1', 'bob')).toBe('have')
    expect(ids(s)).toEqual(['a1'])
    await l.lfRemove(s, 'a1')
    expect(ids(s)).toEqual([])
  })
  test('the 201st is refused, a bad id too', async () => {
    const s = fakeStore(Array.from({ length: 200 }, (_, i) => ({ id: `u${i}`, username: `n${i}` })))
    const l = lib(s)
    expect(await l.lfAdd(s, 'one-more', 'x')).toBe('full')
    expect(await l.lfAdd(s, 'no spaces', 'x')).toBe('error')
    expect(ids(s)).toHaveLength(200)
  })
  test('a broken store is an empty list, never a throw', async () => {
    const l = lib(null)
    const bad = {
      get: async () => {
        throw new Error('x')
      },
      set: async () => {
        throw new Error('x')
      },
    }
    expect(await l.lfRead(bad)).toEqual([])
    expect(await l.lfAdd(bad, 'a', 'b')).toBe('error')
  })
  test('a kick id names the person, nobody else does', () => {
    const l = lib(null)
    expect(l.lfFollowPath({ id: 'kick_12', username: 'a b' })).toBe('/api/follow/kick_12?kickUsername=a%20b')
    expect(l.lfFollowPath({ id: 'abc', username: 'x' })).toBe('/api/follow/abc')
  })
})

describe('the merge on sign-in', () => {
  const entries = ['a', 'b', 'c', 'd'].map((id) => ({ id, username: id }))
  test('only a finished follow leaves; 5xx and a throw stay', async () => {
    const s = fakeStore(entries)
    const l = lib(s)
    const answers = { a: 200, b: 500, c: 'throw', d: 409 }
    const moved = await l.lfMerge(s, async (e) => {
      if (answers[e.id] === 'throw') throw new Error('offline')
      return answers[e.id]
    })
    expect(moved).toBe(2)
    expect(ids(s)).toEqual(['b', 'c'])
  })
  test('400 and 404 are dropped, they can never work', async () => {
    const s = fakeStore(entries.slice(0, 2))
    const l = lib(s)
    await l.lfMerge(s, async (e) => (e.id === 'a' ? 400 : 404))
    expect(ids(s)).toEqual([])
  })
  test('429 stops the run and keeps the rest', async () => {
    const s = fakeStore(entries)
    const l = lib(s)
    const asked = []
    await l.lfMerge(s, async (e) => {
      asked.push(e.id)
      return e.id === 'b' ? 429 : 200
    })
    expect(asked).toEqual(['a', 'b'])
    expect(ids(s)).toEqual(['b', 'c', 'd'])
  })
  test('a follow added during the run survives it', async () => {
    const s = fakeStore(entries.slice(0, 2))
    const l = lib(s)
    await l.lfMerge(s, async (e) => {
      if (e.id === 'a') await l.lfAdd(s, 'late', 'late')
      return 200
    })
    expect(ids(s)).toEqual(['late'])
  })
})

describe('the follow button signed out', () => {
  const CARD = read('multichat/profile-card.js')
  const FOLLOW = carve(CARD, 'function pcKickNameHint(', '// Heatsync block/unblock')
  const LOCAL = read('multichat/local-follows.js')
  function rig(auth) {
    const store = fakeStore()
    const asked = []
    const toasts = []
    const fn = new Function(
      'env',
      `const { apiFetch, showToast, t, hsAuthToken, renderProfileCardView, _patchProfileCacheRel, safeSendMessage, api, cleanup } = env
let activeProfileCard = null
let feedLoaded = true
${LIB}
${LOCAL}
${FOLLOW}
return { pcToggleFollow, hsLocalFollowing, hsLocalFollowOverlay }`,
    )({
      apiFetch: async (...a) => {
        asked.push(a)
        return { ok: true }
      },
      showToast: (m, k) => toasts.push([m, k]),
      t,
      hsAuthToken: auth,
      renderProfileCardView: () => {},
      _patchProfileCacheRel: () => {},
      safeSendMessage: () => {},
      api: { storage: { local: store } },
      cleanup: { addListener: () => {} },
    })
    return { ...fn, store, asked, toasts }
  }
  test('follows on this device, sends nothing, toasts the plain follow line', async () => {
    const r = rig(false)
    await r.pcToggleFollow('u1', 'bob', false)
    expect(r.asked).toEqual([])
    expect(ids(r.store)).toEqual(['u1'])
    expect(r.hsLocalFollowing('u1')).toBe(true)
    expect(r.toasts).toEqual([[t('mc_profile_following', ['bob']), 'success']])
    expect(r.hsLocalFollowOverlay({ id: 'u1' }).relationship.youFollow).toBe(true)
    await r.pcToggleFollow('u1', 'bob', true)
    expect(ids(r.store)).toEqual([])
    expect(r.asked).toEqual([])
    expect(r.hsLocalFollowOverlay({ id: 'u1' }).relationship.youFollow).toBe(false)
  })
  test('the 201st says why, in plain words', async () => {
    const r = rig(false)
    r.store.data.heatsync_local_follows = Array.from({ length: 200 }, (_, i) => ({ id: `u${i}`, username: 'n' }))
    await r.pcToggleFollow('extra', 'bob', false)
    expect(r.toasts).toEqual([[t('mc_local_follow_full'), 'error']])
    expect(ids(r.store)).toHaveLength(200)
  })
  test('signed in is untouched: the account is asked', async () => {
    const r = rig(true)
    await r.pcToggleFollow('u1', 'bob', false)
    expect(r.asked[0][0]).toBe('/api/follow/u1')
    expect(ids(r.store)).toEqual([])
  })
})

describe('the feed signed out', () => {
  const LOCAL_FEED = read('multichat/local-follows.js')
  const FEED = carve(read('multichat/social.js'), 'async function fetchFeed', '// Onboarding card')
  function rig(follows) {
    const asked = []
    const state = { follows }
    const fn = new Function(
      'env',
      `const { apiFetch, isOpMsg, hsPaneTaken, feedBookmarksLoad, log, api } = env
const hsAuthToken = false
let feedLoading = false, feedLoaded = false, feedMessages = [], feedPage = 1, feedCursor = null, feedHasMore = true
let feedRendered = 0, feedLastFetch = 0, currentTab = 'x'
${LIB}
${LOCAL_FEED}
const noteSeenEvent = () => {}
const renderFeed = () => {}
const renderFeedAppend = () => {}
${FEED}
return { fetchFeed, get: () => ({ feedMessages, feedCursor, feedHasMore, feedLoaded }) }`,
    )({
      apiFetch: async (path) => {
        asked.push(path)
        if (path.startsWith('/api/messages/hot'))
          return { ok: true, data: { messages: [{ base36_id: 'h1', username: 'z' }] } }
        return {
          ok: true,
          data: { messages: [{ base36_id: `m${asked.length}`, username: 'bob' }], pagination: { nextCursor: 'c1' } },
        }
      },
      api: { storage: { local: fakeStore(follows) } },
      isOpMsg: () => true,
      hsPaneTaken: () => false,
      feedBookmarksLoad: () => {},
      log: () => {},
      state,
    })
    return { ...fn, asked }
  }
  test('asks for the followed authors by time, no login, then pages by cursor', async () => {
    const r = rig([
      { id: 'u1', username: 'a' },
      { id: 'kick_9', username: 'b' },
    ])
    await r.fetchFeed()
    expect(r.asked).toEqual(['/api/messages?authors=u1,kick_9&sort=time&limit=30'])
    expect(r.get().feedCursor).toBe('c1')
    expect(r.get().feedHasMore).toBe(true)
    await r.fetchFeed(true)
    expect(r.asked[1]).toBe('/api/messages?authors=u1,kick_9&sort=time&limit=30&cursor=c1')
  })
  test('no follows: no request, and no stranger fills the feed (it is follows only, hot is a link)', async () => {
    const r = rig([])
    await r.fetchFeed()
    expect(r.asked).toEqual([])
    expect(r.get().feedMessages).toEqual([])
    expect(r.get().feedLoaded).toBe(true)
  })
})

describe('the background signed out', () => {
  const AUTH = read('background/02-auth-live.js')
  const FETCH = `${carve(AUTH, 'async function fetchFollowedUsers', '\n}\n')}\n}\n`
  const MERGE = carve(AUTH, 'let _mergingLocalFollows', '// signed out, a follow made')
  test('the inline-row filter reads the local usernames, empty names left out', async () => {
    const store = fakeStore([
      { id: 'u1', username: 'Bob' },
      { id: 'u2', username: '' },
    ])
    const sent = []
    const env = new Function(
      'env',
      `const { getAuthCookie, browser, broadcastToTabs } = env
let followedUsers = ['stale']
${LIB}
${FETCH}
return { fetchFollowedUsers, get: () => followedUsers }`,
    )({
      getAuthCookie: async () => null,
      browser: { storage: { local: store } },
      broadcastToTabs: (m) => sent.push(m),
    })
    await env.fetchFollowedUsers()
    expect(env.get()).toEqual(['Bob'])
    expect(sent).toEqual([{ type: 'followed_users_updated', users: ['Bob'] }])
  })
  test('the merge posts each follow with the login and removes only the finished ones', async () => {
    const store = fakeStore([
      { id: 'a', username: 'a' },
      { id: 'kick_5', username: 'k' },
      { id: 'c', username: 'c' },
    ])
    const calls = []
    const statuses = { a: 200, kick_5: 500, c: 404 }
    const run = new Function(
      'env',
      `const { browser, fetchWithTimeout, API_URL, log } = env
${LIB}
${MERGE}
return mergeLocalFollows`,
    )({
      browser: { storage: { local: store } },
      API_URL: 'https://x',
      log: () => {},
      fetchWithTimeout: async (url, opts) => {
        calls.push([url, opts.method, opts.headers.Authorization])
        const id = url.split('/api/follow/')[1].split('?')[0]
        return { status: statuses[id], body: null }
      },
    })
    await run('tok')
    expect(calls.map((c) => c[0])).toEqual([
      'https://x/api/follow/a',
      'https://x/api/follow/kick_5?kickUsername=k',
      'https://x/api/follow/c',
    ])
    expect(calls[0].slice(1)).toEqual(['POST', 'Bearer tok'])
    expect(ids(store)).toEqual(['kick_5'])
  })
})

describe('channels followed by name only', () => {
  const run = (body) => new Function(`${LIB}\n${body}`)()

  test('a name makes an entry the live check reads, anything else makes none', () => {
    expect(
      run(
        `return [lfWatchEntry('twitch','Shroud'), lfWatchEntry('kick','some-slug'), lfWatchEntry('twitch','some-slug'), lfWatchEntry('youtube','x'), lfWatchEntry('kick','')]`,
      ),
    ).toEqual([
      { id: 'w-twitch-shroud', username: 'shroud' },
      { id: 'w-kick-some-slug', username: 'some-slug' },
      null,
      null,
      null,
    ])
  })

  test('their own key: add many keeps the cap and never touches the device follows', async () => {
    const store = fakeStore([{ id: '123', username: 'a' }])
    const got = await new Function(
      'store',
      `${LIB}\nreturn (async () => {
        const r = await lfAddMany(store, [lfWatchEntry('twitch','amy'), lfWatchEntry('twitch','amy'), lfWatchEntry('kick','kim')], LF_WATCH_KEY)
        return { r, watch: await lfRead(store, LF_WATCH_KEY), follows: await lfRead(store) }
      })()`,
    )(store)
    expect(got.r).toEqual({ added: 2, have: 1, full: false })
    expect(got.watch.map((e) => e.id)).toEqual(['w-twitch-amy', 'w-kick-kim'])
    expect(got.follows).toEqual([{ id: '123', username: 'a' }])
  })
})
