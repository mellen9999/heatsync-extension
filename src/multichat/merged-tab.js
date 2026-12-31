// Merged tabs: twitch, kick and youtube in one pane.
//
// WHICH rows such a pane keeps is fairMerge's call (main-messages.js), made inside
// renderMessages, and it stays the ONE policy: a firehose must not push a
// trickle out, so every platform is guaranteed its newest rows while all of
// them are live. This file is about how OFTEN that call has to be made.
//
// Asking costs a pass over every buffer and every row on screen, and it used
// to be asked once per frame while anyone was talking: 60 repaints a second
// on a busy tab. Now a plain live chat line is just appended, exactly where the
// render would have put it, and the render runs at most once a second (sooner
// when its answer could change). That is safe because of one fact about the policy:
//
//   while the same sources have rows and sit in the same live-or-stale mode,
//   a new row can only JOIN the kept set (pushing an older one out). It can
//   never bring back a row that was already dropped.
//
// So between renders the pane holds every row a render would keep, plus a few
// older ones the next render removes. The append itself never removes anything:
// the trim that makes room is always the real fair one, never a platform-blind
// slice off the top.
//
// Pure rules are exported for tests only (the build strips `export`).

const MT_RECONCILE_MS = 1000 // longest the pane may go without the real render
const MT_OVERSHOOT = 50 // most rows appended past a render (the single-platform pane's own slack)

// The sources of a merged tab, newest `take` rows of each, in the order
// fairMerge takes them: [twitch, kick, youtube]. ONE resolver for the render and
// for the append gate below, so they cannot disagree about what the tab shows.
// ensureJoined: the render also joins the live channels it is about to read.
function mergedTabSources(id, take, ensureJoined) {
  if (id === 'live') {
    const curCh = getLiveChannel()
    const platNames = getLivePlatformNames()
    // Use platform-specific names (may differ from curCh if overridden).
    // yt: no same-name fallback — curCh is a videoId/@handle, not a
    // twitch/kick channel (same rule as the boot auto-join; falling back
    // here silently re-joined the ghost videoId channel on every render).
    const urlChFallback = hostPlatform === 'yt' ? '' : curCh
    const twitchCh = platNames.twitch || urlChFallback
    const kickCh = platNames.kick || urlChFallback
    if (ensureJoined) {
      // Ensure channels are joined + history loaded
      if (twitchCh && irc && !irc.channels.has(twitchCh.toLowerCase())) irc.join(twitchCh)
      if (kickCh && kickChat && !kickChat.channels.has(kickCh.toLowerCase())) kickChat.join(kickCh)
    }
    // getTail (not getMessages/getAll): the render only ever shows the
    // newest SCROLLBACK_MAX rows (the hard DOM ceiling), so there's
    // no reason to copy the full 3000-cap buffer every render.
    const ircMsgs = twitchCh ? irc?.getTail(twitchCh, take) || [] : []
    let kickMsgs = kickCh ? kickChat?.getTail(kickCh, take) || [] : []
    if (!kickMsgs.length && curCh) {
      // Check if any config entry links current channel to a Kick channel
      const linked = config.channels.find((ch) => ch.twitch === curCh && ch.kick)
      if (linked) kickMsgs = kickChat?.getTail(linked.kick, take) || []
    }
    // On Kick, also pull messages from the URL channel (may differ from live override)
    if (!kickMsgs.length && hostPlatform === 'kick') {
      const urlCh = getCurrentChannel()
      if (urlCh && urlCh !== curCh) kickMsgs = kickChat?.getTail(urlCh, take) || []
    }
    // YouTube messages for live tab: auto-discovered or linked via config
    let ytMsgs = channelYtMessages.get('__live_yt_auto__') || []
    if (!ytMsgs.length && curCh) {
      const linkedYt = config.channels.find((ch) => (ch.twitch === curCh || ch.kick === curCh) && ch.youtube)
      if (linkedYt) ytMsgs = channelYtMessages.get(linkedYt.id) || []
    }
    return [ircMsgs, kickMsgs, ytMsgs]
  }
  // Channel tab — merge IRC + Kick + per-channel YouTube messages
  const ch = getChannelById(id)
  // a tab with extra channels reads each platform's channels as one run (tab-legs.js); every other tab is untouched
  if (ch?.more?.length) return legTabSources(ch, take)
  const ircMsgs = ch?.twitch ? irc?.getTail(ch.twitch, take) || [] : []
  const kickMsgs = ch?.kick ? kickChat?.getTail(ch.kick, take) || [] : []
  // YouTube ONLY from this channel's own explicit link. The global
  // __live_yt_auto__ bucket (the host page's auto-discovered YT, bound to
  // whatever stream is focused) must NOT merge into a per-channel tab — that
  // bleeds an unrelated stream's YT chat into this channel (e.g. a focused
  // one streamer's tab leaking into another's). __live_yt_auto__ is the live tab's
  // alone. Explicitly-linked channels already get their YT via
  // channelYtMessages[id].
  return [ircMsgs, kickMsgs, channelYtMessages.get(id) || []]
}

// The sources of a tab that reads more than one channel: per platform, the primary's rows and every extra leg's,
// merged by display order into one run (fairMerge then treats the platform as one source, as before). The newest
// `take` rows of each platform, like the one-channel read. A youtube leg's rows live in the buffer of its own id.
function legTabSources(ch, take) {
  const extras = tabExtraLegs(ch)
  /** @type {Record<string, any[][]>} */
  const runs = { twitch: [], kick: [], youtube: [] }
  if (ch.twitch && irc) runs.twitch.push(irc.getTail(ch.twitch, take) || [])
  if (ch.kick && kickChat) runs.kick.push(kickChat.getTail(ch.kick, take) || [])
  runs.youtube.push(channelYtMessages.get(ch.id) || [])
  for (const l of extras) {
    if (l.platform === 'twitch' && irc) runs.twitch.push(irc.getTail(l.channel, take) || [])
    else if (l.platform === 'kick' && kickChat) runs.kick.push(kickChat.getTail(l.channel, take) || [])
    else if (l.platform === 'youtube') runs.youtube.push(channelYtMessages.get(ytLegId(ch.id, l.n)) || [])
  }
  return ['twitch', 'kick', 'youtube'].map((p) => {
    const r = runs[p].filter((run) => run.length)
    if (r.length < 2) return r[0] || []
    const merged = mergeSortedRuns(r)
    return merged.length > take ? merged.slice(merged.length - take) : merged
  })
}

// What fairMerge keys its choice on: which sources have rows (a bit each, in
// source order) and, with two or more, whether they are co-live. One small
// integer, so the per-message check allocates nothing.
function mtRegime(srcs) {
  let mask = 0
  const newest = []
  for (let i = 0; i < srcs.length; i++) {
    const s = srcs[i]
    if (!s.length) continue
    mask |= 1 << i
    newest.push(ordOf(s[s.length - 1]) || 0)
  }
  return mask * 2 + (newest.length > 1 && fairCoLive(newest) ? 1 : 0)
}

// The pane as the last real render left it: { tab, regime, at, n, timer }.
let mtState = null

// Every real render of a merged tab calls this with the sources it merged
// (null for any other tab), after the rows are in place.
function mtNoteRender(id, srcs) {
  if (mtState?.timer) cleanup.clearTimeout(mtState.timer)
  mtState = srcs ? { tab: id, regime: mtRegime(srcs), at: Date.now(), n: 0, timer: 0 } : null
}

// May this row be appended on its own, leaving the trim to the next render?
// All of: the last render was of this tab, and recent (MT_RECONCILE_MS) with
// room left (MT_OVERSHOOT); the row is a plain live chat line (carries an ord,
// so a render would also put it at the bottom; no `type`, so it is not a
// notice, event or receipt that changes what the render shows); and the
// sources are in the regime the render saw.
function mtAppendOk(state, tabId, msg, regime, now) {
  return (
    !!state &&
    state.tab === tabId &&
    !msg.type &&
    msg.ord != null &&
    state.n < MT_OVERSHOOT &&
    now - state.at <= MT_RECONCILE_MS &&
    regime === state.regime
  )
}

// The gate appendMessage asks. Two settings change what a render shows from
// one row to the next (duplicate suppression compares neighbours; a live
// search filters rows), and a scrollback window means the pane is deliberately
// longer than the cap — all three keep the render in charge.
function mtCanAppend(msg, tabId, hideDuplicates) {
  const s = mtState
  if (!s || s.tab !== tabId || hideDuplicates || _scrollbackWindow !== 0 || liveSearchQuery(tabId)) return false
  return mtAppendOk(s, tabId, msg, mtRegime(mergedTabSources(tabId, 1)), Date.now())
}

// A row was appended: make sure the real render follows, even if no more chat
// does. Sleeping while scrolled up is right: the pane is frozen then, and a
// render would count a phantom "new" message on the pill.
function mtNoteAppend() {
  const s = mtState
  if (!s) return
  s.n++
  if (!s.timer) {
    s.timer = cleanup.setTimeout(
      () => {
        s.timer = 0
        if (mtState === s && currentTab === s.tab && !isScrolledUp && !_skipHiddenRender()) renderMessages(s.tab)
      },
      Math.max(0, MT_RECONCILE_MS - (Date.now() - s.at)),
    )
  }
}

// One send to several platforms arrives once per platform: the twitch copy and the kick copy of the
// same line. The pane shows it once, by the send's id: two copies that carry the same one are one
// send, at any distance. Words and names prove nothing (the site's law, shared/send-fold.vectors.json:
// two lines with the same words stay two rows, and a stranger's same words are never folded into
// yours); the sending device folds its own untagged echoes as they land (isSentEcho, input.js).
// A view-level fold: the buffers keep every leg, so a kick-only view still shows its own copy.
function legPlatform(m) {
  const p = m.platform || 'twitch'
  return p === 'yt' ? 'youtube' : p
}
// The platforms a row stands for so far
const isYtRealId = (id) => typeof hsYtRealId === 'function' && hsYtRealId(id)
function legGroup(legs, row) {
  let g = legs.get(row)
  if (!g) {
    g = { plats: new Set([legPlatform(row)]), ytPlaceholder: legPlatform(row) === 'youtube' && !isYtRealId(row.id) }
    legs.set(row, g)
  }
  return g
}
// true: both carry the same send id. false: they differ, or one has none
function legSendVerdict(row, m) {
  if (typeof hsOriginStamp === 'function') {
    hsOriginStamp(row)
    hsOriginStamp(m)
  }
  return !!row.hsSendId && row.hsSendId === m.hsSendId
}
// Is `m` another platform's copy of `row`? Only when both carry the same send id, and `row` does not
// stand for that platform yet: `legs` (row -> legGroup) is the caller's, so a real repeat on a platform
// the row already stands for stays its own line.
function isSimulcastLeg(row, m, legs) {
  if (!row || row.type || m.type) return false
  if (!legSendVerdict(row, m)) return false
  const g = legGroup(legs, row)
  const p = legPlatform(m)
  if (g.plats.has(p)) {
    // youtube shows a send under a placeholder id, then delivers the same line under its real one: that
    // pair is one leg, not a repeat (a real id after a real id stays its own line)
    if (p !== 'youtube' || !g.ytPlaceholder || !isYtRealId(m.id)) return false
    g.ytPlaceholder = false
    return true
  }
  g.plats.add(p)
  if (p === 'youtube') g.ytPlaceholder = !isYtRealId(m.id)
  return true
}
// The kept leg is the earliest, and kick's copy (it relays through this extension) usually is:
// your own line from the site then showed kick's badges, none, and lost its twitch mod and sub
// badges. A row with none borrows a folded leg's, with the platform they resolve in. Per
// render, never on the buffer's object: a kick-only view draws kick's copy as kick sent it.
// The same borrow carries the twitch leg's ROOM: a folded send's row reads its words there (the
// emote law's one exception to "a line's room is its own leg's", shared/emote-law.ts). Kick's room
// has no 7tv set where twitch's does, so a typed 7tv word drew as text on the kept kick copy.
let _legBadges = new WeakMap()
// The legs each row stands for, by the row's message: a delete has to reach every
// copy (a folded twitch+kick send deleted on one platform stayed on the other).
let _foldedLegs = new WeakMap()
// The rows that stand for 2+ chats in the LAST merged fold: they wear [H]. A single-chat view runs no fold,
// so its rows never do (clearLegBadges).
let _standRows = new WeakSet()
const rowStandsForLegs = (m) => !!m && _standRows.has(m)
// the row now stands for 2+ chats: its drawn div wears the platform tag still, the render redraws it once as [H]
function noteStands(row, stand) {
  if (stand.has(row)) return
  stand.add(row)
  if (!_standRows.has(row)) _legBadgesFresh.add(row)
}
function noteFoldedLeg(folds, row, m, stand) {
  const legs = folds.get(row) || []
  noteStands(row, stand)
  const platform = legPlatform(m)
  // a leg from a chat the row did not yet wear a mark for (the youtube copy landing after the twitch one folded): the
  // drawn row predates it, so it is redrawn once with every chat's mark
  if (!(_foldedLegs.get(row) || []).some((l) => l.platform === platform)) _legBadgesFresh.add(row)
  legs.push({ platform, id: String(m.id || ''), channel: String(m.channel || '').toLowerCase() })
  folds.set(row, legs)
}
/** the other platforms' copies folded into this row's message ([] when none) */
function foldedLegsOf(m) {
  return (m && _foldedLegs.get(m)) || []
}
let _legBadgesFresh = new Set()
const hasBadges = (m) => (Array.isArray(m.badges) ? m.badges.length > 0 : !!m.badges)
function lendBadges(row, m, lent, prev) {
  if (legPlatform(m) === 'youtube') return
  // a twitch copy folded into another platform's row: its colour is the sender's real one (kick's copy
  // has a hashed or picked one), and its room is the one the row's words read in, whoever sent it
  const fromTwitch = legPlatform(m) === 'twitch' && legPlatform(row) !== 'twitch'
  const room = fromTwitch && m.channel ? { channel: m.channel, platform: 'twitch' } : null
  const lentBefore = lent.get(row)
  // a room the send itself lent (sentRoomLend) is no leg's badges: the first leg's still stand after it
  const had = lentBefore && !lentBefore.sent ? lentBefore : null
  // the first leg's badges and colour stand; a later twitch leg still adds the room they lack
  if (had) {
    if (room && !had.room) {
      lent.set(row, { ...had, room })
      if (!prev.get(row)?.room) _legBadgesFresh.add(row)
    }
    return
  }
  // a non-twitch row (kick's) may carry badges of its own that draw nothing for you (kick ids the
  // twitch art does not know): the row's draw decides, it uses these only when it has none
  const badges = hasBadges(m) && (!hasBadges(row) || legPlatform(row) !== 'twitch') ? m.badges : null
  const color = fromTwitch && m.color ? m.color : null
  if (!badges && !color && !room) return
  const sentRoom = lentBefore?.room
  lent.set(row, {
    ...(badges ? { badges } : {}),
    ...(color ? { color } : {}),
    ...(room || sentRoom ? { room: room || sentRoom } : {}),
    channel: m.channel,
    platform: legPlatform(m),
  })
  // redrawn once when it first lends something the drawn row lacks: a room the send already lent it is not one
  const was = prev.get(row)
  if (!was || (was.sent && (badges || color)) || (room && !was.room)) _legBadgesFresh.add(row)
}
// A send to twitch too names the room its words read in before any twitch copy lands (input.js noteSentTwitchRoom).
// A lend of its own, flagged so the first twitch leg still lends its badges and colour over it.
function sentRoomLend(row, lent) {
  if (!row.hsSentRoom || lent.has(row)) return
  lent.set(row, {
    room: { channel: row.hsSentRoom, platform: 'twitch' },
    channel: row.hsSentRoom,
    platform: 'twitch',
    sent: true,
  })
}
// A row drawn again in place (a leg folded in: its badges, its mark) keeps the emote pictures it already showed. The
// new row's pictures that are the old row's, byte for byte and in order, are the old nodes: nothing is torn down and
// put back, so no frame draws the line without them and an animated one does not start over.
function carryEmoteImgs(oldRow, newRow) {
  const was = oldRow?.querySelectorAll?.('.hs-mc-text img')
  const now = newRow?.querySelectorAll?.('.hs-mc-text img')
  if (!was?.length || was.length !== now?.length) return
  for (let i = 0; i < now.length; i++) if (was[i].outerHTML !== now[i].outerHTML) return
  for (let i = 0; i < now.length; i++) now[i].replaceWith(was[i])
}
// what a leg says about the line that the standing copy may not: a reply's context, a /me. The row standing for
// the send draws them when its own copy has none (kick's copy of a reply to a twitch chatter, or of a /me, which
// paints first half the time). Per render, like the badges
let _legTraits = new WeakMap()
function lendTraits(row, m, traits) {
  const had = traits.get(row) || {}
  const next = { ...had }
  if (!row.replyTo && !had.replyTo && m.replyTo?.user) next.replyTo = m.replyTo
  if (!row.isAction && m.isAction) next.isAction = true
  if (next.replyTo === had.replyTo && next.isAction === had.isAction) return
  traits.set(row, next)
  const was = _legTraits.get(row)
  if (was?.replyTo !== next.replyTo || was?.isAction !== next.isAction) _legBadgesFresh.add(row)
}
function legTraitsOf(m) {
  return _legTraits.get(m) || null
}
function legBadgesOf(m) {
  return _legBadges.get(m) || null
}
// true once, for the render that first lends a row badges or a room: its drawn div predates them
function legBadgesChanged(m) {
  return _legBadgesFresh.delete(m)
}
function clearLegBadges() {
  _legBadges = new WeakMap()
  _legTraits = new WeakMap()
  _standRows = new WeakSet()
  _legBadgesFresh = new Set()
}
// A moderator removes ONE platform's copy, and the copy may be a leg that folded into
// another platform's row: that row is the line too, so it carries the removal.
function carryCleared(row, m) {
  if (!m.cleared || row.cleared) return
  row.cleared = true
  row.clearedReason = m.clearedReason
}
// msgs chronological (fairMerge's order); the earliest leg stands for the rest
// `hiddenLegs`: copies a tab already dropped as dual-send duplicates (m.hidden, from the retro-fold or
// the history replay). They never stand for a line, but the row that does still takes their badges and
// colour: your twitch copy was the one dropped whenever kick's painted first, and with it went the mod+sub.
// One platform message, by its own id: a second copy of it (two history sources, a server ring that
// held the line twice) is the same line, never another leg or another row.
function legMessageKey(m) {
  return m.id ? `${legPlatform(m)}:${String(m.channel || '').toLowerCase()}:${m.id}` : ''
}
function foldSimulcastLegs(msgs, hiddenLegs) {
  const out = []
  const legs = new Map()
  const bySend = new Map() // send id -> the row standing for it
  const byMessage = new Map() // legMessageKey -> the row its first copy stands in or folded into
  const prev = _legBadges
  const lent = new WeakMap()
  const folds = new WeakMap()
  const stand = new WeakSet()
  const traits = new WeakMap()
  _legBadgesFresh = new Set()
  for (const m of msgs) {
    if (!m || m.type || typeof m.text !== 'string' || !m.time) {
      out.push(m)
      continue
    }
    // A copy of a message already placed goes where its first copy went. It used to be judged as a
    // leg: the row its twin folded into already stood for that platform, so the copy stood as a
    // second row of the send (kick's copy kept, the twitch line twice in history).
    const key = legMessageKey(m)
    const placed = key ? byMessage.get(key) : null
    if (placed) {
      carryCleared(placed, m)
      continue
    }
    if (typeof hsOriginStamp === 'function') hsOriginStamp(m)
    const standing = m.hsSendId ? bySend.get(m.hsSendId) : null
    if (standing && isSimulcastLeg(standing, m, legs)) {
      carryCleared(standing, m)
      lendBadges(standing, m, lent, prev)
      lendTraits(standing, m, traits)
      noteFoldedLeg(folds, standing, m, stand)
      if (key) byMessage.set(key, standing)
      continue
    }
    out.push(m)
    sentRoomLend(m, lent)
    if (m.hsSendId) bySend.set(m.hsSendId, m)
    if (key) byMessage.set(key, m)
  }
  for (const m of hiddenLegs || []) {
    if (!m || m.type || typeof m.text !== 'string' || !m.time) continue
    if (typeof hsOriginStamp === 'function') hsOriginStamp(m)
    const row = m.hsSendId ? bySend.get(m.hsSendId) : null
    if (row && row !== m && isSimulcastLeg(row, m, legs)) {
      noteStands(row, stand)
      lendBadges(row, m, lent, prev)
      lendTraits(row, m, traits)
    }
  }
  _legBadges = lent
  _legTraits = traits
  _foldedLegs = folds
  _standRows = stand
  return out
}
// A removal reached a buffer but may have hit a leg folded into another platform's
// row, which has no row of its own to grey. When a send is on screen the render
// folds the legs again, the row carries the removal, and the row is greyed in place.
function refoldSimulcastRows(msgsEl) {
  for (const row of msgsEl?.children || []) {
    if (row._hsMsg?.hsSendId) {
      if (typeof scheduleMergedRender === 'function') scheduleMergedRender()
      return
    }
  }
}
// The append path's question: could `m` be a leg of a line already on screen?
// Then the render decides (it knows every leg each row stands for).
function mayBeSimulcastLeg(m, rowEls) {
  if (m.type || typeof m.text !== 'string' || !m.time) return false
  if (typeof hsOriginStamp === 'function') hsOriginStamp(m)
  if (!m.hsSendId) return false
  for (let i = rowEls.length - 1, n = 0; i >= 0 && n < 600; i--, n++) {
    const r = rowEls[i]?._hsMsg
    if (r && !r.type && isSimulcastLeg(r, m, new Map())) return true
  }
  return false
}

export {
  carryEmoteImgs,
  clearLegBadges,
  foldedLegsOf,
  foldSimulcastLegs,
  legBadgesChanged,
  legBadgesOf,
  legTraitsOf,
  MT_OVERSHOOT,
  MT_RECONCILE_MS,
  mayBeSimulcastLeg,
  mergedTabSources,
  mtAppendOk,
  mtRegime,
  refoldSimulcastRows,
  rowStandsForLegs,
}
