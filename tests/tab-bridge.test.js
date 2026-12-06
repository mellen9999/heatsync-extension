/**
 * Youtube sends and the bridge sweep (src/background/06-message-gate.js), 12-06 rules:
 *   - the extension never opens a window or a tab to send. No tab on the stream = 'no_youtube_tab'.
 *   - with no tab, a send tries heatsync's own youtube route; it says "cannot" (null) for anything the
 *     caller should answer with its plain "open the stream" line.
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
    const status = queue.shift() ?? 200
    return { ok: status >= 200 && status < 300, status }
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
    const w = world({ tabs: [ytTab(1, OTHER), ytTab(2, VID, () => ({ ok: true, ytUsername: 'mellen' }))] })
    expect(await send(w)).toEqual({ ok: true, ytUsername: 'mellen' })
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
    expect(await w.sendYoutubeViaApi(VID, 'gm chat')).toEqual({ ok: true })
    expect(w.posts).toEqual([
      {
        url: 'https://heatsync.org/api/youtube/chat/send',
        auth: 'Bearer tok',
        body: { videoId: VID, text: 'gm chat' },
      },
    ])
  })

  test.each([401, 403, 409, 503])('%i means "cannot": null, the caller keeps its own answer', async (status) => {
    const w = world({ replies: [status] })
    expect(await w.sendYoutubeViaApi(VID, 'hi')).toBeNull()
  })

  test.each([422, 429, 502])('%i is youtube refusing: a failed send, said so', async (status) => {
    expect(await world({ replies: [status] }).sendYoutubeViaApi(VID, 'hi')).toEqual({ ok: false, error: 'send_failed' })
  })

  test('a 401 retries once under the live cookie', async () => {
    const w = world({ replies: [401, 200], live: 'tok2' })
    expect(await w.sendYoutubeViaApi(VID, 'hi')).toEqual({ ok: true })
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
