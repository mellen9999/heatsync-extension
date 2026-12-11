// youtube chat needs no heatsync login. signed out (no auth cookie), through the real worker:
//   1. the socket joins as a viewer and the youtube:subscribe frame goes out; the server's youtube:chat frames reach the tabs
//   2. the browser's own innertube tap (no heatsync, no cookie) still reads the stream when the server is silent
// so the old "youtube chat needs heatsync login" banner said something untrue.
import { afterEach, describe, expect, test } from 'bun:test'
import { bootSw, disposeAll, json, tabSender } from './harness/sw.js'

afterEach(disposeAll)

const TAB_URL = 'https://www.twitch.tv/kripp'
const tab = tabSender(7, TAB_URL)
const VID = 'abcdefghijk'
const WATCH = `https://www.youtube.com/watch?v=${VID}`
const batches = (sw) => sw.broadcasts('youtube_chat_batch').map((m) => m.message)

async function bootSignedOut() {
  const sw = await bootSw({ cookies: [], tabs: [{ id: 7, url: TAB_URL }], sockets: 'open' })
  await sw.advance(5_001)
  await sw.settle()
  return sw
}

describe('youtube chat signed out', () => {
  test('get_auth_state says signed out, and the subscribe still goes to the server and its chat reaches the tab', async () => {
    const sw = await bootSignedOut()
    expect(await sw.send({ type: 'get_auth_state' }, tab)).toMatchObject({ loggedIn: false })
    await sw.send({ type: 'youtube_ws_subscribe', url: WATCH, channelId: 'c1' }, tab)
    await sw.advance(2_000)
    const ws = sw.socket()
    expect(ws.frames.filter((f) => f.type === 'authenticate')).toEqual([])
    expect(ws.frames.filter((f) => f.type === 'youtube:subscribe')).toEqual([
      expect.objectContaining({ url: WATCH, channelId: 'c1' }),
    ])
    ws.receive({
      type: 'youtube:chat',
      videoId: VID,
      channelId: 'c1',
      messages: [{ id: 'm1', type: 'text', user: 'viewer', text: 'hello', timestamp: Date.now() }],
    })
    await sw.settle()
    expect(batches(sw)).toEqual([
      expect.objectContaining({
        channelId: 'c1',
        messages: [expect.objectContaining({ user: 'viewer', text: 'hello' })],
      }),
    ])
  })

  test('server silent: the worker opens the browser-side innertube tap with no heatsync login and the lines arrive', async () => {
    const sw = await bootSignedOut()
    const chat = {
      id: 'tap-1',
      authorName: { simpleText: 'tapper' },
      message: { runs: [{ text: 'read without an account' }] },
      timestampUsec: String(Date.now() * 1000),
    }
    const data = {
      contents: {
        liveChatRenderer: {
          continuations: [{ invalidationContinuationData: { continuation: 'C1' } }],
          actions: [{ addChatItemAction: { item: { liveChatTextMessageRenderer: chat } } }],
        },
      },
    }
    sw.net.on(
      `https://www.youtube.com/live_chat?v=${VID}`,
      () => new Response(`<html><script>window["ytInitialData"] = ${JSON.stringify(data)};</script></html>`),
    )
    sw.net.on(/youtubei\/v1\/live_chat\/get_live_chat/, json({ continuationContents: { liveChatContinuation: {} } }))
    await sw.send({ type: 'youtube_ws_subscribe', url: WATCH, channelId: 'c1' }, tab)
    await sw.advance(2_000)
    expect(batches(sw)).toEqual([])
    await sw.advance(6 * 60_000) // past the silence window, over the 30s keepalive ticks
    const asked = sw.net.callsTo('www.youtube.com/live_chat')
    expect(asked).toHaveLength(1)
    expect(asked[0].headers.authorization).toBeUndefined()
    expect(batches(sw).flatMap((b) => b.messages.map((m) => m.text))).toContain('read without an account')
  })
})

describe('the banner that said otherwise is gone', () => {
  test('no source draws or calls it, and no language carries its words', async () => {
    const { readdirSync, readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const mc = join(import.meta.dir, '..', 'src', 'multichat')
    for (const f of readdirSync(mc).filter((n) => n.endsWith('.js'))) {
      const s = readFileSync(join(mc, f), 'utf8')
      expect(s, f).not.toContain('showAuthLoginBanner')
      expect(s, f).not.toContain('mc_pa_yt_needs_login')
    }
    const loc = join(import.meta.dir, '..', 'src', '_locales')
    for (const c of readdirSync(loc))
      expect(readFileSync(join(loc, c, 'messages.json'), 'utf8'), c).not.toContain('mc_pa_yt_needs_login')
  })
})
