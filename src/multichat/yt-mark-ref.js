// What a youtube mark can link to, for a line (or a status row) drawn in a tab. Youtube's rule: the icon links to
// youtube content, and a channel page is youtube content. So, first that is known: the line's own video, a video of
// a youtube leg folded into it (a send on twitch + youtube is one row), the tab's live video, then the channel's
// page. The ids are only read here; lib/platform-logos.js youtubeHref checks each one's shape and builds the link,
// so a line with no video AND no channel is the only one that keeps the letter [Y].

/**
 * @param {any} m the line (null for a status row that is not a line)
 * @param {string} [tabId] the tab the row is drawn in ('live' is the auto tab)
 * @param {{channelFirst?: boolean}} [o] channelFirst: the row speaks of the channel, not a stream (a not-live row,
 *   whose last video is over): the channel's page when it is known, else the video
 * @returns {{videoId: string, channelId: string, handle: string}}
 */
function ytMarkRef(m, tabId, { channelFirst = false } = {}) {
  const feed = tabId === 'live' ? '__live_yt_auto__' : tabId
  const tab = feed && feed !== '__live_yt_auto__' ? getChannelById(tabId) : undefined
  // an extra youtube channel of the tab is read by its own slot and its own feed; any other row by the tab's primary
  const leg = tab && m?.platform === 'youtube' ? tabRowLeg(tab, m) : null
  const link = feed ? youtubeLinks.get(leg ? ytLegId(tab.id, leg.n) : feed) : undefined
  const k = ytLegKeys(leg ? leg.value : tab?.youtube)
  const folded = m ? foldedLegsOf(m).find((l) => l.platform === 'youtube' && l.videoId) : null
  const live = m?.videoId || folded?.videoId || link?.videoId || k.vid || ''
  const known = !!(k.uc || k.handle)
  return { videoId: channelFirst && known ? '' : live, channelId: k.uc, handle: k.handle }
}
