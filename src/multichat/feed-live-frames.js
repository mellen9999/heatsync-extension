// Feed frames an admin's action sends: a post pinned or unpinned, a post restored.
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES) after social.js, whose
// pinnedList, feedLoaded, feedLastFetch and renderFeed it reads. Its own listener, so social.js stays small; the
// feed switch off silences it like the rest of the feed's frames.

const _onceGuardsFeedLive = {}
if (!_onceGuardsFeedLive.listener) {
  _onceGuardsFeedLive.listener = true
  try {
    cleanup.addListener(chrome.runtime?.onMessage, (msg) => {
      if (msg?.type !== 'message_pin_changed' && msg?.type !== 'message_unhidden') return
      if (gateAtBoot('feed') === false) return
      if (msg.type === 'message_pin_changed') {
        // the pinned list changed: read it again (the tab draws it only if it is on screen)
        if (pinnedList.loaded || currentTab === 'pinned') pinnedList.load()
      } else if (feedLoaded) {
        // a restored post is in the feed's answer again: the list is stale, and read again behind its rows
        feedLastFetch = 0
        if (currentTab === 'feed') renderFeed()
      }
    })
  } catch {}
}
