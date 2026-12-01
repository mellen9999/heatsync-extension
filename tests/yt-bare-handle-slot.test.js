import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ytSlotUrl } from '../src/lib/utils.js'
import { mainSource } from './main-src.js'

// a saved youtube slot can be a bare handle (the site syncs them); it must still subscribe and light the dot.
const ID = 'UCC-uu-OXVVAasgmBLKKGnOg'
const URL_H = 'https://www.youtube.com/@streamer/live'

test('ytSlotUrl: urls pass untouched, handles and ids become live urls', () => {
  expect(ytSlotUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  expect(ytSlotUrl('https://youtube.com/@Streamer/live')).toBe('https://youtube.com/@Streamer/live')
  expect(ytSlotUrl('@streamer')).toBe(URL_H)
  expect(ytSlotUrl('streamer')).toBe(URL_H)
  expect(ytSlotUrl('Dr.Dis_respect-1')).toBe('https://www.youtube.com/@Dr.Dis_respect-1/live')
  expect(ytSlotUrl(ID)).toBe(`https://www.youtube.com/channel/${ID}/live`)
})

test('ytSlotUrl: hostile or empty input is nothing', () => {
  for (const v of [
    '',
    ' ',
    '@',
    'a b',
    'a\nb',
    'streamer\r\n',
    ' streamer',
    'http://www.youtube.com/@x/live',
    'https://evil.com/@x/live',
    'https://www.youtube.com.evil.com/@x',
    'https://www.youtube.com/@x\n/live',
    'javascript:alert(1)',
    'a/b',
    '@@x',
    'x'.repeat(101),
    null,
    undefined,
    5,
    {},
  ])
    expect(ytSlotUrl(v)).toBe('')
})

function chokepoint() {
  const src = readFileSync(join(import.meta.dir, '..', 'src', 'multichat', 'social.js'), 'utf8')
  const s = src.indexOf('function ytSubscribe(')
  const body = src.slice(s, src.indexOf('\n}\n', s) + 3)
  const bg = []
  const rooms = []
  const fn = new Function(
    'ytSlotUrl',
    'gateAtBoot',
    'browser',
    'chrome',
    'hsYtOriginRoom',
    'safeSendMessage',
    'trackJoin',
    '_ytHistoryAsked',
    'hostPlatform',
    'location',
    `${body}; return ytSubscribe`,
  )(
    ytSlotUrl,
    () => true,
    {
      runtime: {
        sendMessage: (m) => {
          bg.push(m)
          return Promise.resolve()
        },
      },
    },
    {
      runtime: {
        sendMessage: (m) => {
          bg.push(m)
          return Promise.resolve({ ok: false })
        },
      },
    },
    (_c, u) => rooms.push(u),
    () => {},
    () => {},
    new Set(),
    'twitch',
    { search: '' },
  )
  return { fn, bg, rooms }
}

test('ytSubscribe: every slot form reaches the worker as a youtube url', () => {
  for (const slot of ['streamer', '@streamer', URL_H]) {
    const { fn, bg, rooms } = chokepoint()
    expect(fn('t', slot, 't')).toBe(true)
    expect(bg.filter((m) => m.type === 'youtube_ws_subscribe')).toEqual([
      { type: 'youtube_ws_subscribe', url: URL_H, channelId: 't' },
    ])
    expect(bg.filter((m) => m.type === 'yt_resolve_live_video').map((m) => m.url)).toEqual([URL_H])
    expect(rooms).toEqual([URL_H])
  }
  const { fn, bg } = chokepoint()
  fn('t', ID, 't')
  const u = `https://www.youtube.com/channel/${ID}/live`
  expect(bg.map((m) => [m.type, m.url])).toEqual([
    ['youtube_ws_subscribe', u],
    ['yt_resolve_live_video', u],
  ])
})

test('ytSubscribe: a watch url is sent as is, a slot that is no url is sent nowhere', () => {
  const w = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  const a = chokepoint()
  a.fn('t', w)
  expect(a.bg).toEqual([{ type: 'youtube_ws_subscribe', url: w, channelId: 't' }])
  for (const bad of ['', 'a b', 'https://evil.com/x', null]) {
    const b = chokepoint()
    expect(b.fn('t', bad, 't')).toBe(false)
    expect(b.bg).toEqual([])
    expect(b.rooms).toEqual([])
  }
})

const MAIN = mainSource()
const a = MAIN.indexOf('const _LIVE_PLATS')
const b = MAIN.indexOf("// Channels we've already surfaced")
const dots = (sw) =>
  new Function(
    'ytSlotUrl',
    '_swLiveSet',
    'liveChannelSet',
    `${MAIN.slice(a, b)}; return { tabIsLiveFromSets, tabYtHandle }`,
  )(ytSlotUrl, sw, new Set())

test('tabYtHandle: url, @x and bare x read the same handle; an id or a video has none', () => {
  const h = dots(new Set()).tabYtHandle
  for (const v of ['https://www.youtube.com/@Streamer/live', '@Streamer', 'Streamer'])
    expect(h({ youtube: v })).toBe('streamer')
  for (const v of [ID, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', '', 'a b']) expect(h({ youtube: v })).toBe('')
})

test('a youtube-only tab with a bare handle lights from the followed snapshot, in any case, on youtube only', () => {
  const tab = { id: 'yt-1', youtube: 'Streamer', youtubeExplicit: true }
  expect(dots(new Set(['youtube:streamer'])).tabIsLiveFromSets(tab)).toBe(true)
  expect(dots(new Set(['youtube:streamer'])).tabIsLiveFromSets({ ...tab, youtube: 'STREAMER' })).toBe(true)
  expect(dots(new Set(['twitch:streamer', 'kick:streamer'])).tabIsLiveFromSets(tab)).toBe(false)
  expect(dots(new Set(['youtube:other'])).tabIsLiveFromSets(tab)).toBe(false)
})
