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
 * @param {Node | null} [before] the node it goes in front of; at the end when none
 */
function ytNotLiveRow(msgsEl, tabId, words, before = null) {
  if (!msgsEl || msgsEl.querySelector('.hs-mc-empty[data-hs-yt-state="not-live"]')) return null
  for (const el of msgsEl.querySelectorAll('.hs-mc-empty[data-hs-yt-status]')) el.remove()
  const el = document.createElement('div')
  el.className = 'hs-mc-empty'
  el.dataset.hsYtStatus = '1'
  el.dataset.hsYtState = 'not-live'
  el.dataset.hsYtStatusTab = String(tabId)
  el.style.color = 'var(--hs-dim)'
  el.innerHTML = `${noticeStampHtml(ytLegSince.get(tabId) || Date.now(), tabId)}${platformMarkHtml('youtube', { enabled: platformBadgesEnabled, host: hostPlatform, ref: ytMarkRef(null, tabId, { channelFirst: true }) })}${escapeHtml(words)}`
  msgsEl.insertBefore(el, before)
  return el
}

/** where each tab's not-live row stands among the lines, by line key: the line above it and the line below it (null: none), kept while the same answer stands */
const ytNotLiveAt = new Map()
const YT_NOT_LIVE_ROW = '.hs-mc-empty[data-hs-yt-state="not-live"]'

/** the key of the nearest chat line from `el` on, up the list when `up`, null when there is none */
function ytLineKeyFrom(el, up) {
  for (; el; el = up ? el.previousElementSibling : el.nextElementSibling)
    if (el.dataset?.msgKey) return el.dataset.msgKey
  return null
}

/**
 * Note where the row stands now, while it is in the list: what a draw from the buffer, which holds no row, puts it between.
 * Called at every draw the row survives and as the pane is set aside for another tab.
 * @param {HTMLElement | null} msgsEl
 * @param {string} tabId
 */
function ytNotLiveNote(msgsEl, tabId) {
  /** @type {HTMLElement | null | undefined} */
  const row = msgsEl?.querySelector(YT_NOT_LIVE_ROW)
  if (row && row.dataset.hsYtStatusTab === String(tabId) && ytNotLiveAt.has(tabId))
    ytNotLiveAt.set(tabId, {
      above: ytLineKeyFrom(row.previousElementSibling, true),
      below: ytLineKeyFrom(row.nextElementSibling, false),
    })
}

/**
 * What a row said before goes in front of when the pane is drawn again: under the line it stood under, else over the line
 * it stood over. A row that stood alone goes before the first line, unless the draw left the oldest lines out. Returns
 * undefined when its lines are off the top (it went with them, or comes when a later chunk of the list draws), null when
 * it goes at the end.
 * @param {HTMLElement} msgsEl
 * @param {{ above: string | null, below: string | null }} at
 * @param {boolean} clipped the draw holds only the newest lines of the tab's buffer
 */
function ytNotLiveBefore(msgsEl, at, clipped) {
  const find = (key) => {
    for (let el = msgsEl.lastElementChild; el; el = el.previousElementSibling)
      if (el.getAttribute('data-msg-key') === key) return el
    return null
  }
  if (at.above !== null) {
    const line = find(at.above)
    return line ? line.nextElementSibling : undefined
  }
  if (at.below !== null) return find(at.below) ?? undefined
  const first = msgsEl.querySelector('[data-msg-key]')
  return first && clipped ? undefined : first
}

/**
 * The tab's not-live row: said where the answer came, between the lines it came between, and drawn there again whenever
 * the tab is drawn with that answer still standing (a restored panel, a switch back), so the lines after it stay below it.
 * Said once per answer: a row trimmed off the top by the lines after it is gone, not said again under them. Its words
 * carry the handle the tab follows: "youtube: not live right now (@name)", as the terminal and the desktop app say it.
 */
function ytNotLiveShow(msgsEl, tabId, clipped = false) {
  if (!msgsEl || ytLegStatus.get(tabId) !== 'not-live') return
  if (msgsEl.querySelector(YT_NOT_LIVE_ROW)) return ytNotLiveNote(msgsEl, tabId)
  const at = ytNotLiveAt.get(tabId)
  const before = at ? ytNotLiveBefore(msgsEl, at, clipped) : null
  if (before === undefined) return
  // a tab keeps its youtube slot as saved: a url, `@handle`, a bare handle or a channel id. ytSlotUrl reads all four the one way
  const h = /(?:youtube\.com\/)?(@[\w.-]+)/i.exec(ytSlotUrl(ytSubscribedUrls.get(tabId)))?.[1]
  const words = t('mc_social_yt_not_live')
  const above = at ? null : ytLineKeyFrom(msgsEl.lastElementChild, true)
  // first drawn here, at the end of the list: its time is when it lands, not when the answer first came in a pane that
  // was not drawn (a stamp older than the lines above it)
  if (!at) ytLegSince.set(tabId, Date.now())
  if (!ytNotLiveRow(msgsEl, tabId, h ? `${words} (${h})` : words, before)) return
  if (!at) ytNotLiveAt.set(tabId, { above, below: null })
  else ytNotLiveNote(msgsEl, tabId)
}

/** youtube changed its word for a tab: the next not-live answer is said anew, where it comes */
function ytNotLiveForget(tabId) {
  ytNotLiveAt.delete(tabId)
}
