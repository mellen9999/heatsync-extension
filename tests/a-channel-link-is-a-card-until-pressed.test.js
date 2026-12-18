/**
 * A twitch channel, a twitch vod and a kick channel link are cards in chat, as on the site: words until pressed,
 * then the site's player in the dock the clip cards use. (The extension drew none of the three: the link was a link.)
 *
 *  - before the press: the card is an anchor of words. No frame, no picture, no media, nothing that asks twitch or
 *    kick for a byte. It names the host the press will load from.
 *  - the press: the dock holds the player's frame, twitch's with parent = the page the extension is on.
 *  - the one chat-embeds switch turns the cards off with the other embeds (the real append path).
 *  - the route lists and channel shapes are the site's: held to the site's own source (HS_SITE_DIR).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import utils from '../src/lib/utils.js'
import { siteDir } from './site-dir.js'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const EMBED = read('src', 'multichat', 'feed-embed.js')
const MESSAGES = read('src', 'multichat', 'main-messages.js')
const sliceFn = (src, name) => {
  const s = src.indexOf(`function ${name}(`)
  if (s === -1) throw new Error(`function not found: ${name}`)
  return src.slice(s, src.indexOf('\n}\n', s) + 3)
}
const sliceConst = (src, name) => {
  const s = src.indexOf(`const ${name} = `)
  if (s === -1) throw new Error(`const not found: ${name}`)
  return src.slice(s, src.indexOf('\n])\n', s) + 4)
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const win = new Window()
const doc = win.document
const world = (hostname = 'www.twitch.tv') => {
  doc.body.replaceChildren()
  const overlay = doc.createElement('div')
  overlay.id = 'hs-mc-overlay'
  doc.body.appendChild(overlay)
  return new Function(
    'document',
    'location',
    'escapeHtml',
    'safeUrl',
    't',
    'logPermalinkParts',
    'hsXButtonHtml',
    'parseFeedEmbed',
    `const EMBED_SANDBOX = 'allow-scripts allow-same-origin'
${EMBED.match(/^const _CHAT_PLAYER_RE =\s*\n.*$/m)[0]}
${EMBED.match(/^const _CHAT_URL_RE = .*$/m)[0]}
${sliceConst(EMBED, 'HS_CARD_TWITCH_RESERVED')}${sliceConst(EMBED, 'HS_CARD_KICK_RESERVED')}${EMBED.match(/^const HS_CARD_KICK_LOGIN = .*$/m)[0]}
${EMBED.slice(EMBED.indexOf('const _AUDIO_PROVIDERS = ['), EMBED.indexOf('\n]\n', EMBED.indexOf('const _AUDIO_PROVIDERS = [')) + 3)}${sliceFn(EMBED, '_audioProviderFor')}
${['sanitizeEmbedId', 'attr', 'kickClipOf', 'kickClipPage', 'hsKickClipPlayerHtml', 'hsChannelCardOf', 'hsChannelPlayerHost', 'hsChannelCardHtml', 'hsChannelPlayerHtml', 'chatUrlPlayable', 'hsOwnPlayerCard', 'extractChatEmbed', 'chatEmbedForUrl', '_hsPlayerDockClose', '_hsPlayerDockOpen'].map((n) => sliceFn(EMBED, n)).join('')}
return { hsChannelCardOf, hsOwnPlayerCard, audioProviderFor: typeof _audioProviderFor === 'function' ? _audioProviderFor : null, hsChannelPlayerHtml, chatUrlPlayable, extractChatEmbed, chatEmbedForUrl, _hsPlayerDockOpen }`,
  )(
    doc,
    { hostname },
    esc,
    utils.safeUrl,
    (k, a) => (a ? `${k} ${a.join(' ')}` : k),
    () => null,
    () => '<button class="hs-mc-player-close"></button>',
    () => '',
  )
}
const E = world()

describe('which links are a channel card', () => {
  test('a live channel and a vod, on twitch; a live channel on kick', () => {
    expect(E.hsChannelCardOf('https://www.twitch.tv/somechannel')).toEqual({ kind: 'twitch-live', id: 'somechannel' })
    expect(E.hsChannelCardOf('https://twitch.tv/SomeChannel/')).toEqual({ kind: 'twitch-live', id: 'SomeChannel' })
    expect(E.hsChannelCardOf('https://m.twitch.tv/somechannel?sr=a')).toEqual({
      kind: 'twitch-live',
      id: 'somechannel',
    })
    expect(E.hsChannelCardOf('https://www.twitch.tv/videos/2012345678')).toEqual({
      kind: 'twitch-vod',
      id: '2012345678',
    })
    expect(E.hsChannelCardOf('https://kick.com/SomeChannel')).toEqual({ kind: 'kick-live', id: 'somechannel' })
    expect(E.hsChannelCardOf('https://www.kick.com/some-channel/')).toEqual({ kind: 'kick-live', id: 'some-channel' })
  })
  test('a page that is not a channel, a clip, a vod of kick, another host and another scheme are none', () => {
    for (const u of [
      'https://www.twitch.tv/directory',
      'https://www.twitch.tv/videos',
      'https://www.twitch.tv/somechannel/clip/FooBarBaz',
      'https://www.twitch.tv/somechannel/videos',
      'https://www.twitch.tv/ab',
      'https://kick.com/browse',
      'https://kick.com/video',
      'https://kick.com/somechannel/clips/clip_01HZX9K2M4Q7R8S3T5V6W',
      'https://kick.com/somechannel/videos/2f1c0a3e-9b7d-4c1e-8a55-0d3f6b7a9c11',
      'https://kick.com/ab',
      'https://evil.test/twitch.tv/somechannel',
      'https://twitch.tv.evil.test/somechannel',
      'https://notkick.com/somechannel',
      'https://example.com/?u=https://kick.com/somechannel',
      'javascript:alert(1)',
      'ftp://kick.com/somechannel',
      'not a url',
      '',
    ])
      expect(E.hsChannelCardOf(u), u).toBeNull()
  })
})

describe('the card before the press', () => {
  for (const link of [
    'https://www.twitch.tv/somechannel',
    'https://www.twitch.tv/videos/2012345678',
    'https://kick.com/somechannel',
  ]) {
    test(`${link}: words in a link, nothing that asks twitch or kick for a byte`, () => {
      const html = E.chatEmbedForUrl(link)
      expect(html).toContain('hs-mc-channel-card')
      expect(html).toContain('hs-mc-playable')
      const holder = doc.createElement('div')
      holder.insertAdjacentHTML('afterbegin', html)
      expect(holder.querySelector('iframe, img, video, audio, source, embed, object, script, link, style')).toBeNull()
      expect(html).not.toMatch(/\bsrc=|srcset=|poster=|data-hs-src/i)
      const a = holder.querySelector('a')
      expect(a.getAttribute('href')).toBe(link)
      expect(a.getAttribute('rel')).toContain('noopener')
      // it says where the press loads from
      expect(a.textContent).toContain(link.includes('kick') ? 'player.kick.com' : 'player.twitch.tv')
    })
  }
  test('the line carrying the link gets the card', () => {
    expect(E.extractChatEmbed('come watch https://kick.com/somechannel now', {})).toContain('hs-mc-channel-card')
  })
  test('the dock takes the card (a press plays it) and a page that is no card is not played', () => {
    expect(E.chatUrlPlayable('https://kick.com/somechannel')).toBe(true)
    expect(E.chatUrlPlayable('https://www.twitch.tv/videos/2012345678')).toBe(true)
    expect(E.chatUrlPlayable('https://kick.com/browse')).toBe(false)
  })
})

describe('the press', () => {
  const frame = (link, hostname) => {
    const w = world(hostname)
    expect(w._hsPlayerDockOpen(link, 'x')).toBe(true)
    return doc.querySelector('#hs-mc-player-dock iframe')
  }
  test('twitch: player.twitch.tv with the page it sits on as parent, closed to what it needs', () => {
    const f = frame('https://www.twitch.tv/somechannel', 'www.kick.com')
    const u = new URL(f.getAttribute('src'))
    expect(u.origin).toBe('https://player.twitch.tv')
    expect(u.searchParams.get('channel')).toBe('somechannel')
    expect(u.searchParams.get('parent')).toBe('www.kick.com')
    expect(f.getAttribute('sandbox')).toBeTruthy()
    const vod = new URL(frame('https://www.twitch.tv/videos/2012345678', 'www.twitch.tv').getAttribute('src'))
    expect(vod.searchParams.get('video')).toBe('2012345678')
    expect(vod.searchParams.get('parent')).toBe('www.twitch.tv')
  })
  test('kick: player.kick.com/<channel>', () => {
    const u = new URL(frame('https://kick.com/Some-Channel', 'kick.com').getAttribute('src'))
    expect(u.origin).toBe('https://player.kick.com')
    expect(u.pathname).toBe('/some-channel')
  })
})

describe('the setting that turns chat embeds off', () => {
  const row = (on, text) => {
    const div = doc.createElement('div')
    const run = new Function(
      'document',
      'mediaEmbedsEnabled',
      'linksEnabled',
      'extractChatEmbed',
      'chatEmbedForUrl',
      'hsChatGifs',
      'hsGifsOf',
      'streamerOn',
      `${sliceFn(MESSAGES, 'appendRowMedia')}${sliceFn(MESSAGES, 'foldEmbeddedMediaUrl')}
return appendRowMedia`,
    )(
      doc,
      on,
      true,
      E.extractChatEmbed,
      E.chatEmbedForUrl,
      null,
      () => null,
      () => false,
    )
    run(div, { id: 'm1', text })
    return div
  }
  test('on: the row gets the card; off: nothing, for each of the three', () => {
    for (const link of [
      'https://www.twitch.tv/somechannel',
      'https://www.twitch.tv/videos/2012345678',
      'https://kick.com/somechannel',
    ]) {
      expect(row(true, link).querySelector('.hs-mc-channel-card'), link).not.toBeNull()
      expect(row(false, link).querySelector('.hs-mc-channel-card'), link).toBeNull()
    }
  })
})

describe("the site's lists and shapes", () => {
  const SITE = siteDir('client/embed/embed-parser.js')
  const words = (text) => [...text.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()
  const setOf = (src, name) => {
    const s = src.indexOf(`${name}`)
    const open = src.indexOf('new Set([', s)
    return words(src.slice(open, src.indexOf('])', open)))
  }
  test.skipIf(!SITE)("the twitch and kick route lists are the site's", () => {
    const parser = readFileSync(join(SITE, 'client', 'embed', 'embed-parser.js'), 'utf8')
    const kick = readFileSync(join(SITE, 'shared', 'kick-reserved-paths.ts'), 'utf8')
    expect(
      setOf(EMBED, 'const HS_CARD_TWITCH_RESERVED'),
      "twitch route list drifted from the site's TWITCH_RESERVED",
    ).toEqual(setOf(parser, 'const TWITCH_RESERVED'))
    expect(
      setOf(EMBED, 'const HS_CARD_KICK_RESERVED'),
      "kick route list drifted from the site's KICK_RESERVED_PATHS",
    ).toEqual(setOf(kick, 'export const KICK_RESERVED_PATHS'))
  })
  test.skipIf(!SITE)("the channel shapes are the site's", () => {
    const parser = readFileSync(join(SITE, 'client', 'embed', 'embed-parser.js'), 'utf8')
    const link = readFileSync(join(SITE, 'client', 'utils', 'stream-link.js'), 'utf8')
    expect(parser).toContain(String.raw`twitch\.tv\/videos\/(\d+)`)
    expect(EMBED).toContain(String.raw`/^\/videos\/(\d+)\/?$/`)
    expect(parser).toContain(String.raw`twitch\.tv\/([a-zA-Z0-9_]{3,25})`)
    expect(EMBED).toContain(String.raw`/^\/([a-zA-Z0-9_]{3,25})\/?$/`)
    expect(link).toContain('kick: /^[a-z0-9_-]{3,25}$/i')
    expect(EMBED).toContain('const HS_CARD_KICK_LOGIN = /^[a-z0-9_-]{3,25}$/i')
    expect(parser).toContain('src: `https://player.kick.com/${safeId}?autoplay=${autoplay}&muted=true`')
    expect(EMBED).toContain('https://player.kick.com/${id}?autoplay=false&muted=true')
  })
})

describe('a card is its own player', () => {
  // a link's query can hold another player's link shape; the provider table tests the whole link, so a card that
  // went through it would play that other provider on the press, not the player its label names
  const hostile = [
    'https://www.twitch.tv/somechannel?a=youtube.com/watch?v=&v=dQw4w9WgXcQ',
    'https://kick.com/somechannel?a=youtube.com/watch?v=&v=dQw4w9WgXcQ',
    'https://www.twitch.tv/videos/2012345678?u=youtu.be/dQw4w9WgXcQ',
    'https://kick.com/somechannel/clips/clip_01HZX9K2M4Q7R8S3T5V6W?u=youtu.be/dQw4w9WgXcQ',
  ]
  test('the hazard is real: the provider table reads each of these as another provider', () => {
    for (const u of hostile) expect(E.audioProviderFor(u), u).not.toBeNull()
  })
  test('and each is a card with a player of its own, so the press never asks the table', () => {
    for (const u of hostile) expect(E.hsOwnPlayerCard(u), u).toBe(true)
    for (const u of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://open.spotify.com/track/abc',
      'https://kick.com/browse',
    ])
      expect(E.hsOwnPlayerCard(u), u).toBe(false)
  })
  test('the press asks that first, before the table', () => {
    const click = EMBED.slice(EMBED.indexOf("const wrap = e.target?.closest?.('.hs-mc-media.hs-mc-playable')"))
    const own = click.indexOf('hsOwnPlayerCard(url)')
    expect(own).toBeGreaterThan(0)
    expect(own).toBeLessThan(click.indexOf('chatEmbedToggle(url, wrap)'))
    expect(click.slice(own - 1, click.indexOf('chatEmbedToggle(url, wrap)'))).toMatch(/^!hsOwnPlayerCard\(url\) && /)
  })
  test('the dock gives each its own player frame, never the other provider', () => {
    const f = E.hsChannelPlayerHtml(hostile[0])
    expect(f).toContain('player.twitch.tv')
    expect(f).not.toContain('youtube')
    expect(E.hsChannelPlayerHtml(hostile[1])).toContain('player.kick.com')
    expect(E.hsChannelPlayerHtml(hostile[3])).toContain('/embed/kick-clip/')
  })
})
