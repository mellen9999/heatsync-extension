// Feed media + embed rendering for the extension home tab.
// Mirrors heatsync client/embed/embed-parser.js + renderers/media-renderer.js
// All embeds always-enabled (extension has no per-platform toggles yet).
// Feed iframes are click-to-load (hsFacadeIframes): nothing reaches a third
// party until the viewer presses the button naming its host.

// Defence-in-depth sandbox for third-party iframes. allow-scripts/same-origin
// are required by every embed provider (player JS + auth cookies); the rest
// preserves user-clickable share/popup flows. What this BLOCKS: top-level
// nav, modals, pointer-lock, downloads — i.e. defang most providers if they
// ship malicious payload.
const EMBED_SANDBOX =
  'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox allow-forms'

// Click-to-load. Each iframe keeps its address in data-hs-src behind a button
// that names the host; attachFeedFallbacks wires the click that sets .src.
function hsFacadeIframes(html) {
  return html.replace(/<iframe\b([^>]*?)\ssrc="([^"]+)"/g, (_m, pre, src) => {
    let host = ''
    try {
      host = new URL(src.replace(/&amp;/g, '&')).hostname.replace(/^www\./, '')
    } catch {}
    const label = escapeHtml(t('mc_feed_embed_load', [host]))
    return `<button type="button" class="hs-embed-facade" data-hs-embed-load>▶︎ ${label}</button><iframe${pre} data-hs-src="${src}"`
  })
}

function sanitizeEmbedId(id) {
  if (!id || typeof id !== 'string') return ''
  return id.replace(/[^a-zA-Z0-9_-]/g, '')
}

function attr(s) {
  return escapeHtml(s)
}

// Hosts the extension's img-src CSP already allows — served directly. Any OTHER
// http(s) image host (safebooru, i.ytimg, giphy, arbitrary og:images) would be
// CSP-blocked in-ext, so route it through our origin image proxy, which also
// hides the viewer's IP from the third-party host (a privacy win over hotlinking
// — and why we proxy rather than widen img-src to `https:`, which would let any
// post beacon the viewer via tracking-pixel images). Non-http inputs (data:,
// blob:, '') and parse failures pass through untouched. Keep this host set in
// sync with img-src in src/manifests/{chrome,firefox}.json.
const HS_IMG_DIRECT_HOSTS = new Set([
  'static-cdn.jtvnw.net',
  'cdn.7tv.app',
  'cdn.betterttv.net',
  'cdn.frankerfacez.com',
  'files.kick.com',
  'heatsync.org',
  'cdn.heatsync.org',
  'd3aqoihi2n8ty8.cloudfront.net',
])
function hsProxyImg(url) {
  if (!url || typeof url !== 'string') return url || ''
  let host
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return url // data:/blob: — leave
    host = u.hostname
  } catch {
    return url
  }
  if (HS_IMG_DIRECT_HOSTS.has(host)) return url
  return `https://heatsync.org/api/img?url=${encodeURIComponent(url)}`
}

function ytEmbed(videoId) {
  const id = sanitizeEmbedId(videoId)
  if (!id) return ''
  // YT refuses to embed when parent is youtube.com (Error 153 "Video player
  // configuration error" — self-embed guard). Fall back to a thumbnail card
  // that opens the video in a new tab.
  if (/(^|\.)youtube\.com$/i.test(location.hostname)) {
    return `<a href="https://www.youtube.com/watch?v=${id}" target="_blank" rel="noopener" class="hs-feed-embed-yt-thumb">
      <img src="${hsProxyImg(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`)}" alt="" loading="lazy" data-fb="hide">
      <span class="hs-feed-embed-yt-play">▶︎</span>
    </a>`
  }
  return `<div class="hs-feed-embed-container hs-feed-embed-youtube">
    <iframe src="${attr(ytFrame(id, { params: 'modestbranding=1&playsinline=1&rel=0&enablejsapi=1' }).src)}"
      sandbox="${EMBED_SANDBOX}"
      allow="autoplay; accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
      loading="lazy"
      referrerpolicy="strict-origin-when-cross-origin"></iframe>
  </div>`
}

// The side panel is an extension page: the browser sends no referrer from one, and youtube refuses an embed that
// names no asker ("Error 153"), whatever is put on the frame's url. So the panel frames heatsync's own page for it
// (the site's /embed/youtube, an https page that frames the player and carries the chat's play, pause and volume
// across). Anywhere else the player is framed directly, as before. Its frame is named once, in this one place.
const YT_PLAYER_ORIGIN = 'https://www.youtube.com'
const YT_PANEL_ORIGIN = 'https://heatsync.org'
/** where a youtube frame points, and the origin its messages come from: the site's page in the panel, youtube's otherwise */
function ytFrame(id, opts) {
  return isPanelPage
    ? { origin: YT_PANEL_ORIGIN, src: `${YT_PANEL_ORIGIN}/embed/youtube/${id}${opts.autoplay ? '?autoplay=1' : ''}` }
    : { origin: YT_PLAYER_ORIGIN, src: `${YT_PLAYER_ORIGIN}/embed/${id}?${opts.params}` }
}

// ── CHANNEL CARDS: twitch live + vod, kick live ────────────────────────────
// A link to a live channel or a past broadcast is a small card; the player is the frame the site draws
// (player.twitch.tv, player.kick.com) and it loads when the card is pressed, in the dock the clip cards use.
// The card itself is words: no frame, no picture, nothing asked of twitch or kick before the press, and the
// chat-embeds switch turns it off with the rest. The route lists and the channel shapes are twins of the
// site's (embed-parser.js TWITCH_RESERVED, shared/kick-reserved-paths.ts, utils/stream-link.js LOGIN):
// tests/a-channel-link-is-a-card-until-pressed.test.js holds them to the site's own.
const HS_CARD_TWITCH_RESERVED = new Set([
  'videos',
  'directory',
  'settings',
  'subscriptions',
  'downloads',
  'jobs',
  'turbo',
  'friends',
  'inventory',
  'wallet',
  'drops',
  'prime',
  'store',
  'bits',
  'team',
  'communities',
  'following',
  'popout',
  'search',
  'moderator',
  'payments',
  'products',
  'clip',
  'clips',
  'login',
  'logout',
  'signup',
  'help',
  'about',
  'privacy',
  'terms',
  'redeem',
  'dashboard',
  'broadcast',
  'u',
  'p',
])
const HS_CARD_KICK_RESERVED = new Set([
  'api',
  'auth',
  'blog',
  'browse',
  'categories',
  'category',
  'checkout',
  'community-guidelines',
  'company',
  'dashboard',
  'drops',
  'following',
  'friends',
  'games',
  'help',
  'inventory',
  'leaderboards',
  'login',
  'logout',
  'moderator',
  'partner',
  'popout',
  'profile',
  'responsible-disclosure',
  'search',
  'settings',
  'subscriptions',
  'support',
  'team',
  'turbo-faq',
  'video',
  'videos',
  'wallet',
])
const HS_CARD_KICK_LOGIN = /^[a-z0-9_-]{3,25}$/i

/**
 * What a link is as a channel card: { kind: 'twitch-live' | 'twitch-vod' | 'kick-live', id } or null.
 * A kick clip is not this (kickClipOf asks first); a reserved page, a clip page and any other host are no card.
 */
function hsChannelCardOf(url) {
  let u
  try {
    u = new URL(String(url))
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const host = u.hostname.toLowerCase()
  if (/^(?:www\.|m\.)?twitch\.tv$/.test(host)) {
    const vod = u.pathname.match(/^\/videos\/(\d+)\/?$/)
    if (vod) return { kind: 'twitch-vod', id: vod[1] }
    const live = u.pathname.match(/^\/([a-zA-Z0-9_]{3,25})\/?$/)
    return live && !HS_CARD_TWITCH_RESERVED.has(live[1].toLowerCase()) ? { kind: 'twitch-live', id: live[1] } : null
  }
  if (host === 'kick.com' || host === 'www.kick.com') {
    // a channel link that opens a clip is the clip's card (kickClipOf asks first), not the channel's
    if (kickClipOf(url)) return null
    const parts = u.pathname.split('/').filter(Boolean)
    const seg = parts.length === 1 ? parts[0] : ''
    if (!seg || !HS_CARD_KICK_LOGIN.test(seg) || HS_CARD_KICK_RESERVED.has(seg.toLowerCase())) return null
    return { kind: 'kick-live', id: seg.toLowerCase() }
  }
  return null
}

/** the host a card's player loads from: what the card names, so the press is an informed one */
function hsChannelPlayerHost(card) {
  return card.kind === 'kick-live' ? 'player.kick.com' : 'player.twitch.tv'
}

/** the card in the chat row: words only, a real link (the modified click and the no-script path open the page) */
function hsChannelCardHtml(card, safe) {
  const id = sanitizeEmbedId(card.id)
  if (!id || !safe) return ''
  const label = `▶︎ ${t('mc_feed_embed_load', [hsChannelPlayerHost(card)])} · ${id}`
  return `<a class="hs-mc-media hs-mc-playable hs-feed-embed-pending hs-mc-channel-card" href="${attr(safe)}" target="_blank" rel="noopener noreferrer"><span class="hs-feed-embed-pending-label">${escapeHtml(label)}</span></a>`
}

/**
 * The frame of a pressed kick clip card: heatsync's own player page (the site's /embed/kick-clip), because kick
 * has no frame for a clip (player.kick.com routes a channel only) and this page plays the clip with the site's
 * hls.js. Nothing of it loads before the press: this runs from the dock, never from a row.
 *  - sandbox: allow-scripts (the player is script), allow-popups + allow-popups-to-escape-sandbox (the line that
 *    opens the clip on kick, which then is no sandboxed page). NOT allow-same-origin: the page runs with an opaque
 *    origin, so it cannot reach heatsync's cookies, storage or api (it asks heatsync for nothing: the server wrote
 *    the clip into it). No forms, no modals, no top navigation.
 *  - allow=fullscreen for the video's own button, referrerpolicy no-referrer: the page needs nothing from the host
 */
function hsKickClipPlayerHtml(clip) {
  const channel = sanitizeEmbedId(clip.channel)
  const id = sanitizeEmbedId(clip.id)
  if (!channel || !id) return ''
  return `<div class="hs-feed-embed-container hs-feed-embed-kick-clip">
    <iframe src="https://heatsync.org/embed/kick-clip/${channel}/${id}"
      sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
      allow="fullscreen" allowfullscreen referrerpolicy="no-referrer" loading="lazy"></iframe>
  </div>`
}

/** a card that has a player of its own (a channel, a vod, a kick clip): it is never handed to the provider table, which tests the whole link */
function hsOwnPlayerCard(url) {
  return !!(hsChannelCardOf(url) || kickClipOf(url))
}

/** the player of a pressed card: the site's frame, the host page named as the parent twitch asks for */
function hsChannelPlayerHtml(url) {
  const clip = kickClipOf(url)
  if (clip) return hsKickClipPlayerHtml(clip)
  const card = hsChannelCardOf(url)
  const id = card ? sanitizeEmbedId(card.id) : ''
  if (!id) return ''
  if (card.kind === 'kick-live') {
    return `<div class="hs-feed-embed-container hs-feed-embed-kick-live">
    <iframe src="https://player.kick.com/${id}?autoplay=false&muted=true"
      sandbox="${EMBED_SANDBOX}"
      allow="autoplay; fullscreen; picture-in-picture" allowfullscreen loading="lazy"></iframe>
  </div>`
  }
  const parent = encodeURIComponent(location.hostname || 'localhost')
  const what = card.kind === 'twitch-live' ? 'channel' : 'video'
  return `<div class="hs-feed-embed-container hs-feed-embed-twitch">
    <iframe src="https://player.twitch.tv/?${what}=${id}&parent=${parent}&autoplay=false&muted=true"
      sandbox="${EMBED_SANDBOX}"
      allow="accelerometer; encrypted-media; gyroscope; picture-in-picture" allowfullscreen loading="lazy"></iframe>
  </div>`
}

function twitchClipEmbed(clipId) {
  const id = sanitizeEmbedId(clipId)
  if (!id) return ''
  const parent = location.hostname || 'localhost'
  return `<div class="hs-feed-embed-container hs-feed-embed-twitch">
    <iframe src="https://clips.twitch.tv/embed?clip=${id}&parent=${encodeURIComponent(parent)}"
      sandbox="${EMBED_SANDBOX}"
      allow="fullscreen" loading="lazy"></iframe>
  </div>`
}

/**
 * The channel and clip id of a kick clip link, or null. Two shapes are kick's own: the clip's page
 * (kick.com/<channel>/clips/<clip_id>) and a channel link that opens a clip (kick.com/<channel>?clip=<clip_id>).
 * A twin of the site's kickClipOf (client/embed/embed-parser.js): tests/a-kick-clip-link-is-a-card-in-both-shapes.test.js holds
 * the two to one body, so a shape the site learns is a shape this learns.
 */
function kickClipOf(url) {
  let u
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || !/^(?:www\.)?kick\.com$/i.test(u.hostname)) return null
  const page = u.pathname.match(/^\/([\w-]{1,40})\/clips\/(clip_[\w-]{10,40})\/?$/i)
  if (page) return { channel: page[1], id: page[2] }
  const open = u.pathname.match(/^\/([\w-]{1,40})\/?$/)
  const id = u.searchParams.get('clip') || ''
  return open && /^clip_[\w-]{10,40}$/i.test(id) ? { channel: open[1], id } : null
}

/** the one address a kick clip card asks the server about, whichever shape the link had (its page) */
function kickClipPage(clip) {
  return `https://kick.com/${clip.channel}/clips/${clip.id}`
}

function kickClipEmbed(clipId, fullUrl) {
  const id = sanitizeEmbedId(clipId)
  if (!id) return ''
  // player.kick.com sends X-Frame-Options: SAMEORIGIN — iframe always blank.
  // Route through server-resolve to get thumbnail+title from kick.com/api/v2.
  const safe = safeUrl(fullUrl) || `https://kick.com/clips/${id}`
  return `<div class="hs-feed-embed-pending hs-feed-embed-kick"
    data-resolve-url="${attr(safe)}" data-resolve-platform="kick">
    <span class="hs-feed-embed-pending-label">${escapeHtml(t('mc_feed_loading_name', ['kick clip']))}</span>
  </div>`
}

function streamableEmbed(videoId) {
  const id = sanitizeEmbedId(videoId)
  if (!id) return ''
  return `<div class="hs-feed-embed-container hs-feed-embed-streamable">
    <iframe src="https://streamable.com/e/${id}" sandbox="${EMBED_SANDBOX}" allow="fullscreen" loading="lazy"></iframe>
  </div>`
}

function vimeoEmbed(videoId) {
  const id = sanitizeEmbedId(videoId)
  if (!id) return ''
  return `<div class="hs-feed-embed-container hs-feed-embed-vimeo">
    <iframe src="https://player.vimeo.com/video/${id}"
      sandbox="${EMBED_SANDBOX}"
      allow="autoplay; fullscreen; picture-in-picture" loading="lazy"></iframe>
  </div>`
}

function spotifyEmbed(kind, id) {
  const safeKind = (kind || '').replace(/[^a-z]/g, '')
  const safeId = sanitizeEmbedId(id)
  if (!safeKind || !safeId) return ''
  return `<div class="hs-feed-embed-container hs-feed-embed-spotify">
    <iframe src="https://open.spotify.com/embed/${safeKind}/${safeId}"
      sandbox="${EMBED_SANDBOX}"
      width="100%" height="152" allow="encrypted-media" loading="lazy"></iframe>
  </div>`
}

function soundcloudEmbed(url) {
  const safe = safeUrl(url)
  if (!safe || !/^https?:\/\/(www\.|m\.)?soundcloud\.com\//i.test(safe)) return ''
  return `<div class="hs-feed-embed-container hs-feed-embed-soundcloud">
    <iframe scrolling="no"
      sandbox="${EMBED_SANDBOX}"
      src="https://w.soundcloud.com/player/?url=${encodeURIComponent(safe)}&color=%23ff5500&auto_play=false&hide_related=true&show_comments=false&show_user=true&show_reposts=false&show_teaser=false&visual=true"
      loading="lazy"></iframe>
  </div>`
}

// Giphy / Tenor / Imgur resolve through the server so the image is scanned and
// held behind the viewer's own settings before it shows — a raw iframe or <img>
// would show whatever the link points at, unlooked-at.
function resolvedImageEmbed(platform, url, label) {
  return `<div class="hs-feed-embed-pending hs-feed-embed-${platform}"
    data-resolve-url="${attr(url)}" data-resolve-platform="${platform}">
    <span class="hs-feed-embed-pending-label">${escapeHtml(t('mc_feed_loading_name', [label]))}</span>
  </div>`
}

function giphyEmbed(gifId) {
  const id = sanitizeEmbedId(gifId)
  if (!id) return ''
  return resolvedImageEmbed('giphy', `https://giphy.com/gifs/${id}`, 'giphy gif')
}

function tenorEmbed(_gifId, url) {
  const safe = safeUrl(url || '')
  if (!safe) return ''
  return resolvedImageEmbed('tenor', safe, 'tenor gif')
}

function twitterEmbed(tweetId, _url) {
  const id = sanitizeEmbedId(tweetId)
  if (!id) return ''
  // platform.twitter.com/embed/Tweet.html renders the tweet in an iframe with no
  // widgets.js needed (script tags injected via innerHTML never execute, so the
  // blockquote+script approach the website uses is broken in extension context).
  return `<div class="hs-feed-embed-container hs-feed-embed-twitter">
    <iframe src="https://platform.twitter.com/embed/Tweet.html?id=${id}&theme=dark&dnt=true"
      sandbox="${EMBED_SANDBOX}"
      allow="autoplay; clipboard-write; fullscreen" loading="lazy"></iframe>
  </div>`
}

function imgurEmbed(imgurId) {
  const id = sanitizeEmbedId(imgurId)
  if (!id) return ''
  return resolvedImageEmbed('imgur', `https://imgur.com/${id}`, 'imgur')
}

function tiktokEmbed(videoId, _url) {
  const id = sanitizeEmbedId(videoId)
  if (!id) return ''
  return `<div class="hs-feed-embed-container hs-feed-embed-tiktok">
    <iframe src="https://www.tiktok.com/embed/v2/${id}"
      sandbox="${EMBED_SANDBOX}"
      allow="fullscreen" scrolling="no" loading="lazy"></iframe>
  </div>`
}

function redditEmbed(url) {
  const safe = safeUrl(url)
  if (!safe) return ''
  // Permalink → server-resolved rich card with image/icon when reachable.
  // Reddit blocks the VPS IP ~half the time so we also bake in slug-derived
  // fallback metadata; the resolver uses it when the server returns nothing.
  const m = safe.match(/reddit\.com\/r\/([\w-]+)\/comments\/[a-z0-9]+(?:\/([\w-]+))?/i)
  if (m) {
    const sub = m[1]
    const slug = m[2] || ''
    const title = slug ? slug.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : `r/${sub}`
    return `<div class="hs-feed-embed-pending hs-feed-embed-reddit"
      data-resolve-url="${attr(safe)}" data-resolve-platform="reddit"
      data-fb-title="${attr(title)}" data-fb-author="r/${attr(sub)}">
      <span class="hs-feed-embed-pending-label">${escapeHtml(t('mc_feed_loading_name', ['reddit']))}</span>
    </div>`
  }
  // Non-permalink (subreddit, user) → link card.
  return `<div class="hs-feed-link-card">
    <a href="${attr(safe)}" target="_blank" rel="noopener" class="hs-feed-link-card-link">
      <span class="hs-feed-link-card-icon">[reddit]</span>
      <span class="hs-feed-link-card-url">${attr(safe.length > 60 ? `${safe.slice(0, 60)}...` : safe)}</span>
    </a>
  </div>`
}

function instagramEmbed(url) {
  const safe = safeUrl(url)
  if (!safe) return ''
  return `<div class="hs-feed-link-card">
    <a href="${attr(safe)}" target="_blank" rel="noopener" class="hs-feed-link-card-link">
      <span class="hs-feed-link-card-icon">[ig]</span>
      <span class="hs-feed-link-card-url">${attr(safe.length > 60 ? `${safe.slice(0, 60)}...` : safe)}</span>
    </a>
  </div>`
}

// Convert a single URL → embed HTML, or '' if not embeddable
// Platforms the archive stores — everything else has no /search/logs surface at all,
// so a permalink for one would point at a page that can never hold it. Declared
// here rather than next to buildLogPermalink in chat-logs.js because that file
// is concatenated LATER: a const read from an earlier file is still in its
// temporal dead zone, and `typeof` does not save you from that one.
const HS_LOG_PLATFORMS = new Set(['twitch', 'kick', 'youtube'])

// A heatsync chat-log permalink, split into the three things that identify the
// line. Mirrors the site's logResolveEndpoint (client/embed/embed-resolver.js).
// The date segment is deliberately ignored: the archive resolves on
// (platform, channel, message_id), so the day in the URL only picks which log
// PAGE a click-through lands on — see buildLogPermalink in chat-logs.js.
function logPermalinkParts(url) {
  try {
    const u = new URL(url)
    if (!/(^|\.)heatsync\.org$/.test(u.hostname)) return null
    const seg = u.pathname.split('/') // ['', 'search', 'logs', platform, channel, date] or (legacy) ['', 'logs', platform, channel, date]
    const base = seg[1] === 'search' && seg[2] === 'logs' ? 3 : seg[1] === 'logs' ? 2 : -1
    if (base === -1 || seg.length < base + 3) return null
    const platform = (seg[base] || '').toLowerCase()
    const channel = (seg[base + 1] || '').toLowerCase()
    const messageId = u.searchParams.get('m')
    if (!messageId || !channel || !HS_LOG_PLATFORMS.has(platform)) return null
    return { platform, channel, messageId }
  } catch (_) {
    return null
  }
}

// First-party quoted chat line. Resolves through the archive API, NOT the
// third-party embed resolver — see _fetchFeedResolve.
function logEmbed(url) {
  const safe = safeUrl(url)
  if (!safe) return ''
  return `<div class="hs-feed-embed-pending hs-feed-embed-log" data-resolve-url="${attr(safe)}" data-resolve-platform="log">
    <span class="hs-feed-embed-pending-label">${escapeHtml(t('mc_feed_loading_chat_line'))}</span>
  </div>`
}

function parseFeedEmbed(url) {
  if (!url || typeof url !== 'string') return ''
  const cleanUrl = url.replace(/[.,;!?]+$/, '')

  // heatsync chat-log permalink → the actual quoted chat line (post↔log bridge)
  if (logPermalinkParts(cleanUrl)) return logEmbed(cleanUrl)

  // YouTube
  if (cleanUrl.includes('youtube.com/watch?v=') || cleanUrl.includes('youtu.be/')) {
    let videoId
    if (cleanUrl.includes('youtube.com/watch?v=')) {
      videoId = cleanUrl.split('v=')[1].split('&')[0]
    } else {
      videoId = cleanUrl.split('youtu.be/')[1].split('?')[0]
    }
    return ytEmbed(videoId)
  }

  // Twitch clips (clips.twitch.tv/...)
  if (cleanUrl.includes('clips.twitch.tv/')) {
    const clipId = cleanUrl.split('clips.twitch.tv/')[1].split(/[?#]/)[0]
    return twitchClipEmbed(clipId)
  }

  // Twitch clips alt format (twitch.tv/user/clip/id)
  if (cleanUrl.includes('twitch.tv/') && cleanUrl.includes('/clip/')) {
    const clipId = cleanUrl.split('/clip/')[1].split(/[?#]/)[0]
    return twitchClipEmbed(clipId)
  }

  // Kick clips: the clip's page, and a channel link that opens a clip (?clip=)
  const kickClip = kickClipOf(cleanUrl)
  if (kickClip) return kickClipEmbed(kickClip.id, kickClipPage(kickClip))
  if (cleanUrl.includes('kick.com/') && cleanUrl.includes('/clips/')) {
    const m = cleanUrl.match(/clips\/([a-zA-Z0-9_-]+)/)
    if (m) return kickClipEmbed(m[1], cleanUrl)
  }

  // Streamable
  if (cleanUrl.includes('streamable.com/')) {
    const videoId = cleanUrl.split('streamable.com/')[1].split(/[?#]/)[0]
    if (videoId && !videoId.startsWith('test')) return streamableEmbed(videoId)
  }

  // Vimeo
  if (cleanUrl.includes('vimeo.com/')) {
    const m = cleanUrl.match(/vimeo\.com\/(\d+)/)
    if (m) return vimeoEmbed(m[1])
  }

  // Spotify
  if (cleanUrl.includes('open.spotify.com/')) {
    const parts = cleanUrl.split('spotify.com/')[1].split('/')
    const kind = parts[0]
    const id = parts[1]?.split('?')[0]
    if (kind && id) return spotifyEmbed(kind, id)
  }

  // SoundCloud
  if (cleanUrl.includes('soundcloud.com/')) {
    return soundcloudEmbed(cleanUrl)
  }

  // Twitter/X
  if (cleanUrl.includes('twitter.com/') || cleanUrl.includes('x.com/')) {
    const m = cleanUrl.match(/status\/(\d+)/)
    if (m) return twitterEmbed(m[1], cleanUrl)
  }

  // Giphy (gif page)
  if (cleanUrl.includes('giphy.com/gifs/')) {
    const m = cleanUrl.match(/gifs\/(?:.*-)?([a-zA-Z0-9]+)$/)
    if (m) return giphyEmbed(m[1])
  }

  // Tenor
  if (cleanUrl.includes('tenor.com/view/')) {
    const m = cleanUrl.match(/view\/.*-(\d+)$/)
    if (m) return tenorEmbed(m[1], cleanUrl)
  }

  // TikTok
  if (cleanUrl.includes('tiktok.com/') && cleanUrl.includes('/video/')) {
    const m = cleanUrl.match(/video\/(\d+)/)
    if (m) return tiktokEmbed(m[1], cleanUrl)
  }

  // Imgur
  if (cleanUrl.includes('imgur.com/')) {
    const m = cleanUrl.match(/imgur\.com\/(?:a\/|gallery\/)?([a-zA-Z0-9]+)/)
    if (m) return imgurEmbed(m[1])
  }

  // Reddit
  if (cleanUrl.includes('reddit.com/r/')) {
    return redditEmbed(cleanUrl)
  }

  // Instagram
  if (cleanUrl.includes('instagram.com/p/') || cleanUrl.includes('instagram.com/reel/')) {
    return instagramEmbed(cleanUrl)
  }

  // Direct media files
  if (/\.(jpg|jpeg|png|gif|webp)(\?.*)?$/i.test(cleanUrl)) {
    const safe = safeUrl(cleanUrl)
    if (!safe || !extMediaAllowed(safe)) return ''
    return `<div class="hs-feed-media-direct">
      <img src="${attr(hsProxyImg(safe))}" alt="" data-fb="deleted">
    </div>`
  }
  if (/\.(mp4|webm|mov)(\?.*)?$/i.test(cleanUrl)) {
    const safe = safeUrl(cleanUrl)
    if (!safe || !extMediaAllowed(safe)) return ''
    return `<div class="hs-feed-media-direct">
      <video controls muted preload="metadata" src="${attr(safe)}"></video>
    </div>`
  }

  return ''
}

// Extract first embeddable URL from message content (OP only, mirrors website)
function extractFeedEmbed(content) {
  if (!content || typeof content !== 'string') return ''
  // Same priority order as website _extractEmbed, with the first-party chat-log
  // permalink ahead of everything: it is the one embed that IS the post's point.
  const priorityPatterns = [
    /https?:\/\/(?:[\w-]+\.)?heatsync\.org\/(?:search\/logs|logs)\/\w+\/[\w-]+\/[\d-]+\?m=[^\s]+/,
    /https?:\/\/(?:www\.)?streamable\.com\/\w+/,
    /https?:\/\/(?:www\.)?youtu(?:\.be\/|be\.com\/watch\?v=)[\w-]+/,
    /https?:\/\/clips\.twitch\.tv\/[\w-]+/,
    /https?:\/\/(?:www\.)?twitch\.tv\/[\w_]+\/clip\/[\w-]+/,
    /https?:\/\/kick\.com\/[\w_-]+\/clips\/[\w-]+/,
    /https?:\/\/open\.spotify\.com\/(?:track|album|playlist)\/\w+/,
    /https?:\/\/(?:www\.)?vimeo\.com\/\d+/,
    /https?:\/\/(?:www\.)?giphy\.com\/gifs\/[\w-]+/,
    /https?:\/\/(?:www\.)?tenor\.com\/view\/[\w-]+-\d+/,
    /https?:\/\/(?:www\.)?tiktok\.com\/[@\w.]+\/video\/\d+/,
    /https?:\/\/(?:www\.)?imgur\.com\/(?:a\/|gallery\/)?[a-zA-Z0-9]+/,
    /https?:\/\/(?:twitter|x)\.com\/[\w_]+\/status\/\d+/,
    /https?:\/\/(?:[\w-]+\.)?reddit\.com\/r\/\w+\/[\w/]+/,
    /https?:\/\/(?:www\.|m\.)?soundcloud\.com\/[\w-]+\/[\w-]+/,
    /https?:\/\/(?:www\.)?instagram\.com\/(?:p|reel)\/[\w-]+/,
    /https?:\/\/[^\s]+\.(?:jpg|jpeg|png|gif|webp|mp4|webm|mov)(?:\?[^\s]*)?/i,
  ]

  for (const p of priorityPatterns) {
    const m = content.match(p)
    if (m) {
      const html = parseFeedEmbed(m[0])
      if (html) return html
    }
  }
  return ''
}

// ── CHAT INLINE EMBEDS ──────────────────────────────────────────────────────
// Chat is high-volume and lives on low-RAM / passive-cooled hardware, so chat
// NEVER renders live iframes the way the feed does (the feed virtual-scrolls, so
// its visible iframe count stays tiny — chat has no such bound). Chat media is
// therefore always lightweight: an inline direct image/video, a YouTube
// thumbnail card, or a server-resolved rich card. One embed per message. Every
// branch emits ONLY safeUrl()-validated + attr()-escaped strings — never raw
// message text — so the holder's insertAdjacentHTML in main.js stays XSS-safe.
const _CHAT_URL_RE = /https?:\/\/[^\s<>"']+/i

function extractChatEmbed(text, opts) {
  if (!text || typeof text !== 'string') return ''
  const m = text.match(_CHAT_URL_RE)
  // a link word holding a direction override is text, never a card: it reads as another address than it opens
  const html = m && !/[\u202a-\u202e\u2066-\u2069]/.test(m[0]) ? chatEmbedForUrl(m[0]) : ''
  if (html) return html
  // Host-less youtube refs ("watch?v=Gz0fAz9n_Os") — chat drops the domain
  // constantly because platforms throttle links for non-subs, and linkifyPartialLinks
  // already turns these into anchors. Without this they were link-only: you had
  // to leave chat to watch. Falls through only when no real URL produced a card,
  // so an explicit link in the same message still wins. Off with clickable
  // links — no links at all means no guessing at bare fragments either.
  if (opts?.partialLinks === false) return ''
  const yt = typeof firstPartialYtUrl === 'function' ? firstPartialYtUrl(text) : ''
  const ytHtml = yt ? chatEmbedForUrl(yt) : ''
  if (ytHtml) return ytHtml
  const tweet = typeof firstPartialTweetUrl === 'function' ? firstPartialTweetUrl(text) : ''
  const tweetHtml = tweet ? chatEmbedForUrl(tweet) : ''
  if (tweetHtml) return tweetHtml
  const reddit = typeof firstPartialRedditUrl === 'function' ? firstPartialRedditUrl(text) : ''
  return reddit ? chatEmbedForUrl(reddit) : ''
}

function chatEmbedForUrl(rawUrl) {
  // Strip trailing sentence punctuation, but only strip a trailing ) or ] when
  // it's UNBALANCED — otherwise wikipedia/github URLs like .../Foo_(bar) lose
  // their closing paren and the embed/link breaks.
  let cleanUrl = rawUrl.replace(/[.,;!?]+$/, '')
  while (/[)\]]$/.test(cleanUrl)) {
    const opens = (cleanUrl.match(/[([]/g) || []).length
    const closes = (cleanUrl.match(/[)\]]/g) || []).length
    if (closes <= opens) break
    cleanUrl = cleanUrl.slice(0, -1).replace(/[.,;!?]+$/, '')
  }
  const safe = safeUrl(cleanUrl)
  if (!safe) return ''
  // heatsync chat-log permalink → the quoted line, in chat too. First-party and
  // text-weight: no iframe, no third-party fetch, so the chat-volume rule above
  // is not in play.
  if (logPermalinkParts(cleanUrl)) return logEmbed(cleanUrl)
  // Direct image / gif → inline, lazy, error-guarded (data-fb hides on 404/blocked).
  // data-hs-src-url lets the row fold the raw URL out of the message text: the
  // image IS the content, so the link adds nothing but noise. Only direct media
  // carries it — a link CARD keeps its URL visible, because there you're being
  // asked to click through to somewhere and you get to see where.
  // The anchor exists for the right-click menu. hsProxyImg() rewrites unknown
  // hosts to /api/img, so "copy image address" off the <img> would hand back
  // OUR proxy url; "copy link address" off the anchor gives the real one.
  if (/\.(jpg|jpeg|png|gif|webp|avif)(\?.*)?$/i.test(cleanUrl)) {
    if (!extMediaAllowed(safe)) return '' // the external images setting: a link that may not draw stays a link
    return `<div class="hs-mc-media" data-hs-src-url="${attr(safe)}"><a class="hs-mc-media-link" href="${attr(safe)}" target="_blank" rel="noopener noreferrer"><img src="${attr(hsProxyImg(safe))}" alt="" loading="lazy" decoding="async" data-fb="hide"></a></div>`
  }
  // Direct video → inline, preload=none (no bytes until play — critical at chat volume).
  // No anchor: it would swallow the transport controls, and video src is never
  // proxied, so the native "copy video address" already yields the real url.
  // No data-hs-src-url either — a video keeps its url on screen. preload="none"
  // means nothing is fetched until you press play, so there is never a moment
  // where the file has proved it exists, and until then the url is the only
  // thing in the message that says what you'd be pressing play on.
  if (/\.(mp4|webm|mov)(\?.*)?$/i.test(cleanUrl)) {
    if (!extMediaAllowed(safe)) return ''
    return `<div class="hs-mc-media"><video controls muted preload="none" playsinline src="${attr(safe)}" data-fb="hide"></video></div>`
  }
  // YouTube → thumbnail card that opens the video. Never an iframe in chat.
  let ytId = ''
  let ym
  if ((ym = cleanUrl.match(/youtu\.be\/([\w-]{11})/))) ytId = ym[1]
  else if ((ym = cleanUrl.match(/youtube\.com\/watch\?v=([\w-]{11})/))) ytId = ym[1]
  else if ((ym = cleanUrl.match(/youtube\.com\/shorts\/([\w-]{11})/))) ytId = ym[1]
  if (ytId) {
    const id = sanitizeEmbedId(ytId)
    // Shorts are 9:16 — the card (and the in-place player that overlays its
    // rect) renders portrait like the tiktok card, instead of letterboxing
    // the video into a strip inside a 16:9 box. oar2.jpg is the portrait
    // thumb yt serves for shorts; data-fb hides it if a short lacks one.
    const isShort = /\/shorts\//i.test(cleanUrl)
    if (id) {
      const thumb = isShort ? `https://i.ytimg.com/vi/${id}/oar2.jpg` : `https://i.ytimg.com/vi/${id}/mqdefault.jpg`
      return `<a href="https://www.youtube.com/watch?v=${id}" target="_blank" rel="noopener" class="hs-mc-media hs-mc-playable hs-feed-embed-yt-thumb${isShort ? ' hs-yt-portrait' : ''}">
      <img src="${hsProxyImg(thumb)}" alt="" loading="lazy" decoding="async" data-fb="hide">
      <span class="hs-feed-embed-yt-play">▶︎</span>
    </a>`
    }
  }
  // Providers the server resolver handles (oEmbed) → lightweight pending card.
  // Server returns image/video/audio/rich; unsupported → graceful link card.
  // No auto-loading iframes — playable providers upgrade to a live player on
  // an explicit click (see the chat click-to-play block at file bottom).
  // data-resolve-url drives resolvePendingFeedEmbeds() AND click-to-play.
  // a kick clip link of either shape asks about the clip's page, so one answer serves both
  const kickClip = kickClipOf(cleanUrl)
  const resolveUrl = kickClip ? safeUrl(kickClipPage(kickClip)) : safe
  if (
    kickClip ||
    /(?:reddit\.com\/r\/|(?:twitter|x)\.com\/[\w_]+\/status\/|open\.spotify\.com\/(?:track|album|playlist|episode|show)\/|(?:www\.)?vimeo\.com\/\d|tiktok\.com\/@[\w.]+\/video\/|instagram\.com\/(?:p|reel)\/|soundcloud\.com\/[\w-]+\/[\w-]+|kick\.com\/[\w_-]+\/clips\/|clips\.twitch\.tv\/|streamable\.com\/\w)/i.test(
      cleanUrl,
    )
  ) {
    const playable = chatUrlPlayable(cleanUrl) ? ' hs-mc-playable' : ''
    return `<div class="hs-mc-media hs-feed-embed-pending${playable}" data-resolve-url="${attr(resolveUrl)}" data-resolve-platform="link"><span class="hs-feed-embed-pending-label">${escapeHtml(t('mc_feed_loading_preview'))}</span></div>`
  }
  // a live channel or a past broadcast: a card of words, its player loads when pressed
  const channelCard = hsChannelCardOf(cleanUrl)
  return channelCard ? hsChannelCardHtml(channelCard, safe) : ''
}

// Main entry: the media of a feed/thread message, held behind the viewer's own
// toggles when the scanner flagged the post (same default as the site: nothing
// opted in = held). The real markup rides inside a <template>, so the browser
// loads nothing until "show"; csam carries no markup and no button at all.
function buildFeedMediaHtml(m) {
  // The server already took the file out for this viewer (media_held): draw the
  // box; "show" fetches the media from /api/messages/:id/media. Only the
  // categories a viewer may open get a button (never csam, spam, a ban).
  // A post whose scan has not answered (the live frame carries the file with moderation_pending) is held like a
  // withheld one: no file in the page, no button, the same as viewer-media-gate.ts says for every viewer.
  const unscanned =
    (m?.moderation_pending || m?.moderation_status === 'pending') && (m.has_media || m.media_url || m.media?.length)
  const heldCats =
    Array.isArray(m?.media_held) && m.media_held.length ? m.media_held : unscanned ? ['scan_pending'] : null
  if (heldCats && (m.has_media || unscanned)) {
    const cat = heldCats[0]
    const label = hsHeldLabel(cat)
    // a scan that settled but whose picture could not be fetched (feedGiveUpHeld) leaves the box with "show"
    const open = (HS_MEDIA_SETTING[cat] || (cat === 'scan_pending' && m.held_ask_done)) && m.base36_id
    const reveal = open
      ? ` <button type="button" class="hs-mc-held-post-show" data-mid="${attr(m.base36_id)}">${attr(t('mc_held_show'))}</button></span>`
      : '</span>'
    const mid = m.base36_id ? ` data-mid="${attr(m.base36_id)}"` : ''
    return `<div class="hs-mc-held-post"${mid}><span class="hs-mc-held" data-cat="${attr(cat)}">${attr(t('mc_held_media', [label]))}${reveal}</div>`
  }
  const html = _feedMediaHtml(m)
  const cat = html ? hsHeldMediaCat(m.moderation_result?.flaggedCategories) : ''
  if (!cat) return html
  const label = hsHeldLabel(cat)
  const reveal =
    cat === 'csam'
      ? ''
      : ` <button type="button" class="hs-mc-held-post-show">${attr(t('mc_held_show'))}</button></span><template>${html}</template>`
  return `<div class="hs-mc-held-post"><span class="hs-mc-held" data-cat="${attr(cat)}">${attr(t('mc_held_media', [label]))}${reveal || '</span>'}</div>`
}

// Handles direct uploads (image/video), multi-image (media[]), and content-extracted embeds.
function _feedMediaHtml(m) {
  if (!m) return ''
  // Media URLs come back origin-relative (/uploads/...). The ext renders
  // cross-origin (twitch/kick/yt), so a relative src silently 404s AND safeUrl()
  // throws on a relative URL → the image is dropped entirely. Absolutize here —
  // the single render chokepoint for feed, thread, and /search/logs — so no insert path
  // can leak a relative URL. Idempotent: absolute URLs pass through untouched.
  if (typeof _absolutizeThreadMedia === 'function') _absolutizeThreadMedia(m)
  const isReply = !!m.reply_to
  const mediaUrl = m.media_url
  const mediaType = m.media_type
  const mediaArr = Array.isArray(m.media) ? m.media : []

  // Multi-item media (uploads)
  if (mediaArr.length > 1) {
    const items = mediaArr
      .map((med) => {
        const url = safeUrl(med.url)
        if (!url) return ''
        if (med.type === 'video') {
          return `<video controls muted preload="metadata" src="${attr(url)}" class="hs-feed-media-item"></video>`
        }
        return `<img src="${attr(hsProxyImg(url))}" alt="" class="hs-feed-media-item">`
      })
      .filter(Boolean)
      .join('')
    if (items) return `<div class="hs-feed-media hs-feed-media-multi">${items}</div>`
  }

  // Single direct upload
  if (mediaUrl) {
    const safe = safeUrl(mediaUrl)
    if (!safe) return ''

    const isVideo = mediaType === 'video' || (mediaType || '').startsWith('video/')
    const isEmbedType =
      mediaType === 'embed' ||
      /^https?:\/\/(?:(?:www\.)?(?:youtube\.com|youtu\.be|twitch\.tv|clips\.twitch\.tv|streamable\.com|vimeo\.com|twitter\.com|x\.com|kick\.com|tiktok\.com|open\.spotify\.com|soundcloud\.com|giphy\.com|tenor\.com|imgur\.com|instagram\.com)|(?:[\w-]+\.)?reddit\.com)/i.test(
        safe,
      )
    const isImage = mediaType === 'image' || /\.(jpg|jpeg|png|gif|webp)(\?.*)?$/i.test(safe)

    if (isEmbedType) {
      const embedHtml = parseFeedEmbed(safe)
      if (embedHtml) return `<div class="hs-feed-media">${hsFacadeIframes(embedHtml)}</div>`
    }

    if (isVideo) {
      return `<div class="hs-feed-media"><video controls muted preload="metadata" src="${attr(safe)}"></video></div>`
    }

    if (isImage) {
      return `<div class="hs-feed-media"><img src="${attr(hsProxyImg(safe))}" alt="" class="hs-feed-media-img"></div>`
    }

    return ''
  }

  // No direct media — for OPs, scan content for embeddable URL
  if (!isReply && m.content) {
    const embedHtml = extractFeedEmbed(m.content)
    if (embedHtml) return `<div class="hs-feed-media">${hsFacadeIframes(embedHtml)}</div>`
  }

  return ''
}

// A picture the server held back while its scan ran (media_held scan_pending, no file in the frame) is asked
// for once, after message:approved: one read per post however many frames or copies there are, in the
// background, and it lands in place in every box drawn for it. A network error, a 429 or a 5xx tries again
// on a backoff; a 403 (login or age needed) or a spent ladder leaves the box with "show"; a 404 means the
// post is gone, so its box goes.
const HELD_ASK_BACKOFF = [1500, 4000, 10000]
const HELD_ASKED_MAX = 500
const _heldAsked = new Set()

function feedHeldForScan(m) {
  return !!m && Array.isArray(m.media_held) && m.media_held.includes('scan_pending') && !m.media_url && !m.media?.length
}

function feedFetchHeldMedia(id, attempt = 0) {
  if (!id) return
  if (attempt === 0) {
    if (_heldAsked.has(id)) return
    _heldAsked.add(id)
    if (_heldAsked.size > HELD_ASKED_MAX) _heldAsked.delete(_heldAsked.values().next().value)
  }
  // signed out works: no token means no Authorization header, and the route answers the public
  apiFetch(`/api/messages/${encodeURIComponent(id)}/media`, { auth: true }).then((resp) => {
    if (mcSignal?.aborted) return
    if (resp?.ok && resp.data && feedFillHeldMedia(id, resp.data)) return
    const status = Number(resp?.status) || 0
    if (status === 404) return feedDropHeldMedia(id)
    const transient = !resp?.ok && (!status || status === 429 || status >= 500)
    if (transient && attempt < HELD_ASK_BACKOFF.length) {
      cleanup.setPageTimeout(() => feedFetchHeldMedia(id, attempt + 1), HELD_ASK_BACKOFF[attempt])
      return
    }
    feedGiveUpHeld(id)
  })
}

// every box drawn for a post, swapped for what `copy` draws now (none = the box just goes) where it stands. The row never repaints, the reading place
// stays: the browser's own anchoring keeps it in the feed list; where that is off (the thread, the chat
// list) the height change of a box above the viewport is taken back by hand.
function feedSwapHeldBoxes(id, copy, size) {
  const boxes = document.querySelectorAll(`.hs-mc-held-post[data-mid="${CSS.escape(id)}"]`)
  for (const box of boxes) {
    const scroller = box.closest('#hs-mc-messages')
    const above = !!scroller && box.getBoundingClientRect().bottom <= scroller.getBoundingClientRect().top
    const before = scroller ? scroller.scrollHeight : 0
    const row = box.parentElement
    // built here, from the copy, so the markup is the renderer's own and not a string handed in
    const html = copy ? buildFeedMediaHtml(copy) : ''
    if (!html) {
      box.remove()
    } else {
      const frag = document.createRange().createContextualFragment(html)
      // the box the picture will take, held before it decodes so the decode moves nothing
      const wrap = size && frag.querySelector('.hs-feed-media:not(.hs-feed-media-multi)')
      if (wrap && frag.querySelector('img, video')) {
        const avail = row?.clientWidth || size.w
        const scale = Math.min(1, 320 / size.h, avail / size.w)
        wrap.style.minHeight = `${Math.round(size.h * scale)}px`
      }
      attachFeedFallbacks(frag)
      box.replaceWith(frag)
      if (row && typeof resolvePendingFeedEmbeds === 'function') resolvePendingFeedEmbeds(row)
    }
    if (above && getComputedStyle(scroller).overflowAnchor === 'none') {
      scroller.scrollTop += scroller.scrollHeight - before
    }
  }
}

// the answer carried the picture: every cached copy takes it, every box draws it. false = nothing drawable.
function feedFillHeldMedia(id, d) {
  const copies = feedCachedCopies(id).filter(feedHeldForScan)
  if (!copies.length) return true // nothing waits for it any more
  const fields = {
    media: Array.isArray(d.media) ? d.media : [],
    media_url: d.media_url || null,
    media_type: d.media_type || null,
    thumbnail_url: d.thumbnail_url || null,
    media_width: d.media_width || null,
    media_height: d.media_height || null,
  }
  if (!buildFeedMediaHtml({ ...copies[0], media_held: undefined, ...fields, has_media: true })) return false
  for (const m of copies) {
    delete m.media_held
    delete m.held_ask_done
    Object.assign(m, fields, { has_media: true })
  }
  const first = fields.media[0]
  const w = Number(fields.media_width || first?.width)
  const h = Number(fields.media_height || first?.height)
  feedSwapHeldBoxes(id, copies[0], w > 0 && h > 0 && fields.media.length < 2 ? { w, h } : null)
  return true
}

// a 404: the post is gone, its picture box goes with it
function feedDropHeldMedia(id) {
  for (const m of feedCachedCopies(id).filter(feedHeldForScan)) {
    delete m.media_held
    m.has_media = false
  }
  feedSwapHeldBoxes(id, null, null)
}

// the picture will not come on its own: the box stays and "show" asks again when pressed
function feedGiveUpHeld(id) {
  const copies = feedCachedCopies(id).filter(feedHeldForScan)
  if (!copies.length) return
  for (const m of copies) m.held_ask_done = true
  feedSwapHeldBoxes(id, copies[0], null)
}

// "show" on a held post's media opens it in place and offers "hide" to put the
// box back. Capture, so the row's own click (open thread) never sees either.
document.addEventListener(
  'click',
  (e) => {
    const btn = e.target?.closest?.('.hs-mc-held-post-show, .hs-mc-held-post-hide')
    const box = btn?.closest('.hs-mc-held-post')
    if (!box) return
    e.preventDefault()
    e.stopPropagation()
    if (btn.classList.contains('hs-mc-held-post-hide')) {
      box.querySelector('.hs-mc-held-real')?.remove()
      box.classList.remove('hs-open')
      return
    }
    const tpl = box.querySelector('template')
    const mid = btn.dataset.mid
    if (!tpl && !mid) return
    const open = (frag) => {
      box.querySelector('.hs-mc-held-real')?.remove()
      const real = document.createElement('div')
      real.className = 'hs-mc-held-real'
      const hide = document.createElement('button')
      hide.type = 'button'
      hide.className = 'hs-mc-held-post-hide hs-mc-held-show'
      hide.textContent = t('mc_held_hide')
      real.append(hide, frag)
      box.append(real)
      box.classList.add('hs-open')
    }
    if (tpl) return open(tpl.content.cloneNode(true))
    // withheld by the server: ask for it (auth attached by the background proxy)
    btn.disabled = true
    apiFetch(`/api/messages/${encodeURIComponent(mid)}/media`, { auth: true }).then((resp) => {
      const d = resp?.ok ? resp.data : null
      const html = d ? _feedMediaHtml({ ...d, base36_id: mid, has_media: true, content: '' }) : ''
      if (!html) {
        btn.disabled = false
        btn.textContent = resp?.status === 403 ? t('mc_feed_adult_login') : t('common_retry')
        return
      }
      open(document.createRange().createContextualFragment(html))
    })
  },
  { signal: mcSignal, capture: true },
)

// Resolve `.hs-feed-embed-pending[data-resolve-url]` placeholders via
// heatsync.org/api/embed/resolve. All HTML built from server fields is escaped
// via attr() (escapeHtml). Idempotent — safe to call repeatedly.
const _feedResolveInflight = new Map()
const FEED_RESOLVE_INFLIGHT_MAX = 200

function _fetchFeedResolve(url) {
  if (_feedResolveInflight.has(url)) return _feedResolveInflight.get(url)
  // Route via background SW — content script fetches in MV3 still go through
  // page-origin CORS, but the SW has full host_permissions and bypasses it.
  const promise = (async () => {
    try {
      // First-party chat-log permalink → the archive, not the third-party embed
      // resolver. A miss (cold-stored, soft-deleted, never archived, or an
      // opted-out channel/chatter) resolves to null, and the placeholder falls
      // back to a plain link — the same degradation heatsync.org chose.
      const parts = logPermalinkParts(url)
      if (parts) {
        const path = `/api/archive/message/${encodeURIComponent(parts.platform)}/${encodeURIComponent(parts.channel)}?id=${encodeURIComponent(parts.messageId)}`
        const resp = await apiFetch(path)
        const row = resp?.ok ? resp.data?.message : null
        return row ? { type: 'chatlog', ...row } : null
      }
      const data = await safeSendMessage({ type: 'fetch_embed_resolve', url })
      if (!data || data.error || data.ok === false) return null
      return data
    } catch (_) {
      return null
    }
  })()
  if (_feedResolveInflight.size >= FEED_RESOLVE_INFLIGHT_MAX) {
    _feedResolveInflight.delete(_feedResolveInflight.keys().next().value)
  }
  _feedResolveInflight.set(url, promise)
  promise.finally(() => cleanup.setTimeout(() => _feedResolveInflight.delete(url), 30000))
  return promise
}

// The server scans the media an embed shows and returns its moderation
// categories as `flagged`. Held behind the same toggles the viewer already has for
// emotes (the site writes the media + emote columns together, one row per
// category), so nothing new to sync. Default is held; an unreadable setting holds.
const HS_MEDIA_SETTING = {
  nsfw: 'viewer_show_sexual',
  violence: 'viewer_show_gore',
  drugs: 'viewer_show_drug',
  hate: 'viewer_show_hate',
}
const HS_MEDIA_LABEL_KEY = {
  nsfw: 'mc_held_nsfw',
  violence: 'mc_held_violence',
  weapons: 'mc_held_weapons',
  drugs: 'mc_held_drugs',
  hate: 'mc_held_hate',
  // a scan that has not answered, or failed and is being retried: the same words, held for every viewer
  scan_pending: 'mc_held_scan',
  scan_failed: 'mc_held_scan',
}
// the scanner's category in the viewer's language; an id with no label (csam) shows as itself
const hsHeldLabel = (cat) => (HS_MEDIA_LABEL_KEY[cat] ? t(HS_MEDIA_LABEL_KEY[cat]) : cat)

function hsHeldMediaCat(flagged) {
  if (!Array.isArray(flagged)) return ''
  for (const cat of flagged) {
    // csam and weapons have no switch: held always (the server never flags weapons; if it did, nothing here lets it through)
    if (cat === 'csam' || cat === 'weapons') return cat
    const key = HS_MEDIA_SETTING[cat]
    if (!key) continue
    if (typeof getSetting !== 'function' || getSetting(key) !== true) return cat
  }
  return ''
}

function _buildHeldEmbedHtml(cat) {
  const label = hsHeldLabel(cat)
  return `<span class="hs-mc-held" data-cat="${attr(cat)}">${attr(t('mc_held_embed', [label]))} <button type="button" class="hs-mc-held-show">${attr(t('mc_held_show'))}</button></span>`
}

function _buildFeedResolvedHtml(ph, data, revealed = false) {
  const heldCat = revealed ? '' : hsHeldMediaCat(data.flagged)
  if (heldCat) return _buildHeldEmbedHtml(heldCat)
  const url = ph.dataset.resolveUrl || ''
  const platform = ph.dataset.resolvePlatform || ''
  const safeUrlStr = attr(url)
  const safeTitle = attr(data.title || '')
  const safeAuthor = attr(data.author || '')
  // Thumbnails only ever feed <img>/<video poster> (both images) → proxy always.
  // mediaUrl is an <img> for type:image but a <video src> for type:video — proxy
  // the image use (safeMediaImg), leave the video src direct (the image proxy
  // rejects non-image content-types; external video is a separate, rarer case).
  const safeThumb = attr(hsProxyImg(safeUrl(data.thumbnail || '')))
  const safeMedia = attr(safeUrl(data.mediaUrl || ''))
  const safeMediaImg = attr(hsProxyImg(safeUrl(data.mediaUrl || '')))
  const safePlat = attr(platform)

  // Quoted chat line. The body is left EMPTY on purpose: the message text is
  // rendered as DOM by appendChatLogBody (the archive viewer's renderer) right
  // after the swap, so the archive's emotes, the blocked-emote gate and the
  // hashtag handling all behave exactly as they do everywhere else — and the
  // server's message_html never has to be trusted as markup inside a content
  // script running on twitch.tv.
  if (data.type === 'chatlog') {
    const who = attr(data.display_name || data.username || '')
    const when = data.timestamp ? new Date(data.timestamp) : null
    const stamp = when && !Number.isNaN(when.getTime()) ? formatTimeFromTs(when.getTime()) : ''
    const where = attr(`${data.platform || ''}/${data.channel || ''}`)
    return `<a class="hs-log-embed" href="${safeUrlStr}" target="_blank" rel="noopener">
      <span class="hs-log-embed-meta"><span class="hs-log-embed-where">${where}</span><span class="hs-log-embed-when">${attr(stamp)}</span></span>
      <span class="hs-log-embed-line"><span class="hs-log-embed-user">${who}</span><span class="hs-log-embed-body"></span></span>
    </a>`
  }

  if (data.type === 'image' && data.mediaUrl) {
    return `<a href="${safeUrlStr}" target="_blank" rel="noopener" class="hs-feed-embed-rich-imglink">
      <img src="${safeMediaImg}" alt="${safeTitle}" class="hs-feed-embed-rich-image" data-fb="deleted-span">
    </a>`
  }
  if (data.type === 'video' && data.mediaUrl) {
    // m3u8 (kick clip) needs hls.js which we don't bundle — render as a
    // thumbnail card that opens the clip page on click. mp4 plays natively.
    if (data.mediaUrl.includes('.m3u8')) {
      const thumbHtml = safeThumb
        ? `<img src="${safeThumb}" alt="${safeTitle || safePlat}" class="hs-feed-embed-rich-thumb">`
        : `<div class="hs-feed-embed-rich-thumb-placeholder">[${safePlat}]</div>`
      return `<a href="${safeUrlStr}" target="_blank" rel="noopener" class="hs-feed-embed-rich-card">
        ${thumbHtml}
        <div class="hs-feed-embed-rich-meta">
          <div class="hs-feed-embed-rich-platform">${safePlat}</div>
          <div class="hs-feed-embed-rich-title">${safeTitle}</div>
          ${safeAuthor ? `<div class="hs-feed-embed-rich-author">${safeAuthor}</div>` : ''}
        </div>
      </a>`
    }
    const poster = safeThumb ? `poster="${safeThumb}"` : ''
    return `<video controls preload="metadata" ${poster} src="${safeMedia}" class="hs-feed-embed-rich-video"></video>`
  }
  // 'audio' (spotify/soundcloud oEmbed) renders the same art+meta card as
  // 'rich' — the click-to-play upgrade supplies the actual player; the
  // mediaUrl mp3 preview is deliberately unused (30s teaser, not the track).
  if (data.type === 'rich' || data.type === 'audio') {
    const thumbHtml = safeThumb
      ? `<img src="${safeThumb}" alt="${safeTitle || safePlat}" class="hs-feed-embed-rich-thumb">`
      : `<div class="hs-feed-embed-rich-thumb-placeholder">[${safePlat}]</div>`
    return `<a href="${safeUrlStr}" target="_blank" rel="noopener" class="hs-feed-embed-rich-card">
      ${thumbHtml}
      <div class="hs-feed-embed-rich-meta">
        <div class="hs-feed-embed-rich-platform">${safePlat}</div>
        <div class="hs-feed-embed-rich-title">${safeTitle}</div>
        ${safeAuthor ? `<div class="hs-feed-embed-rich-author">${safeAuthor}</div>` : ''}
      </div>
    </a>`
  }
  return ''
}

function _buildFeedResolveFailedHtml(ph) {
  const url = ph.dataset.resolveUrl || ''
  const platform = ph.dataset.resolvePlatform || ''
  // Placeholder may carry baked-in fallback metadata (data-fb-title/-author)
  // so we can still render a rich card when the server can't reach the source.
  const fbTitle = ph.dataset.fbTitle || ''
  const fbAuthor = ph.dataset.fbAuthor || ''
  if (fbTitle || fbAuthor) {
    return `<a href="${attr(url)}" target="_blank" rel="noopener" class="hs-feed-embed-rich-card">
      <div class="hs-feed-embed-rich-thumb-placeholder">[${attr(platform)}]</div>
      <div class="hs-feed-embed-rich-meta">
        <div class="hs-feed-embed-rich-platform">${attr(platform)}</div>
        <div class="hs-feed-embed-rich-title">${attr(fbTitle)}</div>
        ${fbAuthor ? `<div class="hs-feed-embed-rich-author">${attr(fbAuthor)}</div>` : ''}
      </div>
    </a>`
  }
  const truncated = url.length > 60 ? `${url.slice(0, 60)}…` : url
  return `<div class="hs-feed-link-card">
    <a href="${attr(url)}" target="_blank" rel="noopener" class="hs-feed-link-card-link">
      <span class="hs-feed-link-card-icon">[${attr(platform)}]</span>
      <span class="hs-feed-link-card-url">${attr(truncated)}</span>
    </a>
  </div>`
}

function _swapPlaceholder(ph, html, resolvedClass) {
  // Replace placeholder children via fragment to satisfy the security hook
  // (avoids ph.innerHTML = …); html is built from escaped server fields only.
  const tmp = document.createElement('div')
  tmp.insertAdjacentHTML('afterbegin', html)
  while (ph.firstChild) ph.removeChild(ph.firstChild)
  while (tmp.firstChild) ph.appendChild(tmp.firstChild)
  ph.classList.remove('hs-feed-embed-pending')
  ph.classList.add(resolvedClass)
}

function resolvePendingFeedEmbeds(root) {
  if (!root?.querySelectorAll) return
  const placeholders = root.querySelectorAll('.hs-feed-embed-pending[data-resolve-url]')
  if (!placeholders.length) return
  for (const ph of placeholders) {
    if (ph.dataset.resolving === '1') continue
    ph.dataset.resolving = '1'
    const url = ph.dataset.resolveUrl
    if (!url) continue
    _fetchFeedResolve(url).then((data) => {
      // The row may have been culled (chat trimMessagesEl, or a feed re-render)
      // during the async resolve — don't mutate a detached node or wire dead
      // listeners. Matches the isConnected guard pattern used elsewhere.
      if (!ph.isConnected) return
      if (data && !data.error) {
        const html = _buildFeedResolvedHtml(ph, data)
        if (html) {
          _swapPlaceholder(ph, html, 'hs-feed-embed-resolved')
          // "show" reveals this one embed in place; the post itself is untouched.
          ph.querySelector('.hs-mc-held-show')?.addEventListener('click', () => {
            const shown = _buildFeedResolvedHtml(ph, data, true)
            if (!shown) return
            _swapPlaceholder(ph, shown, 'hs-feed-embed-resolved')
            attachFeedFallbacks(ph)
          })
          // Quoted chat line: fill the body with the archive viewer's own
          // renderer rather than server markup (see the chatlog branch).
          if (data.type === 'chatlog') {
            const body = ph.querySelector('.hs-log-embed-body')
            if (body) appendChatLogBody(body, data)
            const who = ph.querySelector('.hs-log-embed-user')
            if (who)
              hsNameApply(who, {
                name: data.display_name || data.username || '',
                userId: data.user_id,
                platform: data.platform,
                colour: data.color || data.user_color,
                login: String(data.username || '').toLowerCase(),
              })
          }
        } else _swapPlaceholder(ph, _buildFeedResolveFailedHtml(ph), 'hs-feed-embed-resolve-failed')
      } else {
        _swapPlaceholder(ph, _buildFeedResolveFailedHtml(ph), 'hs-feed-embed-resolve-failed')
      }
      attachFeedFallbacks(ph)
      // the card is not the height its placeholder was, and no picture event says so: the
      // list it sits in is told, and keeps its reader's place (main-overlay.js)
      ph.dispatchEvent(new Event('hs-row-settled', { bubbles: true }))
    })
  }
}

// Wire load-fail fallbacks for images/avatars in the feed. Replaces the inline
// onerror= patterns that host-page CSP (twitch) silently strips. Idempotent.
//   data-fb="hide"          → display:none
//   data-fb="deleted"       → swap node for <div class="hs-feed-media-deleted">image unavailable</div>
//   data-fb="deleted-span"  → swap node for <span class="hs-feed-media-deleted">image unavailable</span>
//   data-fallback-anon      → swap src to /anon.webp (avatars)
function attachFeedFallbacks(root) {
  if (!root?.querySelectorAll) return
  root.querySelectorAll('[data-hs-embed-load]').forEach((btn) => {
    btn.addEventListener(
      'click',
      (e) => {
        e.stopPropagation()
        const frame = btn.nextElementSibling
        if (frame?.tagName === 'IFRAME' && frame.dataset.hsSrc) {
          frame.src = frame.dataset.hsSrc
          frame.removeAttribute('data-hs-src')
        }
        btn.remove()
      },
      { once: true },
    )
  })
  root.querySelectorAll('img[data-fallback-anon]').forEach((img) => {
    img.addEventListener(
      'error',
      () => {
        img.removeAttribute('data-fallback-anon')
        img.src = 'https://heatsync.org/anon.webp'
      },
      { once: true },
    )
  })
  root.querySelectorAll('img[data-fb]').forEach((img) => {
    const mode = img.dataset.fb
    img.removeAttribute('data-fb')
    img.addEventListener(
      'error',
      () => {
        if (mode === 'hide') {
          img.style.display = 'none'
        } else if (mode === 'deleted' || mode === 'deleted-span') {
          const tag = mode === 'deleted-span' ? 'span' : 'div'
          const replacement = document.createElement(tag)
          replacement.className = 'hs-feed-media-deleted'
          replacement.textContent = t('mc_feed_image_unavailable')
          img.replaceWith(replacement)
        }
      },
      { once: true },
    )
  })
  // The row carrying the ▸/❚❚ was just rebuilt — re-derive the glyph from the
  // module's now-playing state (the DOM can't remember it across a repaint).
  markNowPlaying(root)
  // Inline <video> (direct chat media) — a dead source must hide, not leave a
  // broken player. <video> 'error' doesn't bubble, so wire it directly here.
  root.querySelectorAll('video[data-fb="hide"]').forEach((video) => {
    video.removeAttribute('data-fb')
    video.addEventListener(
      'error',
      () => {
        video.style.display = 'none'
      },
      { once: true },
    )
  })
}

// ── CHAT CLICK-TO-PLAY (docked mini-player) ────────────────────────────────
// Chat cards stay lightweight (settled no-auto-iframe rule), but an explicit
// click on a playable card opens the SAME live player the feed uses
// (parseFeedEmbed builders — one code path) in a dock pinned to the overlay,
// NOT inside the message row: chat full-repaints on every message batch, so
// an in-row iframe dies mid-playback, scrolls away, and races the card's own
// <a target=_blank> (real-mouse clicks were opening tabs instead of playing).
// The dock lives outside #hs-mc-messages → survives repaints + tab switches.
// One dock = one player, ever. Ctrl/cmd/middle-click keeps browser link-out.
const _CHAT_PLAYER_RE =
  /(open\.spotify\.com\/(?:track|album|playlist|episode|show)\/|youtu\.be\/[\w-]{11}|youtube\.com\/(?:watch\?v=|shorts\/)[\w-]{11}|(?:www\.)?vimeo\.com\/\d|soundcloud\.com\/[\w-]+\/[\w-]+|clips\.twitch\.tv\/[\w-]|twitch\.tv\/[\w_]+\/clip\/|streamable\.com\/\w|giphy\.com\/gifs\/|tenor\.com\/view\/)/i

function chatUrlPlayable(url) {
  return _CHAT_PLAYER_RE.test(url || '') || !!hsChannelCardOf(url) || !!kickClipOf(url)
}

// ── IN-PLACE AUDIO ─────────────────────────────────────────────────────────
// Audio plays in the row; video docks. You can't watch a hidden iframe, but
// you never needed to LOOK at a spotify track — so for audio-only providers
// the card itself is the player (press it, it plays, no panel slides in) and
// the iframe goes to a 0×0 host. That host still lives OUTSIDE
// #hs-mc-messages for the same reason the dock does: chat full-repaints on
// every batch, and an iframe inside the repaint zone dies mid-track.
//
// Which is only possible because spotify accepts a play command with no user
// gesture inside the frame — probed live, see the provider table below.
// Per-provider postMessage contracts. Every one of these was verified live by
// READ-BACK where the provider allows it (set the value, ask for it again) —
// the same rule the chat-mode writes follow: never claim success because a
// message didn't throw. `volume: false` is spotify telling the truth — its
// embed has no volume control and no command that sets one.
const _AUDIO_PROVIDERS = [
  {
    id: 'youtube',
    test: /youtu\.be\/|youtube\.com\/(watch\?v=|shorts\/)/i,
    // read at the message, not at load: whether this is the panel is declared in a later part of the bundle
    get origin() {
      return ytFrame('', {}).origin
    },
    video: true,
    volume: true,
    frameUrl: (u) => {
      const id = sanitizeEmbedId((String(u).match(/(?:youtu\.be\/|v=|shorts\/)([\w-]{11})/) || [])[1] || '')
      return id
        ? ytFrame(id, { autoplay: true, params: 'enablejsapi=1&modestbranding=1&playsinline=1&rel=0&autoplay=1' }).src
        : ''
    },
    // youtube answers nothing until it's been told someone is listening; the
    // handshake is what turns onReady on, and commands before it are dropped.
    hello: { event: 'listening', id: 1, channel: 'widget' },
    ready: (d) => d?.event === 'onReady' || d?.event === 'initialDelivery',
    json: true,
    play: { event: 'command', func: 'playVideo', args: [] },
    pause: { event: 'command', func: 'pauseVideo', args: [] },
    setVolume: (v) => ({ event: 'command', func: 'setVolume', args: [Math.round(v * 100)] }),
  },
  {
    id: 'vimeo',
    test: /vimeo\.com\/\d/i,
    origin: 'https://player.vimeo.com',
    video: true,
    volume: true,
    frameUrl: (u) => {
      const id = sanitizeEmbedId((String(u).match(/vimeo\.com\/(\d+)/) || [])[1] || '')
      return id ? `https://player.vimeo.com/video/${id}?autoplay=1` : ''
    },
    ready: (d) => d?.event === 'ready',
    play: { method: 'play' },
    pause: { method: 'pause' },
    setVolume: (v) => ({ method: 'setVolume', value: v }),
  },
  {
    id: 'streamable',
    test: /streamable\.com\/\w/i,
    origin: 'https://streamable.com',
    video: true,
    volume: true,
    frameUrl: (u) => {
      const id = sanitizeEmbedId((String(u).match(/streamable\.com\/(?:e\/)?(\w+)/) || [])[1] || '')
      return id ? `https://streamable.com/e/${id}?autoplay=1` : ''
    },
    // streamable speaks the generic player.js protocol, so every message
    // carries its context stamp and volume is 0-100.
    json: true,
    stamp: { context: 'player.js', version: '0.0.11' },
    ready: (d) => d?.context === 'player.js' && d?.event === 'ready',
    play: { method: 'play' },
    pause: { method: 'pause' },
    setVolume: (v) => ({ method: 'setVolume', value: Math.round(v * 100) }),
  },
  {
    id: 'spotify',
    test: /open\.spotify\.com/i,
    origin: 'https://open.spotify.com',
    volume: false,
    frameUrl: (u) => {
      const m = String(u).split('spotify.com/')[1] || ''
      const [kind, rawId] = m.split('/')
      const id = sanitizeEmbedId((rawId || '').split('?')[0])
      const k = (kind || '').replace(/[^a-z]/g, '')
      return k && id ? `https://open.spotify.com/embed/${k}/${id}` : ''
    },
    ready: (d) => d?.type === 'ready',
    play: { command: 'play' },
    pause: { command: 'pause' },
  },
  {
    id: 'soundcloud',
    test: /soundcloud\.com/i,
    origin: 'https://w.soundcloud.com',
    volume: true,
    frameUrl: (u) => {
      const safe = safeUrl(u)
      return safe ? `https://w.soundcloud.com/player/?url=${encodeURIComponent(safe)}` : ''
    },
    ready: (d) => d?.method === 'ready',
    play: { method: 'play' },
    pause: { method: 'pause' },
    setVolume: (v) => ({ method: 'setVolume', value: Math.round(v * 100) }),
  },
]

function _audioProviderFor(url) {
  return _AUDIO_PROVIDERS.find((p) => p.test.test(url || '')) || null
}

// One volume for every embed HeatSync drives, remembered across tracks and
// sessions. Providers that can't take a volume (spotify) simply never ask for
// it — the value is still the truth for the ones that can.
let _embedVolume = 0.5
try {
  chrome.storage.local.get('hs_embed_volume', (v) => {
    void chrome.runtime.lastError
    const n = Number(v?.hs_embed_volume)
    if (Number.isFinite(n) && n >= 0 && n <= 1) _embedVolume = n
  })
} catch (_) {}

function embedVolume() {
  return _embedVolume
}

function setEmbedVolume(v) {
  const n = Math.min(1, Math.max(0, Number(v) || 0))
  _embedVolume = n
  try {
    chrome.storage.local.set({ hs_embed_volume: n }, () => void chrome.runtime.lastError)
  } catch (_) {}
  const setVol = _hsAudio?.provider?.setVolume
  if (setVol && _hsAudio.ready) _hsAudioSend(setVol(n))
  return n
}

// { url, provider, frame, ready, playing } — module state, never DOM state:
// the row carrying the ▸/❚❚ is destroyed and rebuilt on every repaint, so the
// glyph has to be re-derived (see markNowPlaying) rather than remembered.
let _hsAudio = null

function _hsAudioSend(msg) {
  const p = _hsAudio?.provider
  if (!p || !_hsAudio.frame?.contentWindow) return
  // youtube and player.js want a JSON string; the rest take either. The stamp
  // is player.js's required envelope, merged in rather than repeated per verb.
  const body = p.stamp ? Object.assign({}, p.stamp, msg) : msg
  try {
    _hsAudio.frame.contentWindow.postMessage(p.json ? JSON.stringify(body) : body, p.origin)
  } catch (_) {}
}

// The transport: pause + volume, on whichever surface is actually visible —
// the player for video, the card itself for audio (whose iframe is hidden and
// has nothing to hang controls off). One builder, two homes.
// A provider that can't take a volume gets a disabled slider saying so, rather
// than a live-looking control that does nothing.
function _hsTransportEl(provider) {
  const bar = document.createElement('div')
  bar.className = 'hs-mc-transport'
  // Video only: ← back (shrink to the card) when filled, ⤢ (fill chat) when not.
  // Lives in the transport — the bottom bar is the one strip nothing overlays.
  if (provider.video) {
    const fill = document.createElement('button')
    fill.type = 'button'
    fill.className = 'hs-mc-transport-fill'
    bar.appendChild(fill)
  }
  // Video: one click to the real site. An embed inside another site's page
  // cannot see the viewer's sign-in on the video host, so a bot-check wall
  // there never clears — this is the way out.
  if (provider.video) {
    const out = document.createElement('a')
    out.className = 'hs-mc-transport-toggle hs-mc-transport-out'
    out.textContent = '↗︎'
    out.title = t('mc_feed_open_new_tab')
    out.target = '_blank'
    out.rel = 'noopener'
    out.addEventListener('click', () => {
      const u = safeUrl(_hsAudio?.url || '')
      if (u) out.href = u
    })
    out.addEventListener('pointerdown', () => {
      const u = safeUrl(_hsAudio?.url || '')
      if (u) out.href = u
    })
    bar.appendChild(out)
  }
  if (provider.video) {
    const re = document.createElement('button')
    re.type = 'button'
    re.className = 'hs-mc-transport-toggle hs-mc-transport-reload'
    re.textContent = '↻'
    re.title = t('mc_feed_reload_player')
    re.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      _hsPlayerReload()
    })
    bar.appendChild(re)
  }
  const pause = document.createElement('button')
  pause.type = 'button'
  pause.className = 'hs-mc-transport-toggle'
  pause.textContent = '||'
  pause.title = t('mc_feed_pause')
  bar.appendChild(pause)
  // No slider at all for a provider that can't take one. A greyed-out control
  // is still a control the eye has to read and dismiss; spotify's embed simply
  // has no volume, and the honest UI for that is nothing, not a dead widget.
  if (provider.volume) {
    const vol = document.createElement('input')
    vol.type = 'range'
    vol.className = 'hs-mc-transport-vol'
    vol.min = '0'
    vol.max = '100'
    vol.step = '1'
    vol.value = String(Math.round(embedVolume() * 100))
    vol.title = t('mc_feed_volume')
    vol.addEventListener('input', () => setEmbedVolume(Number(vol.value) / 100))
    bar.appendChild(vol)
  }
  // Video only: the way to end it. A player outlives its row, so it needs its own off switch.
  if (provider.video) {
    const x = hsXButton('hs-mc-transport-close', t('mc_feed_close_player'), (e) => {
      e.preventDefault()
      e.stopPropagation()
      _hsAudioStop()
    })
    bar.appendChild(x)
  }
  // The card underneath is one big play/pause target — a drag on the slider
  // must not read as a press on the card.
  for (const ev of ['click', 'pointerdown', 'mousedown']) {
    bar.addEventListener(ev, (e) => e.stopPropagation())
  }
  pause.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (_hsAudio) chatEmbedToggle(_hsAudio.url)
  })
  return bar
}

function markNowPlaying(root) {
  if (!root?.querySelectorAll) return
  for (const el of root.querySelectorAll('.hs-mc-media.hs-mc-playable')) {
    const url = el.dataset.resolveUrl || (el.tagName === 'A' ? el.href : '')
    const on = !!_hsAudio && _hsAudio.playing && url === _hsAudio.url
    el.classList.toggle('hs-playing', on)
    // Audio's transport rides the card. It has to be re-attached rather than
    // remembered: this row was just rebuilt from scratch.
    const existing = el.querySelector(':scope > .hs-mc-transport')
    if (on && !_hsAudio.provider.video) {
      if (!existing) el.appendChild(_hsTransportEl(_hsAudio.provider))
    } else if (existing) {
      existing.remove()
    }
  }
}

function _hsAudioStop() {
  if (!_hsAudio) return
  cleanup.clearTimeout(_hsAudio.idleTimer)
  _hsAudioSend(_hsAudio.provider.pause)
  try {
    _hsAudio.ro?.disconnect()
    _hsAudio.mo?.disconnect()
  } catch (_) {}
  _hsAudio.frame?.remove()
  _hsAudio.host?.remove()
  _hsAudio = null
  document.getElementById('hs-mc-messages')?.classList.remove('hs-mc-filled')
  hsTakeoverSync()
  document.getElementById('hs-mc-audio-host')?.remove()
  markNowPlaying(document)
}

// Park the live player exactly over its card. The player is a child of the
// SCROLLER, never of a row: rows are rebuilt on every batch and would take the
// iframe down with them, but a scroller child in content coordinates scrolls
// with the chat natively — no per-frame javascript, so it can't lag behind or
// judder. Only real layout changes move it, which is what the observer is for.
function _hsPlacePlayer() {
  const a = _hsAudio
  if (!a?.host) return
  const scroller = document.getElementById('hs-mc-messages')
  // Filled: the player IS the chat pane. Pinned to the visible window of the
  // scroller (scrollTop, not 0) and the scroller is locked so it stays there.
  const filled = !!(a.fill && a.provider.video && scroller)
  a.host.classList.toggle('hs-fill', filled)
  const fillBtn = a.host.querySelector('.hs-mc-transport-fill')
  if (fillBtn) {
    fillBtn.textContent = filled ? t('mc_feed_back') : '⤢'
    fillBtn.title = filled ? t('mc_feed_back_to_chat') : t('mc_feed_fill_chat')
  }
  scroller?.classList.toggle('hs-mc-filled', filled)
  hsTakeoverSync()
  if (filled) {
    a.host.style.top = `${scroller.scrollTop}px`
    a.host.style.left = '0px'
    a.host.style.width = `${scroller.clientWidth}px`
    a.host.style.height = `${scroller.clientHeight}px`
    return
  }
  if (!a.card) return
  if (scroller && !a.card.isConnected) {
    // The row was re-rendered: same video, new element. Follow it, so the
    // parked player never hangs where the old card used to be.
    for (const c of scroller.querySelectorAll('.hs-mc-media.hs-mc-playable')) {
      if ((c.dataset.resolveUrl || (c.tagName === 'A' ? c.href : '')) === a.url) {
        a.card = c
        break
      }
    }
  }
  if (!scroller) return
  a.pinned = !a.card.isConnected
  if (a.pinned) {
    // The anchor row aged out of the DOM cap, or another tab is showing. A
    // player you started keeps playing until you close it (✕ on its transport),
    // so it pins to the bottom of the visible window instead of dying with the
    // row. It re-parks over its card the moment a row for the same url is back.
    const w = Math.max(80, Math.min(240, scroller.clientWidth))
    const h = Math.round((w * 9) / 16)
    a.host.style.top = `${Math.max(0, scroller.scrollTop + scroller.clientHeight - h)}px`
    a.host.style.left = `${Math.max(0, scroller.clientWidth - w)}px`
    a.host.style.width = `${w}px`
    a.host.style.height = `${h}px`
    return
  }
  const cr = a.card.getBoundingClientRect()
  const sr = scroller.getBoundingClientRect()
  const width = Math.max(80, Math.round(cr.width))
  a.host.style.top = `${Math.round(cr.top - sr.top + scroller.scrollTop)}px`
  a.host.style.left = `${Math.round(cr.left - sr.left)}px`
  a.host.style.width = `${width}px`
  a.host.style.height = a.provider.video ? `${Math.round((width * 9) / 16)}px` : `${Math.round(cr.height)}px`
}

// Toggle playback for a card, in place. Returns false when the url isn't one
// we can drive, so the caller can fall back to the dock.
function chatEmbedToggle(url, card) {
  const provider = _audioProviderFor(url)
  if (!provider) return false
  if (_hsAudio && _hsAudio.url === url) {
    _hsAudio.playing = !_hsAudio.playing
    _hsAudioSend(_hsAudio.playing ? provider.play : provider.pause)
    // A paused frame is kept so resume is instant, but not forever — this runs
    // on passively-cooled hardware and an idle provider iframe still costs.
    cleanup.clearTimeout(_hsAudio.idleTimer)
    if (!_hsAudio.playing) {
      _hsAudio.idleTimer = cleanup.setTimeout(() => {
        if (_hsAudio && !_hsAudio.playing) _hsAudioStop()
      }, 90000)
    }
    markNowPlaying(document)
    return true
  }
  const src = provider.frameUrl(url)
  if (!src) return false
  _hsAudioStop()
  // Video mounts over its own card inside the scroller; audio has nothing to
  // look at, so it goes to a 0×0 host on the overlay and just plays.
  const parent = provider.video ? document.getElementById('hs-mc-messages') : document.getElementById('hs-mc-overlay')
  if (!parent) return false
  const host = document.createElement('div')
  host.id = provider.video ? 'hs-mc-embed-player' : 'hs-mc-audio-host'
  if (!provider.video) host.setAttribute('aria-hidden', 'true')
  const frame = document.createElement('iframe')
  frame.src = src
  frame.setAttribute('sandbox', EMBED_SANDBOX)
  frame.setAttribute('allow', 'autoplay; encrypted-media; fullscreen; picture-in-picture')
  host.appendChild(frame)
  if (provider.video) {
    host.appendChild(_hsTransportEl(provider))
  }
  parent.appendChild(host)
  _hsAudio = {
    url,
    provider,
    frame,
    host,
    card: provider.video ? card || null : null,
    ready: false,
    playing: true,
    fill: !!provider.video,
    loadedAt: Date.now(),
  }
  if (provider.video) {
    _hsPlacePlayer()
    // Layout, not scroll: the player and its card scroll together for free, so
    // the only thing that can separate them is the chat relaying out.
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => _hsPlacePlayer())
      try {
        ro.observe(parent)
        if (card) ro.observe(card)
      } catch (e) {
        // A throw here means the docked player never repositions again — it
        // sits wherever it happened to mount and drifts away from the card.
        swallow(e, 'feed-player-observe')
      }
      _hsAudio.ro = ro
      cleanup.trackObserver(ro)
    }
    // Rows re-render without resizing anything the observer above watches; a
    // parked player must still follow its card. One check per frame, and only
    // while parked (filled players ignore the card).
    if (typeof MutationObserver !== 'undefined') {
      let queued = false
      const mo = new MutationObserver(() => {
        if (queued || !_hsAudio || _hsAudio.fill) return
        queued = true
        requestAnimationFrame(() => {
          queued = false
          if (_hsAudio && !_hsAudio.fill) _hsPlacePlayer()
        })
      })
      mo.observe(parent, { childList: true })
      _hsAudio.mo = mo
      cleanup.trackObserver(mo)
    }
  }
  // youtube is the one provider that stays silent until greeted, and the greet
  // only lands once its player script is up — so knock until it answers rather
  // than guessing a delay. Capped: a frame that never replies isn't going to.
  if (provider.hello) {
    let knocks = 0
    const t = cleanup.setInterval(() => {
      if (!_hsAudio || _hsAudio.url !== url || _hsAudio.ready || ++knocks > 20) {
        cleanup.clearInterval(t)
        return
      }
      _hsAudioSend(provider.hello)
    }, 400)
  }
  markNowPlaying(document)
  return true
}

// Providers announce themselves when the frame is ready; commands sent before
// that are dropped on the floor, so play waits for the announcement.
window.addEventListener(
  'message',
  (e) => {
    if (!_hsAudio || e.source !== _hsAudio.frame?.contentWindow) return
    if (e.origin !== _hsAudio.provider.origin) return
    let data = e.data
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data)
      } catch (_) {
        return
      }
    }
    if (_hsAudio.ready || !_hsAudio.provider.ready(data)) return
    _hsAudio.ready = true
    if (_hsAudio.provider.video) _hsPlacePlayer()
    const setVol = _hsAudio.provider.setVolume
    if (setVol) _hsAudioSend(setVol(embedVolume()))
    if (_hsAudio.playing) _hsAudioSend(_hsAudio.provider.play)
  },
  { signal: mcSignal },
)

// Remount the playing video from scratch. After a sign-in detour the old frame
// still shows the bot wall; a fresh load picks the login up.
function _hsPlayerReload() {
  const a = _hsAudio
  if (!a?.provider.video) return
  const { url, card, fill } = a
  _hsAudioStop()
  if (chatEmbedToggle(url, card) && _hsAudio) {
    _hsAudio.fill = fill
    _hsPlacePlayer()
  }
}

// Leaving the window soon after a video loads and coming back reads as "went to
// sign in": reload once so it picks the login up (the site player does the
// same). visibilitychange only — clicking inside the frame blurs the window too.
const _HS_SIGNIN_DETOUR_MS = 3 * 60_000
let _hsSignInDetour = false
document.addEventListener(
  'visibilitychange',
  () => {
    if (document.hidden) {
      if (_hsAudio?.provider.video && Date.now() - _hsAudio.loadedAt < _HS_SIGNIN_DETOUR_MS) _hsSignInDetour = true
      return
    }
    if (!_hsSignInDetour) return
    _hsSignInDetour = false
    _hsPlayerReload()
  },
  { signal: mcSignal },
)

function _hsSetFill(on) {
  if (!_hsAudio?.provider.video) return
  // Going back keeps playing: you went back to read chat while you listen.
  _hsAudio.fill = on
  _hsPlacePlayer()
}

// A programmatic autoscroll (new message) moves scrollTop under the locked
// scroller; follow it so the filled player stays on the visible window.
// Scroll doesn't bubble, so one capture listener covers every mount.
document.addEventListener(
  'scroll',
  (e) => {
    if ((_hsAudio?.fill || _hsAudio?.pinned) && e.target?.id === 'hs-mc-messages') _hsPlacePlayer()
  },
  { signal: mcSignal, capture: true, passive: true },
)

document.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && _hsAudio?.fill) _hsSetFill(false)
  },
  { signal: mcSignal },
)

function _hsPlayerDockClose() {
  document.getElementById('hs-mc-player-dock')?.remove()
}

function _hsPlayerDockOpen(url, label) {
  const html = hsChannelPlayerHtml(url) || parseFeedEmbed(url)
  if (!html) return false
  _hsPlayerDockClose()
  const overlay = document.getElementById('hs-mc-overlay')
  if (!overlay) return false
  const dock = document.createElement('div')
  dock.id = 'hs-mc-player-dock'
  const safeu = safeUrl(url)
  dock.insertAdjacentHTML(
    'afterbegin',
    `<div class="hs-mc-player-dock-bar">` +
      `<span class="hs-mc-player-dock-title">${escapeHtml(String(label || '').slice(0, 60))}</span>` +
      (safeu
        ? `<a class="hs-mc-player-dock-out" href="${attr(safeu)}" target="_blank" rel="noopener" title="${escapeHtml(t('mc_feed_open_new_tab_short'))}">↗︎</a>`
        : '') +
      hsXButtonHtml(
        'hs-mc-player-close',
        escapeHtml(t('mc_feed_close_player')),
        `title="${escapeHtml(t('mc_feed_close_player'))}"`,
      ) +
      `</div>${html}`,
  )
  overlay.appendChild(dock)
  return true
}

document.addEventListener(
  'click',
  (e) => {
    if (e.target?.closest?.('.hs-mc-player-close')) {
      e.preventDefault()
      e.stopPropagation()
      _hsPlayerDockClose()
      return
    }
    if (e.target?.closest?.('.hs-mc-transport-fill')) {
      e.preventDefault()
      e.stopPropagation()
      _hsSetFill(!_hsAudio?.fill)
      return
    }
    // Modified clicks keep native browser behaviour (new tab / window).
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return
    const wrap = e.target?.closest?.('.hs-mc-media.hs-mc-playable')
    if (!wrap) return
    const url = wrap.dataset.resolveUrl || (wrap.tagName === 'A' ? wrap.href : '')
    if (!url || !chatUrlPlayable(url)) return
    // ENTIRE card plays — meta strip included (a 90%-meta compact card whose
    // meta linked out instead of playing read as "play is broken").
    // Everything we can drive plays in place — the card IS the player. The
    // dock is only the fallback for providers with no control protocol at all
    // (twitch clips, tiktok: both stayed silent to every probe).
    // a channel or kick clip card is its own player: the provider table's tests read the whole link, query included
    if (!hsOwnPlayerCard(url) && chatEmbedToggle(url, wrap)) {
      e.preventDefault()
      e.stopPropagation()
      return
    }
    const label = wrap.querySelector('.hs-feed-embed-rich-title')?.textContent || wrap.dataset.resolvePlatform || url
    if (_hsPlayerDockOpen(url, label)) {
      e.preventDefault()
      e.stopPropagation()
    }
  },
  { signal: mcSignal, capture: true },
)

// Real mice fire mousedown-phase openers and anchor defaults before the click
// handler settles — kill the default at pointerdown too so a playable card can
// never navigate on a plain left press. (Modified clicks bail above; browsers
// open ctrl-tabs from click default, which we don't touch here.)
document.addEventListener(
  'pointerdown',
  (e) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return
    const wrap = e.target?.closest?.('.hs-mc-media.hs-mc-playable')
    if (wrap) e.preventDefault()
  },
  { signal: mcSignal, capture: true },
)
