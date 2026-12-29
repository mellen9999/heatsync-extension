// yt-leg-status.js — what youtube last said of each tab's channel: the box's [Y] chip is struck while it is not on air, and
// the tab says "youtube: not live right now (@handle)" in one dim gray row. Read by send-strip.js (the chip), written by
// social.js (the status frame) and main-live.js (a tab drawn again).
//
// No import/export: concatenated into the multichat bundle before send-strip.js (build.js MULTICHAT_MODULES).

/** youtube's last word per tab (`not-live`, `ended`, `connected`...), what strikes the box's [Y] chip while the channel is not on air */
const ytLegStatus = new Map()
/** when each tab's current answer first came (ms): the stamp of its status row, kept while the same answer repeats */
const ytLegSince = new Map()
/** record youtube's word for a tab; a different word than before starts a new state with a new time */
function ytLegSet(tabId, status) {
  if (ytLegStatus.get(tabId) !== status) ytLegSince.set(tabId, Date.now())
  ytLegStatus.set(tabId, status)
}
/** youtube said the tab's channel is not on air (not live, or the stream ended): the site's rule (utils/youtube-leg.js ytLegOff) */
function ytLegIsOff(tabId) {
  const s = ytLegStatus.get(tabId)
  return s === 'not-live' || s === 'ended'
}

/**
 * The one dim "youtube: not live right now" row of a tab (the desktop app's look: the platform mark, gray words,
 * no fill). Any other yt-status notice gives way to it; it is said once, so another not-live answer (the
 * server asks again every 90s) finds it there and adds nothing. Returns the row, or null when it was there.
 * @param {Element | null} msgsEl
 * @param {string} tabId
 * @param {string} words
 */
function ytNotLiveRow(msgsEl, tabId, words) {
  if (!msgsEl || msgsEl.querySelector('.hs-mc-empty[data-hs-yt-state="not-live"]')) return null
  for (const el of msgsEl.querySelectorAll('.hs-mc-empty[data-hs-yt-status]')) el.remove()
  const el = document.createElement('div')
  el.className = 'hs-mc-empty'
  el.dataset.hsYtStatus = '1'
  el.dataset.hsYtState = 'not-live'
  el.dataset.hsYtStatusTab = String(tabId)
  el.style.color = 'var(--hs-dim)'
  el.innerHTML = `${noticeStampHtml(ytLegSince.get(tabId) || Date.now(), tabId)}${platformMarkHtml('youtube', { enabled: platformBadgesEnabled, host: hostPlatform })}${escapeHtml(words)}`
  msgsEl.appendChild(el)
  return el
}

/**
 * The tab's not-live row, said when youtube answers not-live and again whenever the tab is drawn with that answer still
 * standing (a restored panel, a switch back; the row went with the pane's last tab): once per open of the room, never
 * twice in one pane. Its words carry the handle the tab follows: "youtube: not live right now (@name)", as the terminal
 * and the desktop app say it.
 */
function ytNotLiveShow(msgsEl, tabId) {
  ytNotLiveSeen(msgsEl, tabId)
  if (ytLegStatus.get(tabId) !== 'not-live') return
  if (msgsEl.dataset.hsYtSaid === String(tabId)) return
  const h = /(?:youtube\.com\/)?(@[\w.-]+)/i.exec(ytSubscribedUrls.get(tabId) || '')?.[1]
  const words = t('mc_social_yt_not_live')
  if (!ytNotLiveRow(msgsEl, tabId, h ? `${words} (${h})` : words)) return
  msgsEl.dataset.hsYtSaid = String(tabId)
  trimChildren(msgsEl, 150)
}

/**
 * The pane says a tab's not-live row once for as long as it holds that tab: a row trimmed off the top by the lines after
 * it is gone, not said again under them. Any draw of another tab ends that, so a switch back says it anew.
 * @param {HTMLElement | null} msgsEl
 * @param {string} tabId
 */
function ytNotLiveSeen(msgsEl, tabId) {
  if (msgsEl && msgsEl.dataset.hsYtSaid !== undefined && msgsEl.dataset.hsYtSaid !== String(tabId))
    delete msgsEl.dataset.hsYtSaid
}

/** youtube changed its word for a tab: the next not-live answer is said anew */
function ytNotLiveForget() {
  document.getElementById('hs-mc-messages')?.removeAttribute('data-hs-yt-said')
}
