import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * "[K] xqc switched to Just Chatting" showed in the terminal alone: kick tells followers of a switch from a webhook
 * the server holds for the channel, and the extension's two-minute live poll only ever noticed a go-live. The list the
 * poll reads names each card's game, so a channel live at two answers in a row on another game is a switch, said
 * through the follow frame's own path. Real code (pollFollowedLive), sliced.
 */
const BG = readFileSync(join(import.meta.dir, '..', 'src', 'background', '02-auth-live.js'), 'utf8')
const from = BG.indexOf('const LIVE_PLATFORMS')
const CODE = BG.slice(from, BG.indexOf('// A stream frame', from))

function rig(answer) {
  const told = []
  const env = {
    API_URL: 'https://heatsync.org',
    LIVE_NOTIFY_THROTTLE_MS: 30 * 60 * 1000,
    LIVE_FETCH_TIMEOUT_MS: 8000,
    getAuthCookie: async () => 'tok',
    LF_WATCH_KEY: 'heatsync_local_watch',
    lfRead: async () => [],
    browser: { storage: { local: {} } },
    fetchWithTimeout: async () => ({ ok: true, json: async () => ({ streams: answer() }) }),
    loadLiveStatusState: async () => {},
    saveLiveStatusState: async () => {},
    recomputeBadge: () => {},
    updateLiveBadgeTooltip: () => {},
    broadcastToTabs: () => {},
    endGoLiveBroadcast: async () => {},
    announceWentLive: () => {},
    announceSwitched: (u, p, s, was) => told.push(`${p}:${u} ${was} -> ${s.game}`),
    claimGoLiveToast: async () => true,
    fireLiveCoalescedNotification: () => {},
    fireLiveNotificationFromStream: () => {},
  }
  const names = Object.keys(env)
  const fn = new Function(
    ...names,
    `let _liveStatusState = { lastSeenLive: {}, lastNotifiedAt: {}, peers: {} }
let _liveStatusInitialized = true, _liveFollowedCount = 0, _liveFollowedSnapshot = [], _livePollInflight = false
${CODE}
return { pollFollowedLive, push: (e) => _liveFollowedSnapshot.push(e) }`,
  )
  return { told, ...fn(...names.map((n) => env[n])) }
}

const card = (username, platform, game) => ({ username, platform, game, viewerCount: 5 })

describe('the live poll hears a switch', () => {
  test('a channel live at two answers on another game is one switch, kick as much as twitch', async () => {
    let list = [card('xqc', 'kick', 'Slots'), card('strm', 'twitch', 'Chess')]
    const w = rig(() => list)
    await w.pollFollowedLive()
    expect(w.told).toEqual([])
    list = [card('xqc', 'kick', 'Just Chatting'), card('strm', 'twitch', 'Chess')]
    await w.pollFollowedLive()
    expect(w.told).toEqual(['kick:xqc Slots -> Just Chatting'])
    await w.pollFollowedLive()
    expect(w.told).toHaveLength(1)
  })

  test('the first answer, a quiet one, a go-live and a card that names no game say nothing', async () => {
    let list = [card('xqc', 'kick', 'Slots')]
    const w = rig(() => list)
    await w.pollFollowedLive({ quiet: true })
    list = [card('xqc', 'kick', 'Just Chatting')]
    await w.pollFollowedLive({ quiet: true })
    expect(w.told).toEqual([])
    list = [card('xqc', 'kick', 'Just Chatting'), card('new', 'twitch', 'Chess')]
    await w.pollFollowedLive()
    list = [card('xqc', 'kick', ''), card('new', 'twitch', 'Chess')]
    await w.pollFollowedLive()
    list = [card('xqc', 'kick', 'Slots'), card('new', 'twitch', 'Chess')]
    await w.pollFollowedLive()
    expect(w.told).toEqual([])
  })

  test('a frame from the socket (no card behind it) is never a game it left', async () => {
    let list = [card('xqc', 'kick', 'Slots')]
    const w = rig(() => list)
    w.push({ key: 'kick:xqc', username: 'xqc', platform: 'kick', viewers: 0 })
    await w.pollFollowedLive()
    expect(w.told).toEqual([])
    list = [card('xqc', 'kick', 'Just Chatting')]
    await w.pollFollowedLive()
    expect(w.told).toEqual(['kick:xqc Slots -> Just Chatting'])
  })

  test('the switch takes the follow frame path, one row with the server frame', () => {
    expect(BG).toContain("handleFollowStreamEvent({\n    type: 'follow:stream:update',")
    expect(BG).toContain(
      "const dedupKey = `${msg.platform || ''}:${msg.channel}:${msg.type.replace('follow:', '')}:${msg.game || ''}`",
    )
  })
})
