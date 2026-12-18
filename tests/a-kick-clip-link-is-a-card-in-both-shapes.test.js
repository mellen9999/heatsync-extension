/**
 * A kick clip link is a card in either of kick's two shapes, as on the site.
 *
 * The extension knew one: kick.com/<channel>/clips/<id>. The other, a channel link that opens a clip
 * (kick.com/<channel>?clip=<id>), stayed a plain link. Both are read by one function now, a twin of the site's
 * kickClipOf (held to one body below), and both ask the server about the clip's page, so the card is the same.
 *
 * What the card does is what the extension's twitch clip card does up to the press, and no more: it is a
 * server-resolved card (no request to kick from the page: no frame, no image, no media address in it), it opens
 * the clip's page, and the one setting that turns chat embeds off (mediaEmbedsEnabled) turns it off. It does NOT
 * play in the chat: the twitch clip card docks a frame (clips.twitch.tv), and kick has no frame for a clip
 * (player.kick.com routes a channel only), so a pressed card goes to the page, as the pending card did before.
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
const sliceConst = (src, name) => {
  const s = src.indexOf(`const ${name} = `)
  return src.slice(s, src.indexOf('\n])\n', s) + 4)
}
const sliceFn = (src, name) => {
  const s = src.indexOf(`function ${name}(`)
  if (s === -1) throw new Error(`function not found: ${name}`)
  return src.slice(s, src.indexOf('\n}\n', s) + 3)
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const CLIP = 'clip_01HZX9K2M4Q7R8S3T5V6W'
const PAGE = `https://kick.com/somechannel/clips/${CLIP}`
const OPENS = `https://kick.com/somechannel?clip=${CLIP}`

const embed = new Function(
  'escapeHtml',
  'safeUrl',
  't',
  'logPermalinkParts',
  'chatUrlPlayable',
  `${EMBED.match(/^const _CHAT_URL_RE = .*$/m)[0]}
${sliceConst(EMBED, 'HS_CARD_TWITCH_RESERVED')}${sliceConst(EMBED, 'HS_CARD_KICK_RESERVED')}${EMBED.match(/^const HS_CARD_KICK_LOGIN = .*$/m)[0]}
${['sanitizeEmbedId', 'attr', 'hsChannelCardOf', 'hsChannelPlayerHost', 'hsChannelCardHtml', 'kickClipOf', 'kickClipPage', 'kickClipEmbed', 'parseFeedEmbed', 'extractChatEmbed', 'chatEmbedForUrl'].map((n) => sliceFn(EMBED, n)).join('')}
return { kickClipOf, kickClipPage, parseFeedEmbed, extractChatEmbed, chatEmbedForUrl }`,
)(
  esc,
  utils.safeUrl,
  (k) => k,
  () => null,
  () => false,
)

describe('kickClipOf', () => {
  test('both shapes name the channel and the clip', () => {
    expect(embed.kickClipOf(PAGE)).toEqual({ channel: 'somechannel', id: CLIP })
    expect(embed.kickClipOf(OPENS)).toEqual({ channel: 'somechannel', id: CLIP })
    expect(embed.kickClipOf(`https://www.kick.com/somechannel/clips/${CLIP}/`)).toEqual({
      channel: 'somechannel',
      id: CLIP,
    })
  })
  test('anything else is no clip', () => {
    for (const u of [
      'https://kick.com/somechannel',
      'https://kick.com/somechannel?clip=nope',
      'https://kick.com/somechannel/videos/2f1c0a3e-9b7d-4c1e-8a55-0d3f6b7a9c11',
      'https://kick.com/somechannel/clips',
      `http://kick.com/somechannel/clips/${CLIP}`,
      `https://notkick.com/somechannel/clips/${CLIP}`,
      `https://kick.com.evil.test/somechannel/clips/${CLIP}`,
      'not a url',
      '',
    ])
      expect(embed.kickClipOf(u), u).toBeNull()
  })
})

describe('the chat card', () => {
  for (const [name, link] of [
    ['the clip page', PAGE],
    ['a channel link that opens a clip', OPENS],
  ]) {
    test(`${name}: a card that asks the server about the clip's page, with nothing from kick in it`, () => {
      const html = embed.chatEmbedForUrl(link)
      expect(html).toContain('hs-feed-embed-pending')
      expect(html).toContain(`data-resolve-url="${PAGE}"`)
      // no request to kick before anyone presses anything: no frame, no picture, no media, no link out
      expect(html).not.toMatch(/<(iframe|img|video|source|a)\b/i)
      expect(html).not.toMatch(/\bsrc=/i)
      // the card is not a player: the dock only takes what has a frame
      expect(html).not.toContain('hs-mc-playable')
    })
  }
  test('the line carrying the link gets the card too', () => {
    expect(embed.extractChatEmbed(`look at this ${OPENS} lol`, {})).toContain(`data-resolve-url="${PAGE}"`)
  })
  test('a channel link and a bare clip query are no clip card (a channel is not a clip; it is the channel card)', () => {
    for (const u of ['https://kick.com/somechannel', 'https://kick.com/somechannel?clip=nope'])
      expect(embed.chatEmbedForUrl(u)).not.toContain('data-resolve-url')
  })
})

describe('the feed card', () => {
  for (const [name, link] of [
    ['the clip page', PAGE],
    ['a channel link that opens a clip', OPENS],
  ]) {
    test(`${name} is a pending card for the clip's page`, () => {
      const html = embed.parseFeedEmbed(link)
      expect(html).toContain('hs-feed-embed-kick')
      expect(html).toContain(`data-resolve-url="${PAGE}"`)
      expect(html).not.toMatch(/<(iframe|img|video)\b/i)
    })
  }
})

describe('the setting that turns chat embeds off', () => {
  const row = (on, text) => {
    const doc = new Window().document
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
      embed.extractChatEmbed,
      embed.chatEmbedForUrl,
      null,
      () => null,
      () => false,
    )
    run(div, { id: 'm1', text })
    return div
  }
  test('on: the row gets the card; off: it gets nothing, whichever shape', () => {
    for (const link of [PAGE, OPENS]) {
      expect(row(true, link).querySelector('.hs-feed-embed-pending'), link).not.toBeNull()
      expect(row(false, link).querySelector('.hs-feed-embed-pending'), link).toBeNull()
    }
  })
})

describe("the site's kickClipOf", () => {
  const SITE = siteDir('client/embed/embed-parser.js')
  const body = (src) => {
    const at = src.indexOf('function kickClipOf(')
    return src
      .slice(at, src.indexOf('\n}\n', at) + 3)
      .replace(/\s+/g, '')
      .replace(/;/g, '')
  }
  test.skipIf(!SITE)("has the extension twin's body, whitespace and semicolons aside", () => {
    const theirs = readFileSync(join(SITE, 'client', 'embed', 'embed-parser.js'), 'utf8')
    expect(body(EMBED), "kickClipOf drifted from the site's: copy its body here").toBe(body(theirs))
  })
})
