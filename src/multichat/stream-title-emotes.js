// The stream's title on a went-live row, drawn like chat draws a line: the streamer's own emotes (their
// heatsync, ffz, 7tv, bttv and platform channel set) then the globals, at the chat's own emote size. A row
// is a line from that streamer's room (emote law: the room is the row's channel, never the tab that is
// open), so the set it reads is the one for `platform/channel`, whichever tab the row sits in.
//
// A streamer with no tab here has no set yet. A FRESH line (a go-live heard in the last minutes) shows the words,
// the background fetches the set (the fetch a joined room runs, bounded in the background and in
// `channelEmoteCaches`), and the title is drawn again when it lands (`streamTitlesRepaint`, from the
// channel_emotes_update handler). A line from history never asks and never waits: it draws what is held.
// Same rule as the site (live-chat.js `_streamTitleHtml`). Concatenated into the
// multichat bundle (build.js), after the emote modules.

const TITLE_FRESH_MS = 10 * 60 * 1000 // a go-live line this recent asks for the streamer's set; an older one draws what is held
const TITLE_ASK_MS = 10 * 60 * 1000 // one ask per streamer per window, even when it answers nothing
const TITLE_ASK_MAX = 40 // streamers remembered as asked; the oldest go first
const TITLE_QUEUE_MAX = 12 // streamers waiting for the background: a burst of go-lives never stacks more
const titleAsked = new Map() // 'platform/channel' -> ms asked
const titleQueue = []
let titleBusy = false

/** is a row stamped `time` (ms) news: only a go-live heard in the last minutes may ask for a set */
function streamTitleFresh(time, now = Date.now()) {
  const t = Number(time) || 0
  return t > 0 && now - t < TITLE_FRESH_MS
}

/** the room a title reads, or null: only twitch and kick go live by a channel name that names an emote set */
function streamTitleRoom(channel, platform) {
  const p = platform === 'kick' ? 'kick' : platform === 'twitch' || !platform ? 'twitch' : null
  const ch = String(channel || '').toLowerCase()
  if (!p || !/^[a-z0-9_-]{1,64}$/.test(ch)) return null
  return { platform: p, channel: ch, key: `${p}/${ch}` }
}

/** has this platform's own list of the streamer's set landed (a twitch tab does not answer for a kick row) */
function streamTitleSetHeld(room) {
  return channelLegHeld(channelEmoteCaches[room.channel], room.platform)
}

function streamTitleNext() {
  if (titleBusy) return
  const room = titleQueue.shift()
  if (!room) return
  titleBusy = true
  // the background answers when its fetch settles; the set itself arrives as a channel_emotes_update
  Promise.resolve(safeSendMessage({ type: 'stream_title_emotes', channel: room.channel, platform: room.platform }))
    .catch(() => {})
    .finally(() => {
      titleBusy = false
      streamTitleNext()
    })
}

/** ask the background for the streamer's set once per window; false when it is not asked (held, asked, no room) */
function streamTitleAsk(room, now = Date.now()) {
  if (streamTitleSetHeld(room)) return false
  const at = titleAsked.get(room.key)
  if (at != null && now - at < TITLE_ASK_MS) return false
  if (titleQueue.length >= TITLE_QUEUE_MAX) return false
  titleAsked.delete(room.key)
  titleAsked.set(room.key, now)
  while (titleAsked.size > TITLE_ASK_MAX) titleAsked.delete(titleAsked.keys().next().value)
  titleQueue.push(room)
  streamTitleNext()
  return true
}

/**
 * The title as row html: its words and the room's emotes drawn. No set yet: the plain escaped words (and the
 * set is asked for), never a guess from another room.
 * @param {string} title the row's title, already one capped line (streamEventTitle)
 * @param {string} channel the streamer's channel
 * @param {string} [platform] twitch | kick (youtube has no named set)
 * @param {boolean} [fresh] the row is news (streamTitleFresh): only then is a missing set asked for
 * @returns {string}
 */
function streamTitleHtml(title, channel, platform, fresh = true) {
  const plain = escapeHtml(title)
  const room = streamTitleRoom(channel, platform)
  if (!room || !plain) return plain
  if (!streamTitleSetHeld(room)) {
    if (fresh) streamTitleAsk(room)
    return plain
  }
  // skipMentions: the mentions are drawn once, by streamTitleDraw, over the whole run (the same pass chat rows use)
  return processEmotes(plain, room.channel, null, null, undefined, true, null, /** @type {any} */ (room.platform))
}

/**
 * Draw a title span's words with the streamer's set: the span already holds the row's words (text, and a #tag as its
 * magenta link), each run of plain text becomes its html with the emotes drawn. The span remembers its words and
 * room so a set that lands later can draw it again; `data-hs-tdone` says it was drawn with the set in hand (or is
 * history, which never waits): nothing more to wait for.
 * @param {HTMLElement} span
 * @param {string} title
 * @param {string} channel
 * @param {string} [platform]
 * @param {boolean} [fresh] the row is news (streamTitleFresh): only then is a missing set asked for
 */
function streamTitleDraw(span, title, channel, platform, fresh = true) {
  if (!title) return
  const room = streamTitleRoom(channel, platform)
  const held = !!room && streamTitleSetHeld(room)
  if (room) {
    span.dataset.hsTch = room.channel
    span.dataset.hsTplat = room.platform
    span.dataset.hsTtext = title
    if (held || !fresh) span.dataset.hsTdone = '1'
    if (!held && fresh) streamTitleAsk(room)
  }
  // an @name in the words is a mention as in any line (colour, paint, hover card), cut out on black where the
  // row is filled: the notice's words stay white. The same two functions chat rows use, no second copy
  const cut = !!span.closest?.('.hs-filled')
  for (const node of [...span.childNodes]) {
    if (node.nodeType !== 3) continue
    const words = node.nodeValue || ''
    const plain = held && room ? streamTitleHtml(words, room.channel, room.platform, false) : escapeHtml(words)
    const marked = highlightMentionsInHtml(plain, platform, channel)
    const html = cut ? hsCutMentions(marked) : marked
    if (html === escapeHtml(words)) continue
    const t = document.createElement('template')
    t.innerHTML = html
    node.replaceWith(t.content)
  }
}

/**
 * Draw every title that waited for its set again from its own words: a set landed, so a title that showed text
 * may now show pictures. A title already drawn with its set is left alone (history is sacred: a later add or
 * removal never redraws it), and the reader keeps their place when a row grows.
 * @param {ParentNode} [root]
 */
function streamTitlesRepaint(root = document) {
  const spans = /** @type {HTMLElement[]} */ ([
    ...root.querySelectorAll('.hs-evt-title[data-hs-tch]:not([data-hs-tdone])'),
  ])
  if (!spans.length) return
  const box = document.getElementById('hs-mc-messages')
  const h0 = box ? box.scrollHeight : 0
  const top0 = box ? box.scrollTop : 0
  let changed = false
  for (const span of spans) {
    const room = streamTitleRoom(span.dataset.hsTch, span.dataset.hsTplat)
    if (!room || !streamTitleSetHeld(room)) continue
    const words = span.dataset.hsTtext || ''
    span.textContent = ''
    appendTextWithHashtags(span, words)
    streamTitleDraw(span, words, room.channel, room.platform, false)
    changed = true
  }
  if (!changed || !box) return
  if (!isScrolledUp) scrollMsgsToBottom(box)
  else box.scrollTop = top0 + (box.scrollHeight - h0)
}
