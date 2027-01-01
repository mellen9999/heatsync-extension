/**
 * The youtube icon draws on every youtube chat line, not only the ones that carry a video id. Youtube's rule is that
 * the icon links to youtube content, and a channel page is youtube content: the link is the line's own video, else
 * the tab's live video, else the channel's page. Only a line with no video AND no channel keeps the letter [Y].
 *
 * The lines that carried no video id: a history row (the server's archive row names no stream), a twitch/kick line
 * of a send that also reached youtube (the youtube leg is named by chat:origin, the row itself is the twitch one),
 * the went-live / not-live rows of a tab. The resolver (multichat/yt-mark-ref.js) and the row maker are carved from
 * source and run for real.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { platformMarkHtml, platformMarksHtml } from '../src/lib/palette.js'
import { youtubeHref } from '../src/lib/platform-logos.js'
import { ytSlotUrl } from '../src/lib/utils.js'

const src = (...p) => readFileSync(new URL(`../src/${p.join('/')}`, import.meta.url), 'utf8')
const UC = 'UCaaaaaaaaaaaaaaaaaaaaaa'
const VID = 'vvvvvvvvvvv'
const LIVE = 'lllllllllll'

const carve = (text, name) => {
  const at = text.indexOf(`function ${name}(`)
  if (at < 0) throw new Error(`${name} moved`)
  return text.slice(at, text.indexOf('\n}\n', at) + 3)
}

/** the resolver with a tab world: tabs = config channels, links = youtubeLinks entries, folded = foldedLegsOf */
function resolver({ tabs = [], links = [], folded = () => [] } = {}) {
  const byId = new Map(tabs.map((c) => [c.id, c]))
  return new Function(
    'ytSlotUrl',
    'getChannelById',
    'youtubeLinks',
    'foldedLegsOf',
    `const tabRowLeg = () => null, ytLegId = (t, n) => t + '~y' + n
${carve(src('multichat', 'main-live.js'), 'ytLegKeys')}
${src('multichat', 'yt-mark-ref.js')}
return ytMarkRef`,
  )(ytSlotUrl, (id) => byId.get(id), new Map(links), folded)
}

// what the archive row of a youtube chatter becomes in the background (mapRecentArchiveRow): no stream id on it
function historyRow() {
  const map = new Function(
    'stripWireMarks',
    'ticketId',
    `${carve(src('background', '10-kick-yt.js'), 'mapRecentArchiveRow')}
return mapRecentArchiveRow`,
  )(
    (t) => ({ text: t, ticket: null }),
    (t) => t,
  )
  return map('youtube', {
    id: 'ChwKGkNOXXX',
    ts: '2026-12-30T01:00:00Z',
    channel: UC.toLowerCase(),
    sender: 'chatter',
    text: 'hello',
  })
}

const logo = (html) => /<img [^>]*hs-plat-logo/.test(html)
const hrefOf = (html) => html.match(/href="([^"]+)"/)?.[1]

describe('the link rule', () => {
  test('video, else channel by UC, else by handle; each by its shape', () => {
    expect(youtubeHref({ videoId: VID, channelId: UC })).toBe(`https://www.youtube.com/watch?v=${VID}`)
    expect(youtubeHref({ channelId: UC, handle: 'peanut' })).toBe(`https://www.youtube.com/channel/${UC}`)
    expect(youtubeHref({ handle: '@theburntpeanut' })).toBe('https://www.youtube.com/@theburntpeanut')
    expect(youtubeHref({ videoId: 'bad', channelId: 'UCshort', handle: '"><b>' })).toBe('')
    expect(youtubeHref({})).toBe('')
    expect(youtubeHref(null)).toBe('')
  })
  test('the markup carries the safe link and the icon', () => {
    const h = platformMarkHtml('youtube', { ref: { channelId: UC } })
    expect(logo(h)).toBe(true)
    expect(hrefOf(h)).toBe(`https://www.youtube.com/channel/${UC}`)
    expect(h).toContain('rel="noopener noreferrer"')
  })
})

describe('a youtube line with no video id of its own', () => {
  const tab = { id: 'peanut', youtube: `https://www.youtube.com/channel/${UC}` }
  const row = historyRow()

  test('the history row really has no video id (the case that drew [Y])', () => {
    expect(row.videoId).toBeUndefined()
    expect(logo(platformMarkHtml('youtube', { ref: { videoId: row.videoId } }))).toBe(false)
  })
  test('it draws the icon, linking the tab live video when one is known', () => {
    const ref = resolver({ tabs: [tab], links: [['peanut', { videoId: LIVE }]] })(row, 'peanut')
    expect(hrefOf(platformMarkHtml('youtube', { ref }))).toBe(`https://www.youtube.com/watch?v=${LIVE}`)
  })
  test('it draws the icon, linking the channel page when no video is known', () => {
    const ref = resolver({ tabs: [tab] })(row, 'peanut')
    expect(hrefOf(platformMarkHtml('youtube', { ref }))).toBe(`https://www.youtube.com/channel/${UC}`)
  })
  test('a tab saved by @handle links the handle page', () => {
    const ref = resolver({ tabs: [{ id: 'p', youtube: '@TheBurntPeanut' }] })(row, 'p')
    expect(hrefOf(platformMarkHtml('youtube', { ref }))).toBe('https://www.youtube.com/@theburntpeanut')
  })
  test('the line own video still wins over the tab', () => {
    const ref = resolver({ tabs: [tab], links: [['peanut', { videoId: LIVE }]] })({ ...row, videoId: VID }, 'peanut')
    expect(hrefOf(platformMarkHtml('youtube', { ref }))).toBe(`https://www.youtube.com/watch?v=${VID}`)
  })
  test('the live tab reads the stream it is on', () => {
    const ref = resolver({ links: [['__live_yt_auto__', { videoId: LIVE }]] })(row, 'live')
    expect(hrefOf(platformMarkHtml('youtube', { ref }))).toBe(`https://www.youtube.com/watch?v=${LIVE}`)
  })
  test('no video and no channel anywhere keeps the letter', () => {
    const ref = resolver({ tabs: [{ id: 'x', twitch: 'x' }] })(row, 'x')
    expect(platformMarkHtml('youtube', { ref })).toContain('[Y]')
    expect(logo(platformMarkHtml('youtube', { ref }))).toBe(false)
  })
})

describe('a twitch line of a send that also reached youtube', () => {
  test('its youtube mark draws: the folded youtube leg names the video, else the tab names the channel', () => {
    const twitchRow = { platform: 'twitch', user: 'me', text: 'hi' }
    const tab = { id: 'peanut', twitch: 'peanut', youtube: `https://www.youtube.com/channel/${UC}` }
    const withLeg = resolver({ tabs: [tab], folded: () => [{ platform: 'youtube', videoId: VID }] })(
      twitchRow,
      'peanut',
    )
    expect(hrefOf(platformMarksHtml(['twitch', 'youtube'], { ref: withLeg }).split('hs-mc-pb-yt')[1])).toBe(
      `https://www.youtube.com/watch?v=${VID}`,
    )
    const bare = resolver({ tabs: [tab] })(twitchRow, 'peanut')
    const html = platformMarksHtml(['twitch', 'kick', 'youtube'], { ref: bare })
    expect(html.match(/<img /g)).toHaveLength(3)
    expect(html).toContain(`href="https://www.youtube.com/channel/${UC}"`)
  })
})

describe('a not-live row speaks of the channel', () => {
  test('it links the channel page, not the stream that ended', () => {
    const tab = { id: 'peanut', youtube: `https://www.youtube.com/channel/${UC}` }
    const ref = resolver({ tabs: [tab], links: [['peanut', { videoId: LIVE }]] })(null, 'peanut', {
      channelFirst: true,
    })
    expect(hrefOf(platformMarkHtml('youtube', { ref }))).toBe(`https://www.youtube.com/channel/${UC}`)
    // no channel known: the video it has
    const only = resolver({ tabs: [{ id: 'v', youtube: `https://www.youtube.com/watch?v=${VID}` }] })(null, 'v', {
      channelFirst: true,
    })
    expect(hrefOf(platformMarkHtml('youtube', { ref: only }))).toBe(`https://www.youtube.com/watch?v=${VID}`)
  })
})

describe('a youtube notice names its own channel', () => {
  // a tab that reads no youtube channel: the row is followed-channel news or a hot-chat callout, drawn there
  const twitchTab = { id: 'x', twitch: 'x' }
  const ref = (m, tabId = 'x') => resolver({ tabs: [twitchTab] })(m, tabId)
  const drawn = (m, tabId) => platformMarkHtml('youtube', { ref: ref(m, tabId) })

  test('the chat-is-exploding row of a youtube channel draws the logo, linking that channel', () => {
    const m = { type: 'moment', momentPlatform: 'youtube', momentChannel: 'drdisrespect' }
    expect(logo(drawn(m))).toBe(true)
    expect(hrefOf(drawn(m))).toBe('https://www.youtube.com/@drdisrespect')
    expect(logo(drawn(m, 'live'))).toBe(true)
  })
  test('went live, switched, offline, raid and the rest of a youtube stream row draw it too', () => {
    for (const eventClass of ['event-online', 'event-update', 'event-offline', 'event-raid', 'event-shoutout']) {
      const m = { type: 'stream-event', platform: 'youtube', eventClass, channel: 'drdisrespect' }
      expect(hrefOf(drawn(m))).toBe('https://www.youtube.com/@drdisrespect')
    }
    const uc = { type: 'stream-event', platform: 'youtube', channel: UC }
    expect(hrefOf(drawn(uc))).toBe(`https://www.youtube.com/channel/${UC}`)
  })
  test('the row of twitch that a youtube leg joined links the youtube channel that told it', () => {
    const m = {
      type: 'stream-event',
      platform: 'twitch',
      also: ['youtube'],
      channel: 'drdisrespect',
      alsoYt: 'drdisrespect_yt',
    }
    expect(hrefOf(drawn(m))).toBe('https://www.youtube.com/@drdisrespect_yt')
    expect(logo(drawn({ ...m, alsoYt: undefined }))).toBe(false)
  })
  test('the tab channel still wins when the tab has one; a viewer row never reads its channel field', () => {
    const tab = { id: 'p', youtube: `https://www.youtube.com/channel/${UC}` }
    const m = { type: 'moment', momentPlatform: 'youtube', momentChannel: 'drdisrespect' }
    expect(hrefOf(platformMarkHtml('youtube', { ref: resolver({ tabs: [tab] })(m, 'p') }))).toBe(
      `https://www.youtube.com/channel/${UC}`,
    )
    const superchat = { type: 'stream-event', platform: 'youtube', channel: 'tabid', actor: 'viewer', user: 'viewer' }
    expect(logo(drawn(superchat))).toBe(false)
  })
  test('a name that is no handle keeps the letter: never a link built from a display name', () => {
    const m = { type: 'moment', momentPlatform: 'youtube', momentChannel: 'Dr Dis "Respect"' }
    expect(logo(drawn(m))).toBe(false)
    expect(drawn(m)).toContain('[Y]')
  })
})
