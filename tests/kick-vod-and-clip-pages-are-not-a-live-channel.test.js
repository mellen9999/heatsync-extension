/**
 * A kick vod (/<slug>/videos/<id>) or clip (/<slug>/clips/<id>) has no live room. A hard load of one gets no
 * overlay (isKickChannelRoute); a soft nav onto one left the panel up with getCurrentChannel() = <slug> (the first
 * path segment), and the vod's <video> read as the channel being live. kickPageKind (src/lib/reserved-paths.js)
 * gives kick the kind twitch already has, getCurrentChannel uses it, and the live dot asks it.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { kickPageKind, RESERVED_PATHS, twitchPageKind } from '../src/lib/reserved-paths.js'

const UUID = '2f1c0a3e-9b7d-4c1e-8a55-0d3f6b7a9c11'

test('kick: what each url is', () => {
  expect(kickPageKind('/somechannel')).toBe('channel')
  expect(kickPageKind('/somechannel/')).toBe('channel')
  expect(kickPageKind('/somechannel/chatroom')).toBe('channel')
  expect(kickPageKind('/popout/somechannel/chat')).toBe('channel')
  expect(kickPageKind(`/somechannel/videos/${UUID}`)).toBe('vod')
  expect(kickPageKind(`/video/${UUID}`)).toBe('vod')
  expect(kickPageKind('/somechannel/clips/clip_01HZX9K2')).toBe('clip')
  expect(kickPageKind('/clips/clip_01HZX9K2')).toBe('clip')
  for (const p of [
    '/',
    '/browse',
    '/categories/slots',
    '/following',
    '/somechannel/videos',
    '/somechannel/clips',
    '/oauth/x',
    '',
  ])
    expect(kickPageKind(p)).toBe('other')
})

test('a vod or clip is never a channel the overlay mounts on, as before', () => {
  // the hard-load gate and the kind agree: only 'channel' mounts
  expect(kickPageKind(`/somechannel/videos/${UUID}`)).not.toBe('channel')
})

/** getCurrentChannel as written, on a url */
function currentChannel(hostname, pathname) {
  const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-live.js'), 'utf8')
  const s = src.indexOf('function getCurrentChannel(')
  const body = src.slice(s, src.indexOf('\n}\n', s) + 3)
  return new Function(
    'location',
    'NON_CHANNEL_PATHS',
    'twitchPageKind',
    'kickPageKind',
    'parseYoutubeChannel',
    `${body}\nreturn getCurrentChannel()`,
  )({ hostname, pathname, search: '' }, RESERVED_PATHS, twitchPageKind, kickPageKind, () => null)
}

test('getCurrentChannel: a kick channel is its name; a vod or a clip reached by a soft nav is none', () => {
  expect(currentChannel('kick.com', '/SomeChannel')).toBe('somechannel')
  expect(currentChannel('kick.com', '/popout/somechannel/chat')).toBe('somechannel')
  expect(currentChannel('kick.com', `/somechannel/videos/${UUID}`)).toBeNull()
  expect(currentChannel('kick.com', '/somechannel/clips/clip_01HZX9K2')).toBeNull()
  expect(currentChannel('kick.com', `/video/${UUID}`)).toBeNull()
  expect(currentChannel('kick.com', '/browse')).toBeNull()
})

test('twitch is as it was', () => {
  expect(currentChannel('www.twitch.tv', '/somechannel')).toBe('somechannel')
  expect(currentChannel('www.twitch.tv', '/videos/123456')).toBeNull()
})

test('the live dot asks the kind (the check itself runs in kick-live-from-shown-video.test.js)', () => {
  const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'main-storage.js'), 'utf8')
  expect(src).toContain("kickPageKind(location.pathname) === 'channel' && !!shownVideo()")
})
