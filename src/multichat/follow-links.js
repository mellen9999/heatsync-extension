// follow-links.js — "follow on twitch", "follow on kick", "subscribe on youtube": a plain link to the streamer's
// own page on that platform, where the person follows or subscribes themselves. No follow api, no new permission,
// nothing sent to heatsync. Shown only for a platform the streamer actually has.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES) — top-level
// declarations are shared globals. Every login, slug and id is checked against the platform's own shape and
// encoded before it touches a url; a value that fails is no link at all, never a link built from raw text.

const FOLLOW_LINK_LABEL = {
  twitch: 'content_card_follow_twitch',
  kick: 'content_card_follow_kick',
  youtube: 'content_card_subscribe_youtube',
}
const FOLLOW_LINK_TWITCH = /^[a-z0-9_]{1,25}$/i
const FOLLOW_LINK_KICK = /^[a-z0-9][a-z0-9_-]{0,59}$/i
const FOLLOW_LINK_YT_ID = /^UC[\w-]{22}$/
const FOLLOW_LINK_YT_HANDLE = /^[\p{L}\p{N}._-]{1,60}$/u
// a youtube address a kick profile lists: only the two forms that name a channel, read back into their parts
const FOLLOW_LINK_YT_ADDRESS = /^https:\/\/(?:www\.)?youtube\.com\/(?:@([^/?#]+)|channel\/(UC[\w-]{22}))\/?$/i
const FOLLOW_LINK_YT_SUB = '?sub_confirmation=1' // youtube opens its own subscribe confirm on the channel
const FOLLOW_SEEN_MAX = 50

/** the streamer's own page for one platform, or '' when the name is not a name that platform has */
function followLinkUrl(platform, who) {
  const v = typeof who === 'string' ? who.trim() : ''
  if (!v) return ''
  if (platform === 'twitch') return FOLLOW_LINK_TWITCH.test(v) ? `https://www.twitch.tv/${v.toLowerCase()}` : ''
  if (platform === 'kick') return FOLLOW_LINK_KICK.test(v) ? `https://kick.com/${v.toLowerCase()}` : ''
  if (platform !== 'youtube') return ''
  if (FOLLOW_LINK_YT_ID.test(v)) return `https://www.youtube.com/channel/${v}${FOLLOW_LINK_YT_SUB}`
  const handle = v.replace(/^@/, '')
  return FOLLOW_LINK_YT_HANDLE.test(handle)
    ? `https://www.youtube.com/@${encodeURIComponent(handle)}${FOLLOW_LINK_YT_SUB}`
    : ''
}

/** a youtube address a profile lists (a kick profile's socials) → the channel's page, or '' */
function followLinkYoutubeAddress(address) {
  const m = FOLLOW_LINK_YT_ADDRESS.exec(typeof address === 'string' ? address.trim() : '')
  if (!m) return ''
  try {
    return followLinkUrl('youtube', m[2] || decodeURIComponent(m[1]))
  } catch (_) {
    return ''
  }
}

/**
 * The links a person's card offers: one per platform the card names a channel for, in the card's own order (twitch,
 * kick, youtube): what the profile carries, and the name the card was opened on when it is a twitch or kick name
 * (a chatter is on that platform). A card with no profile still has the second.
 * @param {object|null} profile the card's profile payload
 * @param {{platform?: string|null, username?: string}} [own] the name the card was opened on
 * @returns {{platform: string, url: string, label: string}[]}
 */
function followLinksOf(profile, own) {
  const p = profile && !profile.error ? profile : {}
  const id = p.display_identity || {}
  const opened = (platform) => (own?.platform === platform ? own?.username || '' : '')
  const found = {
    twitch: followLinkUrl('twitch', id.twitch || p.twitch_username || opened('twitch')),
    kick: followLinkUrl('kick', id.kick || p.kick_username || opened('kick')),
    youtube:
      followLinkUrl('youtube', p.youtube_channel_id) ||
      followLinkUrl('youtube', id.youtube || p.youtube_username) ||
      followLinkYoutubeAddress(p._kick_socials?.youtube),
  }
  return Object.keys(FOLLOW_LINK_LABEL)
    .filter((k) => found[k])
    .map((k) => ({ platform: k, url: found[k], label: t(FOLLOW_LINK_LABEL[k]) }))
}

/** the one link for a room you chat in (twitch channel / kick slug), or null */
function followLinkForRoom(platform, channel) {
  const key = String(channel || '').replace(/^#/, '')
  const url = followLinkUrl(platform, key)
  return url ? { platform, url, label: t(FOLLOW_LINK_LABEL[platform]) } : null
}

/** a real link (a normal anchor, opened in a new tab with no handle back to this page) */
function followLinkEl(link, className) {
  const a = document.createElement('a')
  a.className = className
  a.href = link.url
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  a.dataset.hsFollowLink = link.platform
  a.textContent = link.label
  return a
}

// kick refused a line for a followers-only room: which room, by the id of the line, so the failed-send toast and
// row name the page to follow on without parsing kick's words
const followersRefused = new Map() // sendId -> kick slug

function followersRefusedNote(sendId, slug) {
  if (!sendId || !followLinkForRoom('kick', slug)) return
  followersRefused.delete(sendId)
  followersRefused.set(sendId, slug)
  if (followersRefused.size > FOLLOW_SEEN_MAX) followersRefused.delete(followersRefused.keys().next().value)
}

/** the follow link of a failed send that kick refused for followers-only, or null */
function followLinkOfSend(sendId) {
  const slug = followersRefused.get(sendId)
  return slug ? followLinkForRoom('kick', slug) : null
}
