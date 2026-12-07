/**
 * A youtube line's emote ticket survives the relay, and a youtube tab is named for its channel and holds its own
 * stream's lines. Seen 2026-12-07 on an upcoming broadcast in the live_chat popout: the line drew as plain text, the
 * tab was named for the video id ("send to #watch?v=..."), and the tab said "no messages yet".
 * Real code carved from the sources (new Function); stubs only where the page or the background would be.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { encodeTicket, ticketId } from '../src/lib/emote-ticket.js'
import { TICKET_LIB } from './helpers/ticket-lib.js'

const SRC = join(import.meta.dir, '..', 'src')
const read = (...p) => readFileSync(join(SRC, ...p), 'utf8')
function carve(src, name, end = '\n}\n') {
  const at = src.indexOf(`function ${name}(`)
  if (at === -1) throw new Error(`${name} not found`)
  return src.slice(at, src.indexOf(end, at) + end.length)
}

const N = 4242
const ID = ticketId(N)
const WIRE = `wasdd${encodeTicket(N)}`

describe('the ticket rides a youtube row', () => {
  const social = read('multichat', 'social.js')
  const { ytRowTicket } = new Function(
    `${TICKET_LIB}\n${carve(read('multichat', 'emote-ticket-read.js'), 'ytRowTicket')}\nreturn { ytRowTicket }`,
  )()
  test('the relay hands it over (text already clean): kept, not re-derived from the clean text', () => {
    expect(ytRowTicket({ text: 'wasdd', ticket: ID })).toBe(ID)
  })
  test("the page's own tap carries it in the text", () => {
    expect(ytRowTicket({ text: WIRE })).toBe(ID)
  })
  test('a plain line has none', () => {
    expect(ytRowTicket({ text: 'wasdd' })).toBeUndefined()
  })
  test('the row builder uses it', () => {
    expect(social).toContain('ticket: ytRowTicket(msg),')
  })
})

describe('the background keeps it for replays', () => {
  const bg = read('background', '10-kick-yt.js')
  test('a buffered row stores it, and the replay message carries it', () => {
    const ingest = carve(bg, 'bgYtIngest', '\n}\n')
    expect(ingest).toContain('ticket: payload.ticket || ticketIdOf(payload.text')
    const { ytReplayMessageFor } = new Function(`${carve(bg, 'ytReplayMessageFor')}\nreturn { ytReplayMessageFor }`)()
    expect(ytReplayMessageFor('c1', { id: 'a', user: 'u', text: 'wasdd', ticket: ID, time: 1 }).ticket).toBe(ID)
  })
  test('the recent-archive mapper keeps the ticket of a line it strips', () => {
    const { mapRecentArchiveRow } = new Function(
      `${TICKET_LIB}\nconst ytChannelsFor=()=>[]\n${carve(bg, 'mapRecentArchiveRow')}\nreturn { mapRecentArchiveRow }`,
    )()
    const m = mapRecentArchiveRow('youtube', { id: 'x', ts: '2026-12-07T17:32:00Z', display_name: 'u', text: WIRE })
    expect(m.text).toBe('wasdd')
    expect(m.ticket).toBe(ID)
  })
})

describe('a youtube tab is named for its channel', () => {
  const tabs = read('multichat', 'main-tabs.js')
  const make = (links = new Map()) =>
    new Function('youtubeLinks', `${carve(tabs, 'ytTabNameOf')}\nreturn ytTabNameOf`)(links)
  const vid = 'mkyi3Nkl8aY'
  test('a tab saved from a watch url under its video id has no name yet: never the id or the url', () => {
    const name = make()
    expect(name({ id: vid.toLowerCase(), youtube: `https://www.youtube.com/watch?v=${vid}` })).toBe('')
    expect(name({ id: 'yt_1733593920000', youtube: `https://www.youtube.com/watch?v=${vid}` })).toBe('')
  })
  test('the resolved name wins, then the @handle in the url, then a name a person gave', () => {
    const links = new Map([['a', { channelName: '@mellenpvp' }]])
    expect(make(links)({ id: 'a', youtube: `https://www.youtube.com/watch?v=${vid}` })).toBe('@mellenpvp')
    expect(make()({ id: 'a', youtube: 'https://www.youtube.com/@mellenpvp/live' })).toBe('mellenpvp')
    expect(make()({ id: 'mine', youtube: `https://www.youtube.com/watch?v=${vid}` })).toBe('mine')
  })
  test('the send placeholder reads the same name', () => {
    expect(read('multichat', 'input.js')).toContain('ch?.youtube ? ytTabNameOf(ch)')
  })
})

describe('the live tab is only kept once the channel is known', () => {
  const live = read('multichat', 'main-live.js')
  test('a video id with no handle makes no tab; a handle names it', async () => {
    const body = carve(live, 'resolveLiveCandidateToTab', '\n  const lower = name.toLowerCase()')
    for (const [reply, expectName] of [
      [{ handle: null }, undefined],
      [{ handle: '@mellenpvp' }, 'mellenpvp'],
    ]) {
      // run the guard alone: same text as the source, over a stubbed background
      const guard = body.slice(body.indexOf('  if (platform'), body.length)
      const run = new Function(
        'safeSendMessage',
        `return async ({ name, platform, _videoId }) => {\n${guard}\n return { name, _videoId } }`,
      )(async () => reply)
      const seen = await run({ name: 'mkyi3Nkl8aY', platform: 'youtube', _videoId: 'mkyi3Nkl8aY' })
      if (expectName === undefined) expect(seen).toBeUndefined()
      else expect(seen).toEqual({ name: expectName, _videoId: '' })
    }
  })
})

describe('the popout tap lands in the stream’s own saved tab', () => {
  const social = read('multichat', 'social.js')
  const { ytTabHoldsVideo } = new Function(
    `${carve(read('multichat', 'main-tabs.js'), 'ytTabHoldsVideo')}\nreturn { ytTabHoldsVideo }`,
  )()
  const vid = 'mkyi3Nkl8aY'
  test('by id, or by the stream its url names (ids are lowercased, the video id is not)', () => {
    expect(ytTabHoldsVideo({ id: vid }, vid)).toBe(true)
    expect(ytTabHoldsVideo({ id: vid.toLowerCase() }, vid)).toBe(false)
    expect(ytTabHoldsVideo({ id: 'mellenpvp', youtube: `https://www.youtube.com/watch?v=${vid}` }, vid)).toBe(true)
    expect(ytTabHoldsVideo({ id: 'other', youtube: 'https://www.youtube.com/@other/live' }, vid)).toBe(false)
    expect(ytTabHoldsVideo({ id: 'tw', twitch: 'tw', youtube: '' }, vid)).toBe(false)
  })
  test('the handler asks it before sending the tap to the live tab', () => {
    expect(social).toContain('!config.channels.some((c) => ytTabHoldsVideo(c, targetChannelId))')
  })
})
