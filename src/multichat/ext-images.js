// External images — which image and video links draw as pictures in chat and in the feed.
//
// The setting (`hs_ext_images`, in the chat messages section, under the inline media switch):
//   off      no link turns into a picture; every one stays a link
//   trusted  only the well-known hosts below (the site's own list: imgur, discord, giphy, reddit...);
//            any other host's link stays a link
//   all      any link. A picture from a host that is not the extension's own goes through
//            heatsync.org's proxy (hsProxyImg), so that host never sees you; a video plays from
//            its own host, as before. This is how the extension always behaved, so it is the
//            default; the site's default is `trusted`.
// Only direct image and video links are held to it, as on the site (embed-parser.js
// extImagesMode); a rich card (a tweet, a clip, a youtube thumbnail) is its own provider's.
// The list is a twin of the site's client/utils/trusted-image-hosts.js: tests/ext-images.test.js
// holds the two together.

const HS_TRUSTED_IMG_HOSTS = new Set([
  // our own uploads — first-party
  'heatsync.org',
  'www.heatsync.org',
  // imgur
  'i.imgur.com',
  'imgur.com',
  // catbox
  'files.catbox.moe',
  'litter.catbox.moe',
  // discord cdn
  'cdn.discordapp.com',
  'media.discordapp.net',
  // reddit
  'i.redd.it',
  'preview.redd.it',
  'external-preview.redd.it',
  // twitter / x
  'pbs.twimg.com',
  'abs.twimg.com',
  'video.twimg.com',
  // youtube thumbs
  'i.ytimg.com',
  'img.youtube.com',
  // youtube channel + chatter avatars (authorPhoto, channel snippet)
  'yt3.ggpht.com',
  'yt4.ggpht.com',
  'yt3.googleusercontent.com',
  // giphy
  'media.giphy.com',
  'media0.giphy.com',
  'media1.giphy.com',
  'media2.giphy.com',
  'media3.giphy.com',
  'media4.giphy.com',
  'i.giphy.com',
  // tenor
  'media.tenor.com',
  'media1.tenor.com',
  'c.tenor.com',
  // image hosts
  'i.postimg.cc',
  'postimg.cc',
  'i.ibb.co',
  'ibb.co',
  'image.prntscr.com',
  'prnt.sc',
  // 4chan
  'i.4cdn.org',
  's.4cdn.org',
  // misc imageboards
  'pomf2.lain.la',
  'a.pomf.cat',
])

/** @returns {'off'|'trusted'|'all'} */
function extImagesMode() {
  const v = typeof getSetting === 'function' ? getSetting('hs_ext_images') : 'all'
  return v === 'off' || v === 'trusted' ? v : 'all'
}

/** May this direct image or video link draw as a picture right now? */
function extMediaAllowed(url) {
  const mode = extImagesMode()
  if (mode === 'all') return true
  if (mode === 'off') return false
  try {
    const u = new URL(url)
    return (u.protocol === 'https:' || u.protocol === 'http:') && HS_TRUSTED_IMG_HOSTS.has(u.hostname.toLowerCase())
  } catch {
    return false
  }
}
