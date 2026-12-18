// feed-share — copy a feed post's link, and share it where this page has a share sheet. Same rule as
// heatsync.org's share-post.js (client/utils/share-post.js):
//   · the link is the post's own thread page on the site, built from the post id alone — never the
//     address bar of the twitch / kick / youtube page the panel sits in
//   · "share" shows only where the browser says a sheet takes that link; a sheet the person closed
//     does nothing at all (no copy, no toast); a sheet that really fails copies the link instead
//   · a clipboard that refuses says so in red (mcCopyToClipboard, the one copy path of the menus),
//     never a green "copied"
//   · neither row on a removed post
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).

const FEED_POST_ID_RE = /^[0-9a-z]{1,12}$/i

/** the post's own page: site origin + /thread/ + the id without its storage zeros (00002m → 2m); null for no real id */
function feedPostLink(id) {
  if (typeof id !== 'string' || !FEED_POST_ID_RE.test(id)) return null
  return `${HS_CL_PUBLIC_ORIGIN}/thread/${id.replace(/^0+/, '') || '0'}`
}

/** a post a link can point at: a real id, and not one that has been removed */
function feedLinkable(m) {
  return !!(m && !m.removed && !m.deleted_at && feedPostLink(m.base36_id))
}

/** does this page have a share sheet that takes the link */
function feedHasShareSheet(url) {
  return (
    typeof navigator !== 'undefined' && typeof navigator.share === 'function' && navigator.canShare?.({ url }) === true
  )
}

function feedCopyLink(id, copy = mcCopyToClipboard) {
  const url = feedPostLink(id)
  return url ? copy(url, t('mc_input_url_copied')) : false
}

/** the sheet; closed by the person = nothing, a real failure = the link copied. 'shared' | 'cancelled' | 'copied' | 'blocked' */
async function feedSharePost(id, copy = mcCopyToClipboard) {
  const url = feedPostLink(id)
  if (!url) return 'blocked'
  if (feedHasShareSheet(url)) {
    try {
      await navigator.share({ url })
      return 'shared'
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled'
    }
  }
  return (await copy(url, t('mc_input_url_copied'))) ? 'copied' : 'blocked'
}

/**
 * the row-menu items: copy link, share where the page can, then repost and quote
 * @returns {HsCtxItem[]}
 */
function feedLinkItems(m, copy = mcCopyToClipboard) {
  if (!feedLinkable(m)) return []
  const id = m.base36_id
  /** @type {HsCtxItem[]} */
  const items = [{ act: 'copy_link', label: t('mc_input_copy_link'), fn: () => feedCopyLink(id, copy) }]
  if (feedHasShareSheet(feedPostLink(id)))
    items.push({ act: 'share', label: t('mc_feed_share'), fn: () => feedSharePost(id, copy) })
  items.push(...feedQuoteItems(m)) // repost and quote (feed-quote.js): the same post, the same removed-post gate
  return items
}
