// Which chat lines were sent THROUGH heatsync, by message id, for every viewer.
// The server records an origin row per (platform, message id) and tells the room
// (`chat:origin`) when a new one lands; the background relays it here and seeds a
// channel's last 24h. A line whose id is in the set wears [H]: born [H] when it
// renders after the origin is known, flipped in place when the origin arrives
// after the row is on screen. [H] means the same to the sender as to everyone else: the server will
// record it. A line of yours whose claim the server refused (signed out, or a 401 on the POST) keeps
// its platform tag, and one already marked [H] takes the mark back; only its send id stays, for the fold.
// Keyed by id, NEVER by text: someone else's "gm" is not yours.

const HS_ORIGIN_CAP = 20000
const hsOriginIds = new Map() // `${platform}:${id}` -> sendId ('' when none)
const hsOriginLocal = new Set() // keys of lines only THIS screen knows are ours: they fold by send id, never wear [H]
const hsOriginSeeded = {} // platform -> Map(channel -> time it may be asked again; Infinity once seeded or in flight)

function hsOriginPlat(p) {
  const s = String(p || 'twitch').toLowerCase()
  return s === 'yt' ? 'youtube' : s
}

// youtube's own message id (the innertube one the poller delivers). The page shows a fresh send at
// once under a short placeholder id of its own, so a line can arrive twice: placeholder, then this.
function hsYtRealId(id) {
  return /^Ch[\w-]{30,}$/.test(String(id || ''))
}

// the real id takes over a send claimed by a placeholder (the same line, seen again)
function hsYtSupersedes(claimedBy, echoId) {
  return !hsYtRealId(claimedBy) && hsYtRealId(echoId)
}

function hsOriginNote(platform, id, sendId, local) {
  if (!id) return
  const key = `${hsOriginPlat(platform)}:${id}`
  // the server's own word (seed, live origin) clears a local-only claim
  hsOriginLocal[local ? 'add' : 'delete'](key)
  const had = hsOriginIds.get(key)
  if (had === undefined && hsOriginIds.size >= HS_ORIGIN_CAP) hsOriginIds.delete(hsOriginIds.keys().next().value)
  // a send id once known is never lost to a later word of the same origin that carries none
  hsOriginIds.set(key, sendId ? String(sendId) : had || '')
}

// A send's echo keeps the chat it came from in m.platform; the host the user typed on is
// m.sentHost and picks ONLY the visible [T]/[K]/[Y]/[H] tag.
function stampSentHost(m, host) {
  // no host: the copy a dual-send drop keeps in the buffer, which the fold may stand for the row (the
  // EARLIEST leg stands, not the first to arrive): it takes the send's picks and no tag of its own
  if (host) m.sentHost = host === 'yt' ? 'youtube' : host
  // Your own row draws what the send shipped. Room, own and global words read back the same from
  // the row itself; a pick is the one that cannot, so the echo of that send is handed its picks.
  const sent = peekSentRefs(m.text, m.time)
  if (!sent?.picked?.length) return
  const mine = { ...m.hsEmotes }
  // a name can be anything, __proto__ included: by definition, never by `=`
  for (const n of sent.picked) {
    Object.defineProperty(mine, n, { value: sent.refs[n], enumerable: true, writable: true, configurable: true })
  }
  m.hsEmotes = mine
}

// Rows saved by older builds retagged m.platform to the send host and kept the real chat in
// m.badgePlatform. One meaning per field: put them back (idempotent, mutates + returns m).
function normalizeLegacyRetag(m) {
  if (m && m.badgePlatform !== undefined) {
    const was = m.platform || 'twitch'
    if (m.badgePlatform && m.badgePlatform !== was) {
      m.sentHost = m.sentHost || was
      m.platform = m.badgePlatform
    }
    delete m.badgePlatform
  }
  return m
}

// Stamp a row: m.hsOrigin (+ m.hsSendId) when its id is a known heatsync send.
// Never un-stamps (M5). A row that is already [H] but has no send id yet (its origin
// came without one) still takes the id when it arrives, or it would never join the
// fold and its other leg would stay a second row. The first row of a channel also
// asks for that channel's seed. Returns true when the row is [H].
function hsOriginStamp(m) {
  if (!m || m.type || !m.id) return !!m?.hsOrigin
  const plat = hsOriginPlat(m.platform)
  if (!m.hsOrigin || !m.hsSendId) {
    const sid = hsOriginIds.get(`${plat}:${m.id}`)
    if (sid !== undefined) {
      m.hsOrigin = true
      if (sid) m.hsSendId = sid
    }
  }
  if (m.hsOrigin && hsOriginLocal.has(`${plat}:${m.id}`)) m.hsOrigin = false // refused or signed out: folds, wears no [H]
  // a youtube row's `channel` is a twitch/kick hint or a literal: its origins key rides on originKey
  const rawCh = plat === 'youtube' ? m.originKey : m.channel
  const ch = rawCh ? String(rawCh).toLowerCase().replace(/^@/, '') : ''
  if (ch) {
    const seen = hsOriginSeeded[plat] || (hsOriginSeeded[plat] = new Map())
    if (Date.now() >= (seen.get(ch) ?? 0)) {
      seen.set(ch, Number.POSITIVE_INFINITY)
      hsOriginSeed(plat, ch)
    }
  }
  return !!m.hsOrigin
}

// One GET at a time through the background's api proxy (~10 channels must not trip the
// per-IP limit). The server keeps the last 24h, so a tab opened later gets the same answer.
let hsOriginQueue = Promise.resolve()
function hsOriginSeed(platform, channel) {
  const path = `/api/chat/origins?platform=${platform}&channel=${encodeURIComponent(channel)}&limit=500`
  hsOriginQueue = hsOriginQueue
    .then(() => safeSendMessage({ type: 'api_fetch', path }))
    .then((res) => {
      const list = res?.data?.origins
      if (!Array.isArray(list)) {
        hsOriginSeeded[platform].set(channel, Date.now() + 60_000) // failed: one retry a minute, on a row
        return
      }
      for (const o of list) if (o?.origin === 'heatsync') hsOriginNote(platform, o.message_id, o.send_id)
      hsOriginRepaint()
    })
    .catch(() => hsOriginSeeded[platform].set(channel, Date.now() + 60_000))
}

// After the socket reconnects: every channel already seeded is asked again, so a chat:origin
// missed during the drop is recovered (the server keeps 24h).
function hsOriginsReseed() {
  for (const [plat, seen] of Object.entries(hsOriginSeeded)) {
    for (const ch of seen.keys()) {
      seen.set(ch, Number.POSITIVE_INFINITY)
      hsOriginSeed(plat, ch)
    }
  }
}

// The origins key of a youtube tab: the @handle in its URL, lowercase, else the legacy
// /channel/UC… id; anything else (a watch?v= URL) has none. Same rule as the site's
// youtubeOriginsChannel, and the key the server records and emits rooms under.
function hsYtOriginsKey(url) {
  if (!url || typeof url !== 'string') return null
  const key = url.match(/@([\w.-]+)/)?.[1] || url.match(/\/channel\/(UC[\w-]+)/)?.[1]
  return key && key.length <= 50 ? key.toLowerCase() : null
}

// A youtube tab joins the room `youtube/<key>` (the server only emits chat:origin to joined
// rooms; youtube:subscribe joins none). The background replays channel:join on reconnect
// (joinedExtraChannels). Remembers the key per tab so its rows can be seeded under it.
const hsYtKeys = new Map() // tab/channel id -> origins key
const hsYtJoined = new Set()
function hsYtOriginRoom(channelId, url) {
  const key = hsYtOriginsKey(url)
  if (!key) return null
  hsYtKeys.set(channelId, key)
  if (!hsYtJoined.has(key)) {
    hsYtJoined.add(key)
    safeSendMessage({ type: 'ws_send', data: { type: 'channel:join', platform: 'youtube', channel: key } })
  }
  return key
}
const hsYtOriginKeyOf = (channelId) => hsYtKeys.get(channelId)

// ── our own sends: recorded server-side so every viewer sees [H] and the send counts ──
// One send id per user send, shared by every leg (the server folds legs by it).
function hsNewSendId() {
  return globalThis.crypto?.randomUUID?.() || `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

// Twitch: sent through our own auth socket, so the server never saw it. Tell it what we
// just sent (after the socket write succeeded); it matches twitch's own echo and writes
// the durable row. Fire-and-forget.
function hsTagTwitchSend(text, channel, sendId, refs) {
  if (!text || !channel) return
  safeSendMessage({
    type: 'ws_send',
    data: { type: 'chat:origin_tag', text, channel: String(channel).toLowerCase(), sendId, ...(refs ? { refs } : {}) },
  })
}

// A line's picks, told to the room BEFORE the write: the tag above comes after the send, so a viewer's copy of the line
// could land first and draw the room's emote, then the pick (the plain copy, then the christmas one). The server
// validates them against the text, publishes them keyed by our login + the text's hash and stores nothing. Nothing
// to say for a line with no picks, and a failed send leaves nothing behind but a few seconds in a viewer's memory.
function hsPendingRefsSend(text, channel, shippedRefs, platform) {
  const refs = shippedRefs ? lawStored(shippedRefs) : undefined
  if (!text || !channel || !refs) return
  safeSendMessage({
    type: 'ws_send',
    data: {
      type: 'chat:pending_refs',
      text,
      channel: String(channel).toLowerCase(),
      refs,
      ...(platform === 'kick' && { platform }),
    },
  })
}

// Kick and youtube are sent browser → platform, also unseen by the server, and twitch's server witness
// needs the send's tag to arrive first. Their own echo carries the real message id: record it (the same
// POST the site makes). Callers pass only an echo that is provably ours; once per message id.
const hsWitnessed = new Set()
// kick has no server witness for a browser send, and twitch's own witness can miss when the tag lands
// after the echo: either echo is a place the line's refs can be filed from (the server re-checks them
// against `text`, and the first writer wins). youtube's are filed by the poller only.
function hsWitnessRefs(platform, text) {
  if (platform === 'youtube' || !text || typeof peekSentRefs !== 'function') return null
  const sent = peekSentRefs(text)
  const refs = sent && lawStored(sent.refs)
  return refs ? { refs, text: sent.text } : null
}
function hsWitnessOwnEcho(platform, channel, messageId, sendId, text) {
  if (!messageId || !sendId || hsWitnessed.has(messageId)) return
  // known here the moment the line is proven ours: the fold does not wait for the server's word.
  // Known signed out, the server will only answer 401 and record nothing: the line folds but wears no [H]
  // (and there is nothing to say: the line's picks ride its ticket)
  const out = typeof hsAuthToken !== 'undefined' && hsAuthToken === false
  hsOriginNote(platform, messageId, sendId, out)
  hsOriginRepaint()
  if (!channel || out) return
  hsWitnessed.add(messageId)
  if (hsWitnessed.size > 500) hsWitnessed.delete(hsWitnessed.values().next().value)
  Promise.resolve(
    safeSendMessage({
      type: 'api_fetch',
      path: '/api/chat/origins',
      method: 'POST',
      auth: true,
      body: {
        platform,
        channel: String(channel).toLowerCase(),
        message_id: String(messageId),
        origin: 'heatsync',
        send_id: sendId,
        ...hsWitnessRefs(platform, text),
      },
    }),
  )
    .then((res) => {
      // a refused claim is taken back: the line goes on wearing its platform tag, as everyone else sees it
      if (res?.ok === false) hsOriginNote(platform, messageId, sendId, true), hsOriginRepaint()
      // told only to a session that was signed in and was refused: the one who is signed out already knows
      if (res?.ok === false && res.status === 401 && typeof hsAuthToken !== 'undefined' && hsAuthToken)
        hsSignedOutNotice()
    })
    .catch(() => {})
}

// The server refused the origin of a line you sent (401): this extension holds no session. Your own screen already
// marked the line [H], so nothing looked wrong, but the room sees a plain twitch line and your emote picks never reach
// it (dongblob, 2026-12-06: 77 refusals, three hours of lines). Say it, once an hour, in the words the panels use.
let hsSignedOutAt = 0
function hsSignedOutNotice() {
  const now = Date.now()
  if (now - hsSignedOutAt < 3_600_000) return
  hsSignedOutAt = now
  if (typeof showToast === 'function' && typeof t === 'function') showToast(t('mc_social_home_login'), 'info')
}

// Kick answered our own POST with the posted message: its id (so the echo is stamped with this send's
// id the moment it lands, whoever kick says sent it) and the login we post as, kick's own word and the
// only source the kick self name is learned from. The same origin POST an echo would make goes now.
function hsKickSendAck(slug, ack, sendId, text) {
  if (ack?.username) setSelfKickName(ack.username)
  if (sendId && typeof noteKickReply === 'function') noteKickReply(sendId, !!ack?.messageId)
  if (!ack?.messageId || !sendId) return
  hsWitnessOwnEcho('kick', slug, ack.messageId, sendId, text) // lowercases the room, notes the stamp, repaints
  // the echo may have landed first and been drawn: ask for the render that folds it now the stamp exists
  if (typeof scheduleMergedRender === 'function') scheduleMergedRender()
}

// the one DOM patch for "this row is [H] now": the mark span's class, colour, text
function hsMarkBadgeHeatsync(pb, plat = 'heatsync') {
  const hm = platformMark(plat)
  pb.className = `hs-mc-platform-badge hs-mc-pb-${hm.cls}`
  pb.style.color = hm.color
  pb.textContent = hm.label
}

// flip every on-screen row whose id just became known. Two rows on screen that now
// carry one send id are one send: the badge flip alone leaves both, so ask for the render
// that folds them (the pane only folds legs when it renders).
function hsOriginRepaint() {
  if (typeof document === 'undefined') return
  const rows = document.getElementById('hs-mc-messages')?.children
  if (!rows) return
  const sends = new Set()
  let twice = false
  for (const div of rows) {
    const m = div._hsMsg
    if (!m) continue
    const was = m.hsOrigin
    hsOriginStamp(m)
    if (!m.hsOrigin !== !was) {
      const pb = div.querySelector('.hs-mc-platform-badge')
      if (pb) hsMarkBadgeHeatsync(pb, m.hsOrigin ? 'heatsync' : m.sentHost || m.platform || 'twitch')
    }
    if (m.hsSendId) {
      if (sends.has(m.hsSendId)) twice = true
      sends.add(m.hsSendId)
    }
  }
  // a waiting line has no row for this scan to find: the render is the way it comes out, once its origin is known
  if ((twice || hsHeld.size) && typeof scheduleMergedRender === 'function') scheduleMergedRender()
}

// A line of yours that no tracked send explains (typed on another device, the phone, the site) is not drawn the
// moment its echo lands. Its [H], and the twin the other platform sends back, are one server round trip behind, and
// drawing it first meant a [T] row, a [K] row, then one taking the mark and the other leaving. It waits up to
// HS_HOLD_MS for that word (an origin for it, or the send's notice, retroFoldOwnEchoes) and is drawn once, as
// what it is; isMsgFiltered keeps the pane from drawing it meanwhile. Past the wait it draws as it always did.
const HS_HOLD_MS = 450
const hsHeld = new Set()

function hsReleaseHeld(m) {
  if (m) m.heldUntil = 0
  hsHeld.delete(m)
}

function hsHoldOwnEcho(m) {
  if (!m || m.type || m.hidden || m.sentHost) return
  m.heldUntil = Date.now() + HS_HOLD_MS
  hsHeld.add(m)
  setTimeout(() => {
    for (const h of [...hsHeld]) hsEchoHeld(h)
    if (typeof scheduleMergedRender === 'function') scheduleMergedRender()
  }, HS_HOLD_MS + 20)
}

// true while the line waits; the check itself lets go once its origin is known or the wait is over. The EARLIEST
// leg of a send is the row that stands, so a leg whose origin is known still waits while an earlier leg of the same
// words has none yet: they draw together, earliest first, and the standing row is never swapped for another
function hsEchoHeld(m) {
  if (!m?.heldUntil) return false
  const now = Date.now()
  if (now < m.heldUntil) {
    if (!hsOriginStamp(m)) return true
    for (const o of hsHeld) {
      if (o !== m && now < o.heldUntil && o.text === m.text && (o.time || 0) < (m.time || 0) && !hsOriginStamp(o))
        return true
    }
  }
  hsReleaseHeld(m)
  return false
}

// the lines still waiting, shaped like the pane's rows (no element yet), for the retro-fold
function hsHeldRows() {
  return [...hsHeld].filter(hsEchoHeld).map((m) => ({ div: null, m }))
}

// a live `chat:origin` (relayed by the background)
function hsOriginLive(msg) {
  hsOriginNote(msg.platform, msg.id, msg.sendId)
  hsOriginRepaint()
}

export {
  HS_HOLD_MS,
  hsEchoHeld,
  hsHeldRows,
  hsHoldOwnEcho,
  hsKickSendAck,
  hsMarkBadgeHeatsync,
  hsNewSendId,
  hsOriginLive,
  hsOriginNote,
  hsOriginRepaint,
  hsOriginStamp,
  hsOriginsReseed,
  hsPendingRefsSend,
  hsReleaseHeld,
  hsTagTwitchSend,
  hsWitnessOwnEcho,
  hsYtOriginKeyOf,
  hsYtOriginRoom,
  hsYtOriginsKey,
  hsYtRealId,
  hsYtSupersedes,
  normalizeLegacyRetag,
  stampSentHost,
}
