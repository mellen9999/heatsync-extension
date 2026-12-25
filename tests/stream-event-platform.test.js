// A streamer banned on twitch who only streams on youtube goes live on YOUTUBE.
// The event always carried platform 'youtube'; the page used to drop it, so the
// "went live" row linked to twitch.tv, the hover card looked the name up as a
// twitch login (no user, no avatar), and the tab it opened enabled twitch only.
import { describe, expect, test } from 'bun:test'
import { hsLiveChannelEntry, streamEventPlatform, streamEventUrl } from '../src/lib/utils.js'
import { mainSource } from './main-src.js'

const MAIN = mainSource()

describe('streamEventPlatform', () => {
  test('youtube / yt / kick map through, anything else is twitch', () => {
    expect(streamEventPlatform('youtube')).toBe('youtube')
    expect(streamEventPlatform('YT')).toBe('youtube')
    expect(streamEventPlatform('kick')).toBe('kick')
    expect(streamEventPlatform('twitch')).toBe('twitch')
    expect(streamEventPlatform(undefined)).toBe('twitch')
    expect(streamEventPlatform('weird')).toBe('twitch')
  })
})

describe('streamEventUrl', () => {
  test('twitch is unchanged', () => {
    expect(streamEventUrl('twitch', 'zq7')).toBe('https://twitch.tv/zq7#hs-live')
    expect(streamEventUrl(undefined, 'zq7')).toBe('https://twitch.tv/zq7#hs-live')
  })
  test('youtube opens the live stream by handle', () => {
    expect(streamEventUrl('youtube', 'streamer_d_3')).toBe('https://www.youtube.com/@streamer_d_3/live#hs-live')
    expect(streamEventUrl('youtube', '@streamer_d_3')).toBe('https://www.youtube.com/@streamer_d_3/live#hs-live')
  })
  test('kick opens kick, and the handle is encoded', () => {
    expect(streamEventUrl('kick', 'streamer_t_17')).toBe('https://kick.com/streamer_t_17#hs-live')
    expect(streamEventUrl('youtube', 'a/b')).toBe('https://www.youtube.com/@a%2Fb/live#hs-live')
  })
})

describe('hsLiveChannelEntry enables only the platform the page is on', () => {
  test('youtube page: youtube live url, no twitch/kick', () => {
    expect(hsLiveChannelEntry('yt', 'streamer_d_3')).toEqual({
      id: 'streamer_d_3',
      twitch: '',
      kick: '',
      youtube: 'https://www.youtube.com/@streamer_d_3/live',
    })
  })
  test('twitch and kick pages are unchanged', () => {
    expect(hsLiveChannelEntry('twitch', 'zq7')).toEqual({ id: 'zq7', twitch: 'zq7', kick: '', youtube: '' })
    expect(hsLiveChannelEntry('kick', 'zq7')).toEqual({ id: 'zq7', twitch: '', kick: 'zq7', youtube: '' })
  })
})

describe('the page keeps the event platform end to end', () => {
  test('all three go-live producers stamp the platform onto the row', () => {
    expect(MAIN.match(/\.\.\.eventPlatformField\(/g)?.length).toBe(3)
  })
  test('the row links, labels and opens by event platform, not a hardcoded twitch', () => {
    const branch = MAIN.slice(
      MAIN.indexOf("if (m.type === 'stream-event') {"),
      MAIN.indexOf("if (m.type === 'feed-post') {"),
    )
    expect(branch).not.toContain('https://twitch.tv/')
    expect(branch).toContain('streamEventUrl(evtPlat, ch)')
    expect(branch).toContain('data-platform="${evtPlat}"')
  })
  test('#hs-live builds the tab from the host platform', () => {
    expect(MAIN).toContain('hsLiveChannelEntry(plat, cur)')
    expect(MAIN).not.toContain("location.hostname.includes('kick.com') ? 'kick' : 'twitch'\n        if (cur")
  })
  test('every go-live / switch / offline row wears its platform tag, not just youtube', () => {
    const branch = MAIN.slice(
      MAIN.indexOf("if (m.type === 'stream-event') {"),
      MAIN.indexOf("if (m.type === 'feed-post') {"),
    )
    expect(branch).toContain("platformMarkHtml(m.platform || 'twitch'")
    expect(branch).toContain('${tsSpan}${platBadge}${nameBlock}')
    expect(branch).not.toContain('isYtEvent && (platformBadgesEnabled')
  })
})
