// banner-close.js — the × on the live prediction / poll banner rows (twitch-api.js draws them).
//
// The × on a prediction / poll row hides THAT one (by its id) from the banner only: the
// predictions view still lists it and a bet or vote is never touched. A different id shows
// normally. The ids live in memory and in storage.local (last 20), so a reload does not
// bring a closed one back. Rows stay hidden until the stored list has been read, or a
// reload would flash the closed one for a frame.
const BANNER_CLOSED_KEY = 'hs_banner_closed_v1'
const BANNER_CLOSED_MAX = 20
let _bannerClosed = []
let _bannerClosedReady = false

function _bannerIsClosed(kind, id) {
  return !_bannerClosedReady || _bannerClosed.includes(`${kind}:${id}`)
}

function _bannerMergeClosed(stored) {
  const seen = new Set()
  return [...(Array.isArray(stored) ? stored : []), ..._bannerClosed]
    .filter((k) => typeof k === 'string' && !seen.has(k) && seen.add(k))
    .slice(-BANNER_CLOSED_MAX)
}

async function _loadBannerClosed() {
  try {
    const got = await browser.storage.local.get(BANNER_CLOSED_KEY)
    _bannerClosed = _bannerMergeClosed(got?.[BANNER_CLOSED_KEY])
  } catch {
    // storage unreadable: memory-only, the banner still draws
  }
  _bannerClosedReady = true
  _bannerFingerprint = ''
  updateChatBanners(_lastPredResult, _lastPollData)
}

async function _closeBannerRow(kind, id) {
  const key = `${kind}:${id}`
  _bannerClosed = [..._bannerClosed.filter((k) => k !== key), key].slice(-BANNER_CLOSED_MAX)
  _bannerFingerprint = ''
  updateChatBanners(_lastPredResult, _lastPollData)
  try {
    // merge with what another tab wrote since we read, so two tabs never drop each other's ids
    const got = await browser.storage.local.get(BANNER_CLOSED_KEY)
    _bannerClosed = _bannerMergeClosed(got?.[BANNER_CLOSED_KEY])
    await browser.storage.local.set({ [BANNER_CLOSED_KEY]: _bannerClosed })
  } catch {
    // memory-only for this page
  }
}

function _bannerCloseButton(kind, id) {
  return hsXButton('hs-x-inline hs-mc-chat-banner-x', t('mc_xg_close'), (e) => {
    e.stopPropagation() // the row opens the predictions view; the × must not
    _closeBannerRow(kind, id)
  })
}

_loadBannerClosed()
