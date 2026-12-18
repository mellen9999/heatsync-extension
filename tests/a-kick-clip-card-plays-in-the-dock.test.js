/**
 * A kick clip card plays in the dock the clip cards use, when pressed — and only then.
 *
 * Kick has no frame for a clip (player.kick.com routes a channel only), so the dock frames heatsync's own player
 * page (the site's /embed/kick-clip/<channel>/<clip>, which plays the clip with the site's hls.js). The page is
 * the one page of the site another site may frame; the hosts it allows are the ones this extension runs on.
 *
 *  - before the press: the card is the server-resolved pending card (no frame, no media, no request to kick or to
 *    the player page); it is playable, so the press docks it
 *  - the press: one frame, to heatsync.org/embed/kick-clip/<channel>/<clip>, with only the sandbox it needs
 *  - the frame hosts the site's page allows are the hosts of this extension's multichat content scripts
 *  - the chat-embeds switch gates the card (tested on the real append path in a-kick-clip-link-is-a-card-in-both-shapes)
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import utils from '../src/lib/utils.js'
import { siteDir } from './site-dir.js'

const ROOT = join(import.meta.dir, '..')
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8')
const EMBED = read('src', 'multichat', 'feed-embed.js')
const sliceFn = (src, name) => {
  const s = src.indexOf(`function ${name}(`)
  if (s === -1) throw new Error(`function not found: ${name}`)
  return src.slice(s, src.indexOf('\n}\n', s) + 3)
}
const sliceConst = (src, name) => {
  const s = src.indexOf(`const ${name} = `)
  return src.slice(s, src.indexOf('\n])\n', s) + 4)
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const doc = new Window().document
const E = (() => {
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
${['sanitizeEmbedId', 'attr', 'kickClipOf', 'kickClipPage', 'hsChannelCardOf', 'hsChannelPlayerHost', 'hsChannelCardHtml', 'hsKickClipPlayerHtml', 'hsChannelPlayerHtml', 'chatUrlPlayable', 'chatEmbedForUrl', '_hsPlayerDockClose', '_hsPlayerDockOpen'].map((n) => sliceFn(EMBED, n)).join('')}
return { chatEmbedForUrl, chatUrlPlayable, hsChannelPlayerHtml, _hsPlayerDockOpen }`,
  )(
    doc,
    { hostname: 'kick.com' },
    esc,
    utils.safeUrl,
    (k) => k,
    () => null,
    () => '<button class="hs-mc-player-close"></button>',
    () => '',
  )
})()

const CLIP = 'clip_01HZX9K2M4Q7R8S3T5V6W'
const PAGE = `https://kick.com/somechannel/clips/${CLIP}`
const OPENS = `https://kick.com/somechannel?clip=${CLIP}`
const PLAYER = `https://heatsync.org/embed/kick-clip/somechannel/${CLIP}`

describe('before the press', () => {
  for (const link of [PAGE, OPENS]) {
    test(`${link}: a playable pending card with no frame and nothing that asks for a byte`, () => {
      const html = E.chatEmbedForUrl(link)
      expect(html).toContain('hs-mc-playable')
      expect(html).toContain(`data-resolve-url="${PAGE}"`)
      expect(html).not.toMatch(/<(iframe|img|video|source)\b/i)
      expect(html).not.toMatch(/\bsrc=/i)
      expect(html).not.toContain('heatsync.org/embed')
    })
  }
  test('the dock takes what the card names (the clip page, whichever shape the link had)', () => {
    expect(E.chatUrlPlayable(PAGE)).toBe(true)
    expect(E.chatUrlPlayable(OPENS)).toBe(true)
    expect(E.chatUrlPlayable('https://kick.com/somechannel/clips')).toBe(false)
  })
})

describe('the press', () => {
  const press = (link) => {
    doc.querySelector('#hs-mc-overlay').replaceChildren()
    expect(E._hsPlayerDockOpen(link, 'a clip')).toBe(true)
    return [...doc.querySelectorAll('#hs-mc-player-dock iframe')]
  }
  test('one frame, to heatsync’s player page for that clip, from either link shape', () => {
    for (const link of [PAGE, OPENS]) {
      const frames = press(link)
      expect(frames).toHaveLength(1)
      expect(frames[0].getAttribute('src'), link).toBe(PLAYER)
    }
  })
  test('with only the sandbox it needs, the video’s own fullscreen, and no referrer', () => {
    const f = press(PAGE)[0]
    const sandbox = f.getAttribute('sandbox').split(' ').sort()
    // scripts: the player is script. popups: the line that opens the clip on kick; escape: so that page is no
    // sandboxed page. never same-origin: the page is an opaque origin, with no reach to heatsync's cookies or storage
    expect(sandbox).toEqual(['allow-popups', 'allow-popups-to-escape-sandbox', 'allow-scripts'])
    expect(f.getAttribute('sandbox')).not.toContain('allow-same-origin')
    expect(f.getAttribute('allow')).toBe('fullscreen')
    expect(f.hasAttribute('allowfullscreen')).toBe(true)
    expect(f.getAttribute('referrerpolicy')).toBe('no-referrer')
  })
  test('a channel link and an id that is no clip are not framed to the player page', () => {
    expect(E.hsChannelPlayerHtml('https://kick.com/somechannel')).toContain('player.kick.com')
    expect(E.hsChannelPlayerHtml('https://kick.com/somechannel')).not.toContain('heatsync.org')
    expect(E.hsChannelPlayerHtml('https://kick.com/somechannel/clips/clip_short')).toBe('')
  })
})

describe('who the site lets frame it', () => {
  const SITE = siteDir('client/embed/embed-parser.js')
  const has = SITE && existsSync(join(SITE, 'shared', 'embed-frame-hosts.ts'))
  test.skipIf(!has)("the site's frame hosts are the hosts of this extension's multichat content scripts", () => {
    const theirs = [
      ...readFileSync(join(SITE, 'shared', 'embed-frame-hosts.ts'), 'utf8').matchAll(/'(https:\/\/[^']+)'/g),
    ]
      .map((m) => m[1])
      .sort()
    const manifest = JSON.parse(read('chrome', 'manifest.json'))
    const mine = manifest.content_scripts
      .filter((c) => (c.js || []).some((j) => j.includes('multichat')))
      .flatMap((c) => c.matches)
      .map((m) => m.replace(/\/\*$/, ''))
      .sort()
    expect(theirs).toEqual(mine)
  })
})
