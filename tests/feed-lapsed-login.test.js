/**
 * The follows filter answers a lapsed login as a 200 with { messages: [], error: 'Authentication required for
 * following filter' } instead of a 401. That used to read as an empty feed ("nobody you follow has posted yet")
 * and skipped the worker's 401 self-heal. Real code, sliced: the worker's api_fetch branch and its match, and
 * fetchFeed, wired end to end.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bgSource } from './bg-src.js'
import { t } from './en-t.js'

const BG = bgSource()
const SOCIAL = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'social.js'), 'utf8')
const carve = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)))

const MATCH = carve(BG, 'const AUTH_REQUIRED_FILTER', 'async function retrieveToken()')
const BRANCH = carve(BG, "} else if (message.type === 'api_fetch') {", "} else if (message.type === 'api_upload') {")
const FETCH_FEED = SOCIAL.slice(
  SOCIAL.indexOf('async function fetchFeed('),
  SOCIAL.indexOf('\n}\n', SOCIAL.indexOf('async function fetchFeed(')) + 3,
)

const SOFT = { messages: [], error: 'Authentication required for following filter' }

/** the worker: a server whose answers `serve(token)` returns { status, body } for */
function worker({ serve, cookie = null, stored = 'old-token' }) {
  const seen = []
  const env = {
    API_URL: 'https://heatsync.org',
    authToken: stored,
    getAuthCookie: async () => stored,
    tokenAfterRejection: async (rejected) => (cookie && cookie !== rejected ? cookie : null),
    fetchWithTimeout: async (url, opts) => {
      const token = opts.headers.Authorization?.replace('Bearer ', '') || null
      seen.push({ url, token })
      const { status, body } = serve(token)
      return { ok: status >= 200 && status < 300, status, json: async () => body }
    },
  }
  const names = Object.keys(env)
  const handle = new Function(
    ...names,
    `${MATCH}\nreturn function (message, sender, sendResponse) { if (message.type === '__none__') {\n${BRANCH} } }`,
  )(...names.map((n) => env[n]))
  const ask = (path, over = {}) =>
    new Promise((resolve) => handle({ type: 'api_fetch', path, method: 'GET', auth: true, ...over }, {}, resolve))
  return { ask, seen }
}
const FOLLOWING = '/api/messages?sort=time&limit=30&page=1&following=true'

describe('the worker reads the 200 with the auth line as a refused login', () => {
  test('a refused login: told 401, the live cookie asked once, then no more', async () => {
    const w = worker({ serve: () => ({ status: 200, body: SOFT }) })
    const r = await w.ask(FOLLOWING)
    expect(r).toMatchObject({ ok: false, status: 401, error: 'Authentication required for following filter' })
    // one with the stored login; the public re-ask a lapsed GET gets (it ends the same way)
    expect(w.seen.map((s) => s.token)).toEqual(['old-token', null])
  })
  test('the cookie moved on: the self-heal retries under it and the feed comes back', async () => {
    const posts = { messages: [{ base36_id: 'a1' }], pagination: { hasMore: false } }
    const w = worker({
      cookie: 'live-token',
      serve: (tok) => (tok === 'live-token' ? { status: 200, body: posts } : { status: 200, body: SOFT }),
    })
    const r = await w.ask(FOLLOWING)
    expect(r).toEqual({ ok: true, data: posts })
    expect(w.seen.map((s) => s.token)).toEqual(['old-token', 'live-token'])
  })
  test('narrow: another error line, a 200 with posts, or a non-GET is not a refused login', async () => {
    const other = worker({ serve: () => ({ status: 200, body: { messages: [], error: 'something else' } }) })
    expect(await other.ask(FOLLOWING)).toEqual({ ok: true, data: { messages: [], error: 'something else' } })
    const fine = worker({ serve: () => ({ status: 200, body: { messages: [{ base36_id: 'x' }] } }) })
    expect((await fine.ask(FOLLOWING)).ok).toBe(true)
    // a line that merely contains the words, or a 2xx that is not a 200
    const near = worker({ serve: () => ({ status: 201, body: SOFT }) })
    expect((await near.ask(FOLLOWING)).ok).toBe(true)
    const embedded = worker({
      serve: () => ({ status: 200, body: { error: 'x Authentication required for following filter' } }),
    })
    expect((await embedded.ask(FOLLOWING)).ok).toBe(true)
  })
  test('a real 401 behaves as before: told 401 with the server words', async () => {
    const w = worker({ serve: () => ({ status: 401, body: { error: 'Unauthorized' } }) })
    expect(await w.ask(FOLLOWING)).toMatchObject({ ok: false, status: 401, error: 'Unauthorized' })
  })
})

describe('the follows feed on a lapsed login', () => {
  function run(serve) {
    const w = worker({ serve })
    const pane = { innerHTML: '' }
    const scope = {
      feedMessages: [],
      feedLoaded: false,
      feedLoading: false,
      feedPage: 1,
      feedRendered: 0,
      feedHasMore: true,
      feedLastFetch: 0,
      currentTab: 'feed',
      isOpMsg: () => true,
      hsLocalFollowMode: () => false,
      log() {},
      noteSeenEvent() {},
      feedBookmarksLoad() {},
      renderFeed() {
        scope.rendered = true
      },
      renderFeedAppend() {},
      hsPaneTaken: () => false,
      document: { getElementById: () => pane },
      t,
      console: { error() {} },
      apiFetch: (path, opts) => w.ask(path, { auth: opts?.auth !== false }),
    }
    const fetchFeed = new Function('scope', `with (scope) { ${FETCH_FEED}\n return fetchFeed }`)(scope)
    return { scope, pane, fetchFeed }
  }
  test('the 200 with the auth line shows the log in words, never the empty card, and the feed stays unloaded', async () => {
    const f = run(() => ({ status: 200, body: SOFT }))
    await f.fetchFeed()
    expect(f.pane.innerHTML).toContain('failed to load feed — log in at heatsync.org')
    expect(f.scope.feedLoaded).toBe(false)
    expect(f.scope.rendered).toBeUndefined()
  })
  test('a 200 with no posts and no error line is a real empty feed: loaded, rendered (the empty card)', async () => {
    const f = run(() => ({ status: 200, body: { messages: [], pagination: { hasMore: false } } }))
    await f.fetchFeed()
    expect(f.scope.feedLoaded).toBe(true)
    expect(f.scope.feedMessages).toEqual([])
  })
})
