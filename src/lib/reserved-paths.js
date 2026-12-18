// Single source of truth for "this URL path segment is never a channel."
//
// Before this file, the same idea existed as a dozen divergent, hand-drifted
// copies: src/multichat/main.js (NON_CHANNEL_PATHS, KICK_RESERVED_PATHS, and
// a third kick nav-capture `reserved` set), src/content/content.js
// (TWITCH_EXCLUDED_PATHS plus four more inline excluded/kickExcluded
// literals), src/content/heatsync-button.js (twitch+kick literals),
// src/content/early-layout.js (twitch+kick literals), background.js
// (BG_NON_CHANNEL_PATHS plus a `skip` set in get_watching_channels), and
// src/content/popup.js (twitch+kick literals). Divergence let real garbage slugs
// (kick.com/video/<id>, 'moderator', 'videos') get treated as channel names —
// persisted into joined_extra_channels, IRC-joined, given ghost tabs. This is
// the union of every one of those copies plus the platform-reserved paths
// none of them had (video, following, u, moderator, videos, login, p, search
// were each missing from at least one copy).
//
// One list for every platform on purpose: a kick-only reserved word being
// also rejected on twitch (or vice versa) costs nothing — none of these are
// real channel names on either platform — and a single shared Set is the only
// way nine copies don't drift back apart. Callers lowercase before `.has()`.
export const RESERVED_PATHS = new Set([
  'about',
  'accessibility',
  'activate',
  'admin',
  'agency',
  'agent',
  'api',
  'auth',
  'authorize',
  'bits',
  'blog',
  'broadcast',
  'browse',
  'bug',
  'careers',
  'categories',
  'category',
  'checkout',
  'clip',
  'clips',
  'collections',
  'community',
  'company',
  'contact',
  'dashboard',
  'directory',
  'dmca',
  'downloads',
  'drops',
  'embed',
  'feedback',
  'following',
  'friends',
  'games',
  'help',
  'inventory',
  'jobs',
  'kickbot',
  'leaderboards',
  'login',
  'logout',
  'messages',
  'moderation',
  'moderator',
  'notifications',
  'oauth',
  'oauth2',
  'p',
  'partner',
  'partners',
  'password',
  'popout',
  'press',
  'prime',
  'privacy',
  'products',
  'profile',
  'redeem',
  'referrals',
  'responsible-disclosure',
  'rules',
  'schedule',
  'search',
  'settings',
  'signup',
  'store',
  'subs',
  'subscriptions',
  'support',
  'team',
  'teams',
  'terms',
  'turbo',
  'turbo-faq',
  'u',
  'vault',
  'verify',
  'video',
  'videos',
  'vip',
  'vods',
  'wallet',
])

// Kick's own chat window, the url our popout button opens: the one url kick serves that is all chat
// (/embed/<slug>/chat and /<slug>/chatroom answer 404 and error JSON, checked 12-18). One rule for
// every file that asks "is this window all chat": main.js (the fill-window layout), isKickChannelRoute
// below, and early-layout.js (which runs before the lib bundle exists and carries a literal copy of this
// pattern; tests/kick-popout-is-one-rule.test.js fails if the two drift).
export const KICK_POPOUT_PATH = /^\/popout\/([a-zA-Z0-9_-]+)\/chat\/?$/
export function isKickPopout(pathname) {
  const m = KICK_POPOUT_PATH.exec(String(pathname || ''))
  return !!m && !RESERVED_PATHS.has(m[1].toLowerCase())
}

// Kick routes the overlay may mount on: a channel (/<slug>) or the popout chat window (/popout/<slug>/chat).
// An allowlist, not "anything not reserved": oauth, settings, browse, the home
// page and every future non-channel route fail closed.
export function isKickChannelRoute(pathname) {
  const p = String(pathname || '')
  if (KICK_POPOUT_PATH.test(p)) return isKickPopout(p)
  const ch = p.match(/^\/([a-zA-Z0-9_-]+)\/?$/)
  return !!ch && !RESERVED_PATHS.has(ch[1].toLowerCase())
}

// What a kick url is, to the same ends as twitchPageKind: 'channel' is a page the overlay mounts on
// (isKickChannelRoute); a past broadcast (/<slug>/videos/<id>, /video/<id>) and a clip (/<slug>/clips/<id>,
// /clips/<id>) have no live room, whatever a soft nav left in the address; anything else is 'other'.
// A hard load of a vod or a clip has no overlay at all; this is what a soft nav onto one agrees with.
const KICK_VOD_PATH = /^\/(?:[a-zA-Z0-9_-]+\/videos|video)\/[a-zA-Z0-9-]+\/?$/
const KICK_CLIP_PATH = /^\/(?:[a-zA-Z0-9_-]+\/)?clips\/[a-zA-Z0-9_-]+\/?$/
export function kickPageKind(pathname) {
  const p = String(pathname || '')
  if (KICK_VOD_PATH.test(p)) return 'vod'
  if (KICK_CLIP_PATH.test(p)) return 'clip'
  return isKickChannelRoute(p) ? 'channel' : 'other'
}

// What a twitch url is: a channel page (its live chat), a past broadcast
// (/videos/<id>), a clip, or anything else. Every caller that used to guess a
// channel from the first path segment asks this instead, so "videos" can never
// be read as a channel name (the pane booted a saved tab's live lines over a
// VOD's replay chat). `popout|embed/<ch>/chat` is a channel; a sub-page of a
// channel (/<ch>/videos, /<ch>/about) is still that channel.
const VOD_PATH = /^\/videos\/(\d{1,15})\/?$/
const CLIP_PATH = /^\/[a-zA-Z0-9_-]+\/clip\/[a-zA-Z0-9_-]+\/?$/
const CHANNEL_PATH = /^\/(?:(?:popout|embed)\/)?([a-zA-Z0-9_-]+)/
export function twitchVodId(pathname) {
  const m = VOD_PATH.exec(String(pathname || ''))
  return m ? m[1] : ''
}
export function twitchPageKind(pathname, hostname = '') {
  const p = String(pathname || '')
  if (String(hostname).toLowerCase() === 'clips.twitch.tv') return 'clip'
  if (VOD_PATH.test(p)) return 'vod'
  if (CLIP_PATH.test(p)) return 'clip'
  const m = CHANNEL_PATH.exec(p)
  return m && !RESERVED_PATHS.has(m[1].toLowerCase()) ? 'channel' : 'other'
}
