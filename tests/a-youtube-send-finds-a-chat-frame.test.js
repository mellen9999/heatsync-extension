/**
 * A youtube send finds a chat frame.
 *
 * With the overlay on, a youtube watch tab has no live_chat iframe (native
 * chat is collapsed, the frame unloads). A send into that tab is heard only by
 * the page's other scripts, which answer nothing, so it resolved empty, not
 * with "receiving end does not exist". Both send paths took empty as final: a
 * send from heatsync.org acked ok:false with no reason, and the overlay's own
 * composer said "no response from tab". Neither ever opened the bridge tab
 * built for exactly this (gauntlet, strm_yt8).
 *
 * The real sendYoutubeChat + bridge code is carved out of background.js and
 * run against fake tabs.
 */

import { describe, expect, test } from 'bun:test'
import { bgSource } from './bg-src.js'

const BG_SRC = bgSource()
const start = BG_SRC.indexOf('const TAB_BRIDGE_MARK')
const end = BG_SRC.indexOf('// ========== COSMETICS', start)
const CARVED = BG_SRC.slice(start, end)

const VID = '0sfDth4lMLc'

// watch tab 1 has no chat frame: it answers empty. a bridge tab answers like youtube-content.js.
function load({
  watchAnswers = undefined,
  watchThrows = null,
  bridgeAnswers = { ok: true, ytUsername: 'devownpvp' },
  cookies = undefined, // names of the youtube cookies this browser holds; undefined = no cookie api
} = {}) {
  const tabs = new Map([[1, { id: 1, url: `https://www.youtube.com/watch?v=${VID}` }]])
  const sent = []
  let nextId = 100
  const browser = {
    ...(cookies && {
      cookies: { get: async ({ name }) => (cookies.includes(name) ? { name, value: 'x' } : null) },
    }),
    tabs: {
      onRemoved: { addListener() {} },
      get: async (id) => tabs.get(id) ?? Promise.reject(new Error('no tab')),
      query: async () => [...tabs.values()],
      update: async () => {},
      create: async ({ url }) => {
        const t = { id: nextId++, url }
        tabs.set(t.id, t)
        return t
      },
      remove: async (id) => tabs.delete(id),
      sendMessage: async (id, msg) => {
        sent.push({ id, type: msg.type })
        const bridge = (tabs.get(id)?.url || '').includes('#hs-bridge')
        if (bridge) return bridgeAnswers
        if (watchThrows) throw new Error(watchThrows)
        return watchAnswers
      },
    },
  }
  const fn = new Function('browser', 'log', `${CARVED}\nreturn { sendYoutubeChat, driveYoutubeChat, youtubeLoggedIn }`)
  const { sendYoutubeChat, driveYoutubeChat } = fn(browser, () => {})
  return { send: sendYoutubeChat, drive: driveYoutubeChat, sent, tabs }
}

describe('a youtube send finds a chat frame', () => {
  test('carve markers found', () => {
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
  })

  test('a watch tab with no chat frame is named, and no tab is opened to get round it', async () => {
    const { send, sent, tabs } = load()
    expect(await send({ videoId: VID, text: 'hi' })).toEqual({ ok: false, error: 'no_chat_frame' })
    expect(sent.filter((s) => s.type === 'youtube_send_relay').map((s) => s.id)).toEqual([1])
    expect([...tabs.keys()]).toEqual([1])
  })

  test('a chat frame that answered is final, even when it says no', async () => {
    const { send, sent } = load({ watchAnswers: { ok: false, error: 'rate_limited' } })
    expect(await send({ videoId: VID, text: 'hi' })).toEqual({ ok: false, error: 'rate_limited' })
    expect(sent.some((s) => s.id === 100)).toBe(false)
  })

  test('a frame that died mid-send is not re-driven, so nothing posts twice', async () => {
    const { send, sent } = load({ watchThrows: 'The message port closed before a response was received.' })
    const r = await send({ videoId: VID, text: 'hi' })
    expect(r.ok).toBe(false)
    expect(r.error).toContain('port closed')
    expect(sent.some((s) => s.id === 100)).toBe(false)
  })

  test('a failure always says why', async () => {
    const { send } = load()
    const r = await send({ videoId: VID, text: 'hi' })
    expect(r.ok).toBe(false)
    expect(r.error).toBeTruthy()
  })

  test('a mod action on a watch tab with no chat frame says so, and opens nothing either', async () => {
    const { drive, sent, tabs } = load()
    const r = await drive({ videoId: VID, payload: { type: 'youtube_mod_relay', action: 'delete', msgId: 'x' } })
    expect(r).toEqual({ ok: false, error: 'no_chat_frame' })
    expect(sent.filter((s) => s.type === 'youtube_mod_relay').map((s) => s.id)).toEqual([1])
    expect([...tabs.keys()]).toEqual([1])
  })

  test('no video id and no youtube sender tab is refused, never guessed', async () => {
    const { send, sent } = load()
    expect(await send({ text: 'hi' })).toEqual({ ok: false, error: 'no_youtube_tab' })
    expect(sent).toEqual([])
  })

  test('a chat frame that never answered, in a browser with no youtube login, says the cause is the login', async () => {
    const { send, sent } = load({ cookies: [] })
    expect(await send({ videoId: VID, text: 'hi' })).toEqual({ ok: false, error: 'yt_not_logged_in' })
    expect(sent.some((s) => s.id === 100)).toBe(false)
  })

  test('a box that is not there, signed out of youtube, says the login too', async () => {
    const { send } = load({ cookies: [], watchAnswers: { ok: false, error: 'no_input' } })
    expect(await send({ videoId: VID, text: 'hi' })).toEqual({ ok: false, error: 'yt_not_logged_in' })
  })

  test('logged into youtube, the same silence stays the retry copy: the login is not blamed', async () => {
    for (const cookie of ['SAPISID', '__Secure-3PAPISID']) {
      const { send } = load({ cookies: [cookie] })
      expect(await send({ videoId: VID, text: 'hi' })).toEqual({ ok: false, error: 'no_chat_frame' })
    }
  })

  test('only the two "nothing answered" codes are re-read as a login; every other answer is final', async () => {
    const { send } = load({ cookies: [], watchAnswers: { ok: false, error: 'rate_limited' } })
    expect(await send({ videoId: VID, text: 'hi' })).toEqual({ ok: false, error: 'rate_limited' })
  })
})
