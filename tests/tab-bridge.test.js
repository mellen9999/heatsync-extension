/**
 * Youtube sends and the bridge sweep (src/background/06-message-gate.js), 12-06 rules:
 *   - the extension never opens a window or a tab to send. No tab on the stream = 'no_youtube_tab'.
 *   - with no tab, a send tries heatsync's own youtube route; it says "cannot" (null) only when there is no
 *     heatsync session (or the route is unreachable); every refusal the route names comes back as 'yt_<code>'.
 *   - the sweep closes bridge tabs an OLDER build left open (youtube live_chat, kick privacy page), never a
 *     page of the user's.
 * The real code is carved out of the background parts and run against a fake browser.
 */

import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const SRC = bgSource()
const a = SRC.indexOf('const TAB_BRIDGE_MARK')
const b = SRC.indexOf('// ========== COSMETICS', a)
if (a < 0 || b < a) throw new Error('carve: the message gate moved')
const GATE = SRC.slice(a, b)
const PROGRAM = `${GATE}\nreturn { sendYoutubeChat, sendYoutubeViaApi, sweepBridgeTabs }`

const VID = '0sfDth4lMLc'
const OTHER = 'AAAAAAAAAAA'

function matches(pattern, url) {
  const bare = String(url).split('#')[0]
  const re = new RegExp(
    `^${pattern
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace('://*\\.', '://(?:.*\\.)?')
      .replace(/\*/g, '.*')}$`,
  )
  return re.test(bare)
}

function world({ tabs: initial = [], token = 'tok', replies = [], live = null } = {}) {
  const tabs = new Map(initial.map((t) => [t.id, { ...t }]))
  const created = []
  const removed = []
  const sent = []
  const posts = []
  const browser = {
    tabs: {
      get: async (id) => {
        if (!tabs.has(id)) throw new Error(`No tab with id: ${id}`)
        return tabs.get(id)
      },
      query: async ({ url }) => [...tabs.values()].filter((t) => matches(url, t.url)),
      create: async (o) => {
        created.push(o)
        return { id: 999 }
      },
      remove: async (id) => {
        tabs.delete(id)
        removed.push(id)
      },
      sendMessage: async (id, msg) => {
        sent.push([id, msg.type])
        const t = tabs.get(id)
        if (!t) throw new Error(`No tab with id: ${id}`)
        if (t.onMessage) return t.onMessage(msg)
        return undefined
      },
    },
    windows: {
      create: async (o) => {
        created.push(o)
        return { id: 1, tabs: [{ id: 999 }] }
      },
    },
  }
  const queue = [...replies]
  const fetchWithTimeout = async (url, opts) => {
    posts.push({ url, auth: opts.headers.Authorization, body: JSON.parse(opts.body) })
    // a reply is a status, or { status, body } (json), or { status, text } (a body that is not json)
    const r = queue.shift() ?? 200
    const { status, body, text } = typeof r === 'number' ? { status: r } : r
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => (text !== undefined ? JSON.parse(text) : body),
    }
  }
  const api = new Function(
    'browser',
    'log',
    'fetchWithTimeout',
    'API_URL',
    'authToken',
    'getAuthCookie',
    'tokenAfterRejection',
    PROGRAM,
  )(
    browser,
    () => {},
    fetchWithTimeout,
    'https://heatsync.org',
    token,
    async () => token,
    async () => live,
  )
  return { ...api, tabs, created, removed, sent, posts }
}

const ytTab = (id, vid, onMessage) => ({ id, url: `https://www.youtube.com/watch?v=${vid}`, onMessage })
const send = (w, o = {}) => w.sendYoutubeChat({ videoId: VID, text: 'hi', ...o })

describe('a youtube send never opens a window or a tab', () => {
  test('no tab on the stream: the answer is no_youtube_tab, nothing created', async () => {
    const w = world({ tabs: [ytTab(1, OTHER)] })
    expect(await send(w)).toEqual({ ok: false, error: 'no_youtube_tab' })
    expect(w.created).toEqual([])
    expect(w.sent).toEqual([])
  })

  test('no tab at all, no video id, no sender tab: the same answer', async () => {
    const w = world()
    expect(await w.sendYoutubeChat({ videoId: '', text: 'hi' })).toEqual({ ok: false, error: 'no_youtube_tab' })
    expect(w.created).toEqual([])
  })

  test('a tab open on that stream takes the send and its answer comes back', async () => {
    const w = world({ tabs: [ytTab(1, OTHER), ytTab(2, VID, () => ({ ok: true, ytUsername: 'devown' }))] })
    expect(await send(w)).toEqual({ ok: true, ytUsername: 'devown' })
    expect(w.sent).toEqual([[2, 'youtube_send_relay']])
    expect(w.created).toEqual([])
  })

  test('a tab nothing in it heard: no_chat_frame, still nothing created', async () => {
    const w = world({ tabs: [ytTab(2, VID, () => undefined)] })
    expect(await send(w)).toEqual({ ok: false, error: 'no_chat_frame' })
    const gone = world({
      tabs: [
        ytTab(2, VID, () => {
          throw new Error('Could not establish connection. Receiving end does not exist.')
        }),
      ],
    })
    expect(await send(gone)).toEqual({ ok: false, error: 'no_chat_frame' })
    expect(w.created).toEqual([])
    expect(gone.created).toEqual([])
  })

  test('a tab that took the line and died mid-way is reported, never re-driven', async () => {
    const w = world({
      tabs: [
        ytTab(2, VID, () => {
          throw new Error('The message port closed before a response was received.')
        }),
      ],
    })
    const r = await send(w)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/port closed/)
    expect(w.sent).toHaveLength(1)
    expect(w.created).toEqual([])
  })

  test('without a video id only the sender page itself is driven, and only if it is youtube', async () => {
    const w = world({
      tabs: [
        { id: 5, url: 'https://www.youtube.com/watch?v=zzzzzzzzzzz', onMessage: () => ({ ok: true }) },
        { id: 6, url: 'https://www.twitch.tv/x' },
      ],
    })
    expect(await w.sendYoutubeChat({ videoId: '', text: 'hi', senderTabId: 5 })).toEqual({ ok: true })
    expect(await w.sendYoutubeChat({ videoId: '', text: 'hi', senderTabId: 6 })).toEqual({
      ok: false,
      error: 'no_youtube_tab',
    })
    expect(w.created).toEqual([])
  })
})

describe("heatsync's own youtube route (no tab on the stream)", () => {
  test('a send goes to /api/youtube/chat/send with the video id and the text, as the account', async () => {
    const w = world()
    expect(await w.sendYoutubeViaApi(VID, 'gm chat')).toEqual({ ok: true, via: 'heatsync' })
    expect(w.posts).toEqual([
      {
        url: 'https://heatsync.org/api/youtube/chat/send',
        auth: 'Bearer tok',
        body: { videoId: VID, text: 'gm chat' },
      },
    ])
  })

  test('no session (401 twice) or no live token after a 401: null, the caller keeps its own answer', async () => {
    const twice = world({ replies: [401, 401], live: 'tok2' })
    expect(await twice.sendYoutubeViaApi(VID, 'hi')).toBeNull()
    expect(twice.posts.length).toBe(2)
    const once = world({ replies: [401] })
    expect(await once.sendYoutubeViaApi(VID, 'hi')).toBeNull()
    expect(once.posts.length).toBe(1)
  })

  test('a network error is a failed connection, never thrown and never "no tab / sign in"', async () => {
    const w = world()
    const boom = new Function(
      'browser',
      'log',
      'fetchWithTimeout',
      'API_URL',
      'authToken',
      'getAuthCookie',
      'tokenAfterRejection',
      PROGRAM,
    )(
      {},
      () => {},
      async () => {
        throw new Error('offline')
      },
      'https://heatsync.org',
      'tok',
      async () => 'tok',
      async () => null,
    )
    expect(await boom.sendYoutubeViaApi(VID, 'hi')).toEqual({ ok: false, error: 'connect_failed' })
    expect(w.posts).toEqual([])
  })

  test.each([
    ['not_linked', 403],
    ['needs_post_permission', 403],
    ['not_live', 409],
    ['chat_disabled', 409],
    ['quota_exhausted', 503],
    ['rate_limited', 429],
  ])("the route says %s (%i): yt_%s, never the tab path's own code", async (code, status) => {
    const w = world({ replies: [{ status, body: { error: 'x', error_code: code } }] })
    expect(await w.sendYoutubeViaApi(VID, 'hi')).toEqual({ ok: false, error: `yt_${code}` })
    expect(w.posts.length).toBe(1)
  })

  test('the route names a reason after a 401 retry: that reason is said', async () => {
    const w = world({ replies: [401, { status: 403, body: { error_code: 'not_linked' } }], live: 'tok2' })
    expect(await w.sendYoutubeViaApi(VID, 'hi')).toEqual({ ok: false, error: 'yt_not_linked' })
  })

  test.each([
    ['rejected', 422],
    ['upstream', 502],
    ['duplicate', 409],
    ['something_new', 418],
  ])('%s (%i) has no next step to name: send_failed', async (code, status) => {
    const w = world({ replies: [{ status, body: { error_code: code } }] })
    expect(await w.sendYoutubeViaApi(VID, 'hi')).toEqual({ ok: false, error: 'send_failed' })
  })

  test("a refusal that carries youtube's own reason says it: chat_restricted with the reason, never a plain failure", async () => {
    const w = world({ replies: [{ status: 422, body: { error_code: 'rejected', detail: 'liveChatBanned' } }] })
    expect(await w.sendYoutubeViaApi(VID, 'hi')).toEqual({
      ok: false,
      error: 'chat_restricted',
      reason: 'liveChatBanned',
    })
    // a reason that is not text, or runs on, is bounded; an empty one is the plain failure
    const odd = world({ replies: [{ status: 422, body: { error_code: 'rejected', detail: { a: 1 } } }] })
    expect(await odd.sendYoutubeViaApi(VID, 'hi')).toEqual({ ok: false, error: 'send_failed' })
    const long = world({ replies: [{ status: 422, body: { error_code: 'rejected', detail: 'x'.repeat(500) } }] })
    expect((await long.sendYoutubeViaApi(VID, 'hi')).reason.length).toBe(80)
  })

  test('a body that is not json, or has no code, or a non-string one: send_failed', async () => {
    for (const reply of [
      { status: 403, text: '<html>nope' },
      { status: 503, body: null },
      { status: 409, body: { error: 'conflict' } },
      { status: 403, body: { error_code: { not_linked: true } } },
      { status: 403, body: { error_code: '__proto__' } },
      { status: 500 },
    ]) {
      expect(await world({ replies: [reply] }).sendYoutubeViaApi(VID, 'hi')).toEqual({
        ok: false,
        error: 'send_failed',
      })
    }
  })

  test('a 401 retries once under the live cookie', async () => {
    const w = world({ replies: [401, 200], live: 'tok2' })
    expect(await w.sendYoutubeViaApi(VID, 'hi')).toEqual({ ok: true, via: 'heatsync' })
    expect(w.posts.map((p) => p.auth)).toEqual(['Bearer tok', 'Bearer tok2'])
  })

  test('no session, or no video id: nothing is posted', async () => {
    const w = world({ token: '' })
    expect(await w.sendYoutubeViaApi(VID, 'hi')).toBeNull()
    expect(await world().sendYoutubeViaApi('', 'hi')).toBeNull()
    expect(w.posts).toEqual([])
  })
})

describe('sweep: leftovers of an older build', () => {
  test('a youtube bridge window and kick privacy page are closed; the places the user opened are not', async () => {
    const w = world({
      tabs: [
        { id: 1, url: `https://www.youtube.com/live_chat?v=${VID}#hs-bridge` },
        { id: 2, url: 'https://kick.com/privacy-policy#hs-bridge' },
        { id: 3, url: `https://www.youtube.com/live_chat?v=${VID}` }, // the user's own popout chat
        { id: 4, url: 'https://kick.com/privacy-policy' }, // the user reading kick's policy
        ytTab(5, VID),
      ],
    })
    await w.sweepBridgeTabs()
    expect(w.removed.sort()).toEqual([1, 2])
    expect(w.created).toEqual([])
  })
})
