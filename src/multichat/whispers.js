// Whispers — unified chronological timeline of all whispers + DMs

const whisperTimeline = [] // { user, text, color, time, self, platform, key, status?, id? }
const whisperUsers = new Map() // key → { platform, userId, displayName, color, login? }
const WHISPER_USERS_MAX = 200
const WHISPER_TIMELINE_MAX_READ = 500 // hard cap on READ messages
const WHISPER_TIMELINE_MAX_UNREAD = 500 // hard cap on UNREAD messages
// O(1) dedup. Composite key = id when present, else user|time|text-hash so the same whisper
// arriving twice still collapses when one copy lacks an id.
const _whisperSeen = new Set()
const _WHISPER_SEEN_MAX = 2000
// Hash full whisper text (djb2). 64-char-prefix dedup collided on long
// whispers sharing an intro — one of the two silently dropped, no unread
// badge for the dropped one. Full-text hash is stable, 32-bit, fits the key.
function _hashText(s) {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return h
}
// A twitch whisper reaches handleIncomingWhisper over up to two transports:
// the server's whisper:new push (whisper_id, a uuid) and auth-irc's WHISPER line,
// whose only id is the numeric message-id tag. The id key only pairs copies of one
// transport; nothing paired irc with the push, so one whisper landed twice — two
// rows, two toasts. Pair by content instead: same sender, same text, a DIFFERENT
// transport, within 15s. The same transport repeating itself is a real repeat
// and stays.
const _WHISPER_TWIN_MS = 15000
const _whisperRecent = [] // { src, user, hash, time }
const _WHISPER_RECENT_MAX = 50
function _whisperTwinSeen(src, user, text, time) {
  const u = String(user || '').toLowerCase()
  const hash = _hashText(String(text || ''))
  const t = time || Date.now()
  const twin = _whisperRecent.some(
    (r) => r.src !== src && r.user === u && r.hash === hash && Math.abs(r.time - t) <= _WHISPER_TWIN_MS,
  )
  _whisperRecent.push({ src, user: u, hash, time: t })
  if (_whisperRecent.length > _WHISPER_RECENT_MAX) _whisperRecent.shift()
  return twin
}
// The stored timeline may hold twins from before the pairing existed. The
// loader drops the second copy: same sender, same text, within 15s, and ids
// of different shapes (irc's numeric tag vs the uuid) or no ids at all. Two
// uuids or two numerics 15s apart are the same transport repeating — kept.
function _whisperIdShape(id) {
  const s = String(id || '')
  if (!s) return 'none'
  return /^\d+$/.test(s) ? 'num' : 'uuid'
}
function _whisperTimelineHasTwin(list, msg) {
  const u = String(msg.user || '').toLowerCase()
  const t = msg.time || 0
  return list.some((m) => {
    if (m.text !== msg.text) return false
    if (m.time === msg.time) return true
    if (msg.self || m.self || msg.platform !== 'twitch' || m.platform !== 'twitch') return false
    if (String(m.user || '').toLowerCase() !== u || Math.abs((m.time || 0) - t) > _WHISPER_TWIN_MS) return false
    const a = _whisperIdShape(m.id)
    return a !== _whisperIdShape(msg.id) || a === 'none'
  })
}
function _whisperDedupKey(platform, id, user, time, text) {
  if (id) return `${platform}:${id}`
  return `${platform}|${(user || '').toLowerCase()}|${time || 0}|${_hashText(text || '')}`
}
function _whisperMarkSeen(key) {
  if (_whisperSeen.has(key)) return true
  _whisperSeen.add(key)
  if (_whisperSeen.size > _WHISPER_SEEN_MAX) {
    // Drop the oldest insertion (Set preserves insertion order)
    const it = _whisperSeen.values().next()
    if (!it.done) _whisperSeen.delete(it.value)
  }
  return false
}

// Trim oldest READ messages once read-count exceeds cap, and oldest UNREAD
// messages once unread-count exceeds its own cap. Self-sent messages count
// as read (we wrote them).
function trimWhisperTimeline() {
  const lastViewed = seenAt.whispers
  // --- read eviction ---
  let readCount = 0
  for (const m of whisperTimeline) {
    if (m.self || m.time <= lastViewed) readCount++
  }
  let toRemove = readCount - WHISPER_TIMELINE_MAX_READ
  if (toRemove > 0) {
    for (let i = 0; i < whisperTimeline.length && toRemove > 0; ) {
      const m = whisperTimeline[i]
      if (m.self || m.time <= lastViewed) {
        whisperTimeline.splice(i, 1)
        toRemove--
      } else {
        i++
      }
    }
  }
  // --- unread eviction ---
  let unreadCount = 0
  for (const m of whisperTimeline) {
    if (!m.self && m.time > lastViewed) unreadCount++
  }
  let toRemoveUnread = unreadCount - WHISPER_TIMELINE_MAX_UNREAD
  if (toRemoveUnread <= 0) return
  for (let i = 0; i < whisperTimeline.length && toRemoveUnread > 0; ) {
    const m = whisperTimeline[i]
    if (!m.self && m.time > lastViewed) {
      whisperTimeline.splice(i, 1)
      toRemoveUnread--
    } else {
      i++
    }
  }
}
function whisperUsersSet(key, value) {
  whisperUsers.set(key, value)
  if (whisperUsers.size > WHISPER_USERS_MAX) {
    whisperUsers.delete(whisperUsers.keys().next().value)
  }
}
// the rows the tab draws: the newest of the timeline (the group read marks count what is on screen by the same number)
const WHISPER_DRAWN_ROWS = 150
let lastWhisperKey = null // for /r — last person involved in a whisper
// Explicitly armed via the ↩ reply button. /r prefers this over lastWhisperKey
// and, unlike lastWhisperKey, is never overwritten by an incoming whisper —
// only by a new ↩ click or by clearing once the armed /r send resolves.
let armedReplyKey = null
let whisperDmsLoaded = false
let selfWhisperColor = null // current user's Twitch color

// The whispers-tab usage line. /w is a twitch whisper, so a viewer with no twitch
// identity (kick/youtube only) is told about heatsync DMs first, not a command
// that can't work for them.
function whisperHint() {
  const hasTwitch = !!(currentUsername || (typeof authState !== 'undefined' && authState?.nick))
  return t(hasTwitch ? 'mc_whisper_hint' : 'mc_whisper_hint_dm')
}

// What the empty whispers tab says. Signed out of heatsync, twitch whispers still work (the browser's own twitch
// login) but dms do not: it says which of the two is missing instead of a command line that cannot work yet.
function whisperEmptyText() {
  if (hsAuthToken) return whisperHint()
  const hasTwitch = !!(currentUsername || (typeof authState !== 'undefined' && authState?.nick))
  return t(hasTwitch ? 'mc_whisper_empty_out' : 'mc_whisper_need_twitch')
}

// Resolve own color from IRC buffers, chat DOM, or Twitch cookie color
function resolveSelfColor() {
  if (selfWhisperColor) return
  const me = (currentUsername || '').toLowerCase()
  if (!me) return
  // Check IRC message buffers for our own messages (they contain our color)
  if (typeof irc !== 'undefined' && irc?.channels) {
    for (const [, buf] of irc.channels) {
      const msgs = buf.getAll ? buf.getAll() : []
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].user?.toLowerCase() === me && msgs[i].color) {
          selfWhisperColor = msgs[i].color
          return
        }
      }
    }
  }
  // Check DOM for our username color
  try {
    const el = document.querySelector(`.chat-author__display-name[data-a-user="${me}"]`)
    if (el) {
      selfWhisperColor = el.style.color || getComputedStyle(el).color
      return
    }
  } catch (e) {
    warn('selfWhisperColor DOM probe failed:', e?.message)
  }
}

// The inbox on this device, one list per login: a twitch whisper belongs to the twitch account it was sent from or
// to, a heatsync dm to the heatsync account, and neither is read under another. What is kept: the newest messages of
// each conversation and the other person's name and colour, until trimmed, so the tab is still there after a reload.
let whisperLogins = null // { twitch, heatsync }: the ids of what memory holds ('' = none); null until read
let whisperLoadRun = 0
const whisperKeyFor = (platform, id) => `hs_whispers_v3:${platform}:${id}`

// The one list older builds kept names no side of its own. It goes once, to the first twitch login that reads it,
// and the old keys are removed once its rows are written. Only its twitch rows: a heatsync account's dms are the
// server's to send again.
function whisperOldLists(stored) {
  const v2 = stored.hs_whispers_v2
  const v1 = { timeline: [], users: {} }
  for (const [key, conv] of Object.entries(stored.hs_whispers || {})) {
    if (!conv?.msgs) continue
    const platform = conv.platform || (key.startsWith('hs:') ? 'heatsync' : 'twitch')
    v1.users[key] = { platform, userId: conv.userId, displayName: conv.displayName, color: conv.color || '' }
    for (const m of conv.msgs) {
      v1.timeline.push({
        user: m.self ? 'you' : m.user,
        text: m.text,
        color: m.color || '',
        time: m.time,
        self: !!m.self,
        platform,
        key,
      })
    }
  }
  return [v2, v1].filter(Boolean).map((data) => ({
    timeline: (data.timeline || []).filter((m) => m.platform === 'twitch'),
    users: Object.fromEntries(Object.entries(data.users || {}).filter(([, u]) => u.platform === 'twitch')),
    lastKey: data.lastKey?.startsWith('twitch:') ? data.lastKey : null,
  }))
}

async function whisperViewer() {
  const [tw, who] = await Promise.all([
    safeSendMessage({ type: 'twitch_viewer_id' }),
    browser.storage.local.get(['user_info']),
  ])
  // null: it could not be read (no reply, a refused cookie read), so nothing is known to have changed
  return { twitch: tw ? tw.id : null, heatsync: who.user_info?.id ? String(who.user_info.id) : '' }
}

let _whisperSaveTimer = null
function whisperSaveDebounced() {
  if (_whisperSaveTimer) cleanup.clearTimeout(_whisperSaveTimer)
  _whisperSaveTimer = cleanup.setTimeout(saveWhispers, 500)
}

/** true once written */
async function saveWhispers() {
  if (!whisperLogins) return false // whose list this is is not known yet: the read writes what arrived before it
  try {
    trimWhisperTimeline()
    const out = {}
    for (const [platform, id] of Object.entries(whisperLogins)) {
      if (!id) continue
      out[whisperKeyFor(platform, id)] = {
        timeline: whisperTimeline.filter((m) => m.platform === platform && !m.unkept),
        users: Object.fromEntries([...whisperUsers].filter(([, u]) => u.platform === platform && !u.unkept)),
        lastKey:
          whisperUsers.get(lastWhisperKey)?.platform === platform && !whisperUsers.get(lastWhisperKey).unkept
            ? lastWhisperKey
            : null,
      }
    }
    await browser.storage.local.set(out)
    return true
  } catch (e) {
    warn('whispers save failed:', e?.message)
    return false
  }
}

function loadWhispers() {
  const run = ++whisperLoadRun
  whisperViewer()
    .then(async (me) => {
      const keys = Object.entries(me)
        .filter(([, id]) => id)
        .map(([platform, id]) => whisperKeyFor(platform, id))
      const stored = keys.length ? await browser.storage.local.get(keys) : {}
      let old = []
      if (me.twitch) {
        old = whisperOldLists(await browser.storage.local.get(['hs_whispers_v2', 'hs_whispers']))
      }
      if (run !== whisperLoadRun) return // the login changed again while this read
      const heldBeforeRead = whisperTimeline.length
      whisperLogins = me
      for (const data of [...Object.values(stored), ...old]) {
        for (const msg of data?.timeline || []) {
          if (!_whisperTimelineHasTwin(whisperTimeline, msg)) whisperTimeline.push(msg)
        }
        for (const [key, u] of Object.entries(data?.users || {})) {
          if (!whisperUsers.has(key)) whisperUsers.set(key, u)
        }
        if (data?.lastKey) lastWhisperKey = data.lastKey
      }
      whisperTimeline.sort((a, b) => a.time - b.time)
      // the old keys go only after their rows are written under this login
      if (old.length) {
        if (await saveWhispers()) await browser.storage.local.remove(['hs_whispers_v2', 'hs_whispers'])
      } else if (heldBeforeRead) whisperSaveDebounced()

      // Re-derive latestAt from any unread on disk so red-dot survives boot.
      const newest = whisperTimeline.reduce((mx, m) => (!m.self && m.time > mx ? m.time : mx), 0)
      if (newest > 0) noteSeenEvent('whispers', newest)
      refreshSeenBadges()
    })
    .catch((e) => warn('whispers load failed:', e?.message))
}

/** Another login: what is held goes to its own lists, memory empties, the new login's are read. */
function whisperAccountChanged() {
  if (!whisperLogins) return void (whisperLoadRun && loadWhispers())
  if (_whisperSaveTimer) cleanup.clearTimeout(_whisperSaveTimer)
  saveWhispers()
  // twitch rows that arrived while no login could be read belong to no list: they stay on screen, never written
  const unowned = whisperLogins.twitch ? [] : whisperTimeline.filter((m) => m.platform === 'twitch')
  const unownedUsers = unowned.map((m) => [m.key, whisperUsers.get(m.key)])
  whisperLogins = null
  whisperTimeline.length = 0
  whisperUsers.clear()
  _whisperSeen.clear()
  _whisperRecent.length = 0
  dmThreads.clear()
  dmListAt = 0
  lastWhisperKey = null
  armedReplyKey = null
  whisperDmsLoaded = false
  whisperServerLoaded = false
  for (const m of unowned) {
    m.unkept = true
    whisperTimeline.push(m)
    if (m.id) _whisperMarkSeen(_whisperDedupKey('twitch', m.id))
  }
  for (const [key, u] of unownedUsers) if (u) whisperUsers.set(key, { ...u, unkept: true })
  loadWhispers()
  if (currentTab === 'whispers') renderWhispersTab()
}

/** A twitch account switched in another tab is heard by nobody here: the tab's opening asks who it is. */
async function whisperCheckLogins() {
  if (!whisperLogins) return
  const me = await whisperViewer()
  const twitchChanged = me.twitch !== null && me.twitch !== whisperLogins?.twitch
  if (whisperLogins && (twitchChanged || me.heatsync !== whisperLogins.heatsync)) {
    whisperAccountChanged()
  }
}

function handleIncomingWhisper(msg) {
  // The `whispers` switch lives here, at the chokepoint, because TWO
  // transports reach this function and neither was gated on it:
  // auth-irc.js's WHISPER line (gated on irc-twitch, not on whispers) and the
  // server's dm_new push (ungated). One check here covers both: a user who
  // switched whispers off gets none.
  if (gateAtBoot('whispers') === false) return
  // Blocked users can't reach you via Twitch whisper — no timeline entry, no
  // red-dot/badge, no popup. (These are Twitch whispers, not HeatSync DMs,
  // so there is no server-side gate like DMs have.) Checked BEFORE the
  // dedup mark so unblocking mid-session lets a later re-delivery surface.
  if (typeof isUserBlocked === 'function' && isUserBlocked(msg.user, 'twitch')) return
  // O(1) dedup that also collapses a copy that arrives twice when its id is missing
  if (_whisperMarkSeen(_whisperDedupKey('twitch', msg.id, msg.user, msg.time, msg.text))) return
  // irc carries a different id for the same whisper — pair it by content
  if (_whisperTwinSeen(msg.src, msg.user, msg.text, msg.time)) return

  const key = `twitch:${msg.user.toLowerCase()}`
  whisperUsersSet(key, {
    platform: 'twitch',
    userId: msg.userId,
    displayName: msg.user,
    color: msg.color,
    login: msg.login || '',
  })

  whisperTimeline.push({
    user: msg.user,
    // the sender's login, the key chat's colour cache is read by; rows saved before this carry none
    login: msg.login || '',
    text: msg.text,
    color: msg.color,
    time: msg.time,
    self: false,
    platform: 'twitch',
    key,
    id: msg.id || '',
    // whose emotes the words may read as (the sender's own set); rows saved before this carry none
    userId: msg.userId ? String(msg.userId) : '',
  })
  trimWhisperTimeline()
  lastWhisperKey = key

  noteSeenEvent('whispers', msg.time || Date.now())
  if (currentTab === 'whispers') {
    bumpSeen('whispers')
    renderWhispersTab()
  } else {
    // a whisper to you is a row in the chat on screen, never a popup; force: past the old inline-dm switch
    injectInlineNotif(
      'dm',
      {
        type: 'inline-dm',
        user: msg.user,
        login: msg.login || '',
        userId: msg.userId,
        text: msg.text,
        color: msg.color,
        time: msg.time,
        platform: 'twitch',
      },
      { force: true },
    )
  }
  whisperSaveDebounced()
}

// The server's whisper:new push, relayed by background as dm_new with
// platform twitch, in the chokepoint's shape. Its id is twitch's whisper id
// (external_message_id) so a replayed push dedups on it;
// routing it through handleIncomingDm would key on the hs row id and double it.
function handleServerWhisperPush(data) {
  handleIncomingWhisper({
    user: data.from_display_name || data.from_twitch_login || 'unknown',
    login: String(data.from_twitch_login || '').toLowerCase(),
    userId: data.from_twitch_id,
    text: data.content,
    color: data.from_color || '',
    time: data.created_at ? new Date(data.created_at).getTime() : Date.now(),
    id: data.external_message_id || data.id || '',
    src: 'server',
  })
}

// A whisper YOU sent, echoed by the server to every socket of yours (whisper:sent), the one that sent it included.
// A send made here already drew its own row (sendWhisperMessage, no id yet): that row takes the server's id and
// nothing is added. One sent from the site or another browser is drawn here, once (the id key), with no toast or
// badge. The frame names the recipient by twitch id only, so a person with no conversation in this panel is left to
// the site's whispers page rather than drawn under a made-up name.
const _WHISPER_SENT_MATCH_MS = 60000
function handleSentWhisper(data) {
  if (!data?.id || !data.to_twitch_id || !data.content) return
  if (gateAtBoot('whispers') === false) return
  if (_whisperMarkSeen(_whisperDedupKey('twitch-sent', data.id))) return
  let key = ''
  for (const [k, u] of whisperUsers) {
    if (u.platform === 'twitch' && String(u.userId) === String(data.to_twitch_id)) {
      key = k
      break
    }
  }
  if (!key) return
  const time = data.created_at ? new Date(data.created_at).getTime() : Date.now()
  const id = String(data.id)
  const mine = whisperTimeline.find(
    (m) =>
      m.self &&
      m.platform === 'twitch' &&
      m.key === key &&
      !m.id &&
      m.status !== 'failed' &&
      String(m.text).trim() === data.content &&
      Math.abs(m.time - time) <= _WHISPER_SENT_MATCH_MS,
  )
  if (mine) mine.id = id
  else {
    whisperTimeline.push({
      user: 'you',
      text: data.content,
      color: '',
      time,
      self: true,
      platform: 'twitch',
      key,
      status: 'sent',
      id,
    })
    trimWhisperTimeline()
    lastWhisperKey = key
    if (currentTab === 'whispers') renderWhispersTab()
  }
  whisperSaveDebounced()
}

// the background relays whisper:sent as whisper_sent; its own listener, like seen-state's, so social.js stays small
try {
  const hub = /** @type {any} */ (cleanup)
  hub.addListener(chrome.runtime?.onMessage, (msg) => {
    if (msg?.type === 'whisper_sent' && msg.data) handleSentWhisper(msg.data)
    else if (msg?.type === 'dm_sent' && msg.data) handleSentDm(msg.data)
    else if (msg?.type === 'inbox_read') handleInboxRead()
  })
} catch {}

// A dm you sent from another client of yours (dm:sent, relayed as dm_sent), drawn here once. A send made in this
// panel has drawn its own row (no id yet): that row takes the server's id and nothing is added. The frame names
// the recipient by id only, so a person this panel has no conversation with yet is read from the server at the
// next whispers draw instead of being drawn under a made-up name.
function handleSentDm(data) {
  if (!data?.id || !data.to_user_id || !data.content) return
  if (gateAtBoot('whispers') === false) return
  const id = String(data.id)
  if (_whisperMarkSeen(_whisperDedupKey('heatsync', id))) return
  const key = `hs:${data.to_user_id}`
  if (!whisperUsers.has(key)) {
    whisperDmsLoaded = false
    if (currentTab === 'whispers') renderWhispersTab()
    return
  }
  const time = data.created_at ? new Date(data.created_at).getTime() : Date.now()
  const mine = whisperTimeline.find(
    (m) =>
      m.self &&
      m.platform === 'heatsync' &&
      m.key === key &&
      !m.id &&
      m.status !== 'failed' &&
      String(m.text).trim() === data.content &&
      Math.abs(m.time - time) <= _WHISPER_SENT_MATCH_MS,
  )
  if (mine) mine.id = id
  else {
    whisperTimeline.push({
      user: 'you',
      text: data.content,
      color: '',
      time,
      self: true,
      platform: 'heatsync',
      key,
      status: 'sent',
      id,
      ...dmRowRefs(data.emote_refs, data.content),
    })
    whisperTimeline.sort((a, b) => a.time - b.time)
    trimWhisperTimeline()
    lastWhisperKey = key
    if (currentTab === 'whispers') renderWhispersTab()
  }
  whisperSaveDebounced()
}

// Something of yours was read on another client (dm:read, inbox:read). The whispers dot here is the whispers
// seen mark, which a thread read elsewhere does not move (only the site's inbox view does). The server's count
// of what is still unread decides: none left, the dot comes down here and on every other client; some left, it stays.
let _inboxReadTimer = null
function handleInboxRead() {
  if (!hsAuthToken || !hasUnseen('whispers')) return
  if (_inboxReadTimer) cleanup.clearTimeout(_inboxReadTimer)
  // a thread read and the inbox cleared come as a burst
  _inboxReadTimer = cleanup.setTimeout(async () => {
    _inboxReadTimer = null
    const resp = await apiFetch('/api/inbox/unread')
    if (resp?.ok && resp.data?.total === 0 && hasUnseen('whispers')) bumpSeen('whispers')
  }, 1000)
}

// a heatsync DM deleted on another client leaves this timeline too
function dropDmFromTimeline(messageId) {
  const id = String(messageId || '')
  if (!id) return 0
  let n = 0
  for (let i = whisperTimeline.length - 1; i >= 0; i--) {
    const w = whisperTimeline[i]
    if (w.platform === 'heatsync' && w.id === id) {
      whisperTimeline.splice(i, 1)
      n++
    }
  }
  if (n && currentTab === 'whispers') renderWhispersTab()
  return n
}

function handleIncomingDm(data) {
  const time = data.created_at ? new Date(data.created_at).getTime() : Date.now()
  if (_whisperMarkSeen(_whisperDedupKey('heatsync', data.id, data.from_display_name, time, data.content))) return
  const key = `hs:${data.from_user_id}`
  const refs = dmRowRefs(data.emote_refs, data.content)
  whisperUsersSet(key, {
    platform: 'heatsync',
    userId: data.from_user_id,
    displayName: data.from_display_name,
    color: data.from_color || '',
  })

  whisperTimeline.push({
    user: data.from_display_name,
    text: data.content,
    color: data.from_color || '',
    time,
    self: false,
    platform: 'heatsync',
    key,
    id: data.id || '',
    ...refs,
  })
  trimWhisperTimeline()
  lastWhisperKey = key

  noteSeenEvent('whispers', time)
  if (currentTab === 'whispers') {
    bumpSeen('whispers')
    renderWhispersTab()
  } else {
    injectInlineNotif(
      'dm',
      {
        type: 'inline-dm',
        user: data.from_display_name,
        userId: data.from_user_id,
        text: data.content,
        color: data.from_color || '',
        time,
        platform: 'heatsync',
        ...refs,
      },
      { force: true },
    )
  }
  whisperSaveDebounced()
}

// ── live threaded DMs (server dm:message / dm:thread-update / dm:typing) ──────
// Background shapes the frame; these only decide what the whispers tab does.

// A message in a thread. Your own sends echo back here — skip them (the local
// echo already drew the line, and handleIncomingDm would paint it as incoming).
function handleDmThreadMessage(data) {
  // a line in a group thread is the group's (dm-groups.js), never a 1:1 "bob → you"; it takes your own echo too
  if (data && dmGroupRoute(data)) return
  if (!data || String(data.from_user_id) === String(hsCurrentUserId)) return
  handleIncomingDm(data)
}

// A thread moved (the frame names it): the group list is asked again at most every 30s, and only the named thread's
// lines are read when it is new (dm-groups.js); the 1:1 list is not read again, a line of it comes in its own frame and
// a missed one is the socket-gap catch-up below. The open tab redraws, debounced, because a message sends dm:message
// AND dm:thread-update back to back.
let _dmThreadRefreshTimer = null
function handleDmThreadUpdate(threadId) {
  dmGroupsThreadMoved(threadId)
    .then((read) => {
      if (read && currentTab === 'whispers') renderWhispersTab()
    })
    .catch(() => {})
  if (currentTab !== 'whispers') return
  clearTimeout(_dmThreadRefreshTimer)
  _dmThreadRefreshTimer = setTimeout(() => {
    if (currentTab === 'whispers') renderWhispersTab()
  }, 1500)
}

// The socket was down long enough to miss pushes: the dm list read before is suspect. The next whispers render asks
// /api/dm again, and the open tab does it now.
// The socket was down long enough to miss account pushes (the worker says ws_gap after it reads its own lists): this
// panel reads its copies again, the synced settings, the read marks and the dm list.
function hsCatchUpPanel() {
  seedUiStateFromServer()
  loadSeenState()
  hsWhispersGap()
}

function hsWhispersGap() {
  whisperDmsLoaded = false
  whisperServerLoaded = false
  if (currentTab === 'whispers') renderWhispersTab()
}

// Someone you talk to is typing. A trailing "name …" row on the open whispers
// tab; the next render (or the timeout) removes it. Strangers are ignored — the
// row needs a name.
const WHISPER_TYPING_MS = 6000
function handleDmTyping(userId, threadId) {
  if (String(userId) === String(hsCurrentUserId)) return
  if (dmGroupTyping(userId, threadId)) return
  const who = whisperUsers.get(`hs:${userId}`)
  const msgsEl = currentTab === 'whispers' ? document.getElementById('hs-mc-messages') : null
  if (!who?.displayName || !msgsEl) return
  const key = `hs:${userId}`
  for (const old of msgsEl.querySelectorAll('.hs-dm-typing')) if (old.dataset.key === key) old.remove()
  const row = document.createElement('div')
  row.className = 'hs-mc-empty hs-dm-typing'
  row.dataset.key = key
  row.textContent = `${who.displayName} …`
  msgsEl.appendChild(row)
  setTimeout(() => row.remove(), WHISPER_TYPING_MS)
}

// Direct whisper using the page's twitch.tv session. Sends from whichever
// Twitch acct is logged in on twitch.tv, independent of any HS JWT.
//
// Must ride Twitch's OWN Apollo client (MAIN-world apolloMutate). A direct
// gql.twitch.tv POST — even with a freshly-minted Client-Integrity JWT — gets
// rejected as "failed integrity check"; the token only validates when attached
// via Apollo's link chain (fingerprint + session correlation). The SendWhisper
// Document is loaded from Twitch's webpack by searchTerm. Mirrors _followMutation.
async function sendTwitchWhisperDirect(toUserId, message) {
  const { loggedIn } = await getTwitchLoginAsync()
  if (!loggedIn) return { ok: false, noToken: true }
  const nonce = crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`
  const variables = { input: { recipientUserID: String(toUserId), message: String(message), nonce } }
  const result = await apolloMutate({ searchTerm: 'SendWhisper', variables, resultField: 'sendWhisper' })
  if (result?.ok) return { ok: true }
  const errMsg = String(result?.error || t('mc_misc_whisper_failed'))
  return { ok: false, error: errMsg, integrity: /integrity/i.test(errMsg) }
}

// Whisper send: heatsync server proxy (Helix /helix/whispers with the user's
// stored Twitch OAuth + user:manage:whispers scope) is the primary path —
// ToS-clean and works from any origin since it doesn't need Client-Integrity.
//
// Direct GQL fallback only runs on twitch.tv pages where the MAIN-world proxy
// can mint a Client-Integrity JWT. Off twitch.tv (kick.com, youtube.com) the
// integrity service rejects mutations as "failed integrity check" no matter
// what, so the fallback is structurally dead and we short-circuit it to
// surface the real proxy error (usually "log in to heatsync" / "link twitch")
// instead of a misleading integrity message.
//
// On-twitch fallback still covers: (1) heatsync server unreachable, (2) the
// user's heatsync-linked Twitch account differs from the active twitch.tv
// session and they want to whisper-from the active session.
async function sendTwitchWhisper(toUserId, message) {
  const onTwitch = _isOnTwitchPage()

  let serverResp = null
  let serverThrew = false
  try {
    serverResp = await apiFetch('/api/twitch/whisper', {
      method: 'POST',
      body: { toUserId, message },
    })
    if (serverResp?.ok) return { ok: true }
  } catch (_) {
    serverThrew = true
  }

  const respStatus = Number(serverResp?.status) || 0
  const respError = String(serverResp?.error || '')
  const isAuthFail = respStatus === 401 && /no twitch token|not authenticated|re-login/i.test(respError)
  // Distinct from auth: the account is logged in but its twitch OAuth is missing
  // the user:manage:whispers scope. The server flags this structurally — the old
  // regex missed it (says "re-link", not "re-login"), so it fell through to a
  // generic "retry" that just re-hit the same failing endpoint forever. Needs a
  // relink-with-scope CTA, not a retry.
  // Belt-and-braces: also classify by error text — live responses have carried
  // the "re-link" message without the structural flag (and non-401 statuses),
  // which fell through to the dead-end generic retry span.
  const needsRelink =
    (respStatus === 401 && (serverResp?.relink_required || serverResp?.scope_pack === 'whispers')) ||
    /re-?link/i.test(respError)

  // Off twitch.tv: direct GQL can't get integrity, so don't pretend to retry.
  // Surface the real proxy error — actionable for the user.
  if (!onTwitch) {
    if (needsRelink) {
      const emsg = respError || t('mc_whisper_not_enabled')
      showToast(emsg, 'error')
      return { ok: false, error: emsg, errorKind: 'relink' }
    }
    if (isAuthFail) {
      // the heatsync route has no twitch token, and off twitch.tv there is no fallback: what
      // sends a whisper is the browser's own twitch session, which only a twitch.tv tab has
      showToast(t('mc_whisper_open_twitch'), 'error')
      return { ok: false, error: t('mc_whisper_open_twitch'), errorKind: 'auth' }
    }
    if (serverThrew || respStatus >= 500 || !serverResp) {
      const msg = t('mc_misc_hs_unreachable')
      showToast(t('mc_whisper_failed', [msg]), 'error')
      return { ok: false, error: msg, errorKind: 'server' }
    }
    const errText = respError || t('mc_misc_twitch_error', [String(respStatus)])
    showToast(t('mc_whisper_failed', [errText]), 'error')
    return { ok: false, error: errText }
  }

  // On twitch.tv: direct GQL fallback. Integrity mintable here.
  try {
    const direct = await sendTwitchWhisperDirect(toUserId, message)
    if (direct.ok) return { ok: true }
    if (direct.noToken) {
      showToast(t('mc_whisper_twitch_login'), 'error')
      return { ok: false, error: t('mc_misc_no_twitch_session'), errorKind: 'auth' }
    }
    // The GQL fallback failed too — but if the PROXY already told us why
    // (twitch OAuth missing user:manage:whispers), that's the only error the
    // user can act on. Surfacing the fallback's internals instead
    // ("apollo client or webpack module not found") buried the fix behind a
    // dead-end retry: the off-twitch branch above gets this right, on-twitch
    // skipped straight past it. Prefer the actionable reason + relink CTA.
    if (needsRelink) {
      const emsg = respError || t('mc_whisper_not_enabled')
      showToast(emsg, 'error')
      return { ok: false, error: emsg, errorKind: 'relink' }
    }
    showToast(t('mc_whisper_failed', [direct.error || t('mc_common_unknown')]), 'error')
    return { ok: false, error: direct.error || t('mc_common_unknown') }
  } catch (e) {
    if (needsRelink) {
      const emsg = respError || t('mc_whisper_not_enabled')
      showToast(emsg, 'error')
      return { ok: false, error: emsg, errorKind: 'relink' }
    }
    showToast(t('mc_whisper_failed', [e.message]), 'error')
    return { ok: false, error: e.message }
  }
}

// One id per dm line (the server runs a send carrying it once, site: server/lib/dm-send-once.ts). The id belongs to
// the line until it goes up: a refused or lost send, sent again, reuses it; other words or another person get their own.
const hsDmPending = new Map()
const HS_DM_PENDING_MAX = 20
function hsDmSendId(line) {
  let id = hsDmPending.get(line)
  if (!id) {
    id = crypto.randomUUID()
    hsDmPending.set(line, id)
    if (hsDmPending.size > HS_DM_PENDING_MAX) hsDmPending.delete(hsDmPending.keys().next().value)
  }
  return id
}

// `opts.box` is the composer the line was typed in (its picks go with a dm); `opts.refs` are a retried
// line's own, kept with it so the same words go out with the same pictures.
async function sendWhisperMessage(key, text, opts = {}) {
  const userInfo = whisperUsers.get(key)
  if (!userInfo) {
    showToast(t('mc_whisper_unknown_user'), 'error')
    return
  }

  // Optimistic: show message with pending status. Reference kept so we can
  // flip status to 'sent' or 'failed' once the network resolves.
  const sendId = `out_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  // a heatsync dm ships the emotes the law says it may (no room); twitch's whisper api carries text only
  let shipped = null
  if (key.startsWith('hs:') && !opts.refs) shipped = dmRefsShip(text, opts.box || null)
  if (shipped?.text) text = shipped.text
  const wireRefs = key.startsWith('hs:') ? opts.refs || shipped?.refs : undefined
  const rowRefs = wireRefs ? dmRefsClean(wireRefs, text) : null
  /** @type {Record<string, any>} */
  const msg = {
    user: 'you',
    text,
    color: '#ffffff',
    time: Date.now(),
    self: true,
    platform: userInfo.platform,
    key,
    status: 'pending',
    sendId,
    ...(rowRefs && { refs: rowRefs }),
  }
  if (shipped) lawNoteSent(shipped.used) // the line is leaving: its emotes are what you used
  whisperTimeline.push(msg)
  trimWhisperTimeline()
  lastWhisperKey = key

  // Outgoing whispers get no server echo, so the only way the sender sees their
  // own message off the whispers tab is an inline row — mirror the incoming
  // path's else-branch. Without this a /r from a channel tab
  // stored the message silently and the user couldn't tell anything sent.
  // outgoing:true flips the render to "► recipient" (see main.js inline-dm).
  // force: shown whatever the inline-dm switch says. A whisper that comes in is forced the same way: there is no
  // popup and no switch, the row is how one is shown.
  /** @type {Record<string, any>|null} */
  let inlineEcho = null
  if (currentTab === 'whispers') renderWhispersTab()
  else if (!key.startsWith('hsg:')) {
    inlineEcho = {
      type: 'inline-dm',
      outgoing: true,
      user: userInfo.displayName || key,
      userId: userInfo.userId,
      text,
      color: userInfo.color,
      time: msg.time,
      platform: userInfo.platform,
      sendId,
      ...(rowRefs && { refs: rowRefs }),
    }
    injectInlineNotif('dm', inlineEcho, { force: true })
  }
  whisperSaveDebounced()

  let ok = false
  let errMsg = ''
  let errorKind = ''
  try {
    if (key.startsWith('twitch:')) {
      const resp = await sendTwitchWhisper(userInfo.userId, text)
      ok = !!resp.ok
      errMsg = resp.error || ''
      errorKind = resp.errorKind || ''
    } else if (key.startsWith('hsg:')) {
      const resp = await dmGroupSend(key, text)
      ok = resp.ok
      errMsg = resp.error || (ok ? '' : t('mc_misc_unknown_error'))
      if (!ok && resp.status === 401) errorKind = 'auth'
    } else if (key.startsWith('hs:')) {
      const toUserId = key.slice(3)
      const line = `${toUserId}\n${text}`
      const resp = await apiFetch('/api/dm', {
        method: 'POST',
        body: { toUserId, content: text, sendId: hsDmSendId(line), ...(wireRefs && { emoteRefs: wireRefs }) },
      })
      ok = !!resp.ok
      if (ok) hsDmPending.delete(line)
      errMsg = resp.error || (ok ? '' : t('mc_misc_unknown_error'))
      if (!ok && resp?.status === 401) errorKind = 'auth'
      // DMs need a follow in BOTH directions. Being told that with no way to
      // act on it is a dead end — the row grows a follow button that follows
      // them and re-sends. Keyed on the server's code, never its prose.
      else if (!ok && resp?.code === 'mutual_follow_required') errorKind = 'follow'
    }
  } catch (e) {
    ok = false
    errMsg = e.message
  }

  // Mutate the original push (still referenced by sendId) so re-renders pick up state.
  msg.status = ok ? 'sent' : 'failed'
  // The inline receipt must not keep claiming a send that failed.
  if (!ok && inlineEcho) {
    inlineEcho.failed = true
    inlineEcho.error = errMsg
    // The strike-through said "failed"; the reason lived only on the whispers
    // tab. Same mark as a command receipt, on the row you are looking at.
    for (const el of document.querySelectorAll(`[data-send-id="${sendId}"]`)) {
      el.classList.add('hs-whisper-failed')
      const mark = document.createElement('span')
      mark.className = 'hs-cmd-mark hs-cmd-fail'
      mark.textContent = ` ✗${errMsg ? ` ${errMsg}` : ''}`
      el.appendChild(mark)
    }
  }
  if (!ok) {
    msg.error = errMsg
    if (errorKind) msg.errorKind = errorKind
  }
  if (currentTab === 'whispers') renderWhispersTab()
  whisperSaveDebounced()
  return ok
}

// Auto-retry queued auth-failed whispers when auth comes back online.
// Bound to storage.onChanged on first call; safe to call repeatedly.
function retryAuthFailedWhispers() {
  const failed = whisperTimeline.filter(
    (m) => m.status === 'failed' && (m.errorKind === 'auth' || m.errorKind === 'relink') && m.sendId,
  )
  if (!failed.length) return
  log(`[whispers] auth restored — retrying ${failed.length} queued send(s)`)
  // Stagger retries so we don't burst the helix endpoint.
  failed.forEach((m, i) => {
    cleanup.setTimeout(() => retryWhisperSend(m.sendId), i * 250)
  })
}

async function retryWhisperSend(sendId) {
  const idx = whisperTimeline.findIndex((m) => m.sendId === sendId)
  if (idx < 0) return
  const old = whisperTimeline[idx]
  if (old.status !== 'failed') return
  // Remove the failed entry — sendWhisperMessage will push a fresh pending one.
  whisperTimeline.splice(idx, 1)
  await sendWhisperMessage(old.key, old.text, { refs: old.refs })
}

// Server shapes: GET /api/dm -> { conversations: [{ other_user_id, display_name,
// user_color, ... }] }; GET /api/dm/:userId -> { messages: [...], otherUser, ... }.
function whisperConversations(data) {
  const list = data?.conversations ?? []
  return Array.isArray(list) ? list : []
}

function whisperThreadMessages(data) {
  const list = data?.messages ?? []
  return Array.isArray(list) ? list : []
}

function renderWhispersTab() {
  if (hsPaneTaken()) return
  const msgsEl = document.getElementById('hs-mc-messages')
  if (!msgsEl) return
  resolveSelfColor()
  whisperCheckLogins().catch((e) => log('[whispers] login check failed:', e?.message || e))

  // Fetch HS DMs on first render to backfill timeline
  if (!whisperDmsLoaded && hsAuthToken) {
    whisperDmsLoaded = true
    dmGroupsLoad()
    apiFetch('/api/dm')
      .then((resp) => {
        if (!resp.ok || !Array.isArray(resp.data?.conversations)) {
          // Clear the latch so the next render retries. apiFetch RESOLVES
          // {ok:false} on failure (it never throws), so the .catch below never
          // runs for this path — without this reset a single failed fetch (a
          // sleeping MV3 service worker is routine) pins whisperDmsLoaded=true
          // and the tab renders "loading…" forever, hiding every DM for the
          // rest of the page session.
          whisperDmsLoaded = false
          return
        }
        for (const dm of whisperConversations(resp.data)) {
          const otherName = dm.display_name || dm.username || ''
          const otherColor = dm.user_color || ''
          const key = `hs:${dm.other_user_id}`
          whisperUsersSet(key, {
            platform: 'heatsync',
            userId: dm.other_user_id,
            displayName: otherName,
            color: otherColor,
          })
          // Fetch recent messages for each conversation
          apiFetch(`/api/dm/${dm.other_user_id}`)
            .then((resp2) => {
              if (!resp2.ok) return
              let added = false
              for (const m of whisperThreadMessages(resp2.data)) {
                const t = new Date(m.created_at).getTime()
                if (_whisperMarkSeen(_whisperDedupKey('heatsync', m.id, m.from_display_name, t, m.content))) continue
                const isSelf = m.from_user_id !== dm.other_user_id
                whisperTimeline.push({
                  user: isSelf ? 'you' : otherName,
                  text: m.content,
                  color: isSelf ? '#ffffff' : otherColor,
                  time: t,
                  self: isSelf,
                  platform: 'heatsync',
                  key,
                  id: m.id || '',
                  ...dmRowRefs(m.emote_refs, m.content),
                })
                added = true
              }
              if (added) {
                whisperTimeline.sort((a, b) => a.time - b.time)
                trimWhisperTimeline()
                if (currentTab === 'whispers') renderWhispersTab()
                whisperSaveDebounced()
              }
            })
            .catch((e) => log('[whispers] dm history fetch failed:', e?.message || e))
        }
      })
      .catch((e) => {
        whisperDmsLoaded = false
        log('[whispers] dm list fetch failed:', e?.message || e)
      })
  }

  // What the server kept while this device was closed (twitch whispers; signed out, nothing is asked)
  askServerWhispers()

  // Mark as read — server-backed, fans out to other clients via WS.
  bumpSeen('whispers')
  dmGroupsMarkRead()
  whisperSaveDebounced()

  if (whisperTimeline.length === 0) {
    msgsEl.replaceChildren()
    const emptyDiv = document.createElement('div')
    emptyDiv.className = 'hs-mc-empty'
    // Skeleton while the DM history fetch is in flight — prevents the empty
    // hint from flashing for a beat before the actual conversations render.
    // Only relevant on first whispers-tab open with auth + no cached timeline.
    if (whisperDmsLoaded && hsAuthToken) {
      emptyDiv.textContent = t('common_loading') || 'loading…'
    } else {
      emptyDiv.textContent = whisperEmptyText()
    }
    msgsEl.appendChild(emptyDiv)
    return
  }

  msgsEl.replaceChildren()
  const frag = document.createDocumentFragment()
  const toRender = whisperTimeline.slice(-WHISPER_DRAWN_ROWS)
  let zebraCount = 0

  for (const m of toRender) {
    const div = document.createElement('div')
    // Direction class drives the color-coded left border + arrow: out = white
    // (self, --hs-brand is #fff), in = cyan (--hs-reply whisper accent). hs-whisper-self kept
    // for existing hooks (no longer dims — direction is the signal now).
    let cls = m.self
      ? 'hs-mc-msg hs-whisper-msg hs-whisper-self hs-whisper-out'
      : 'hs-mc-msg hs-whisper-msg hs-whisper-in'
    if (m.status === 'pending') cls += ' hs-whisper-pending'
    else if (m.status === 'failed') cls += ' hs-whisper-failed'
    div.className = cls
    if (m.sendId) div.dataset.sendId = m.sendId
    if (m.self && m.platform === 'heatsync' && m.id) div.dataset.dmId = m.id
    if (zebraEnabled && ++zebraCount % 2 === 0) div.classList.add('hs-mc-zebra', 'hs-zebra')

    const ts = formatTimeFromTs(m.time)
    const tsHtml = ts ? `<span class="hs-mc-ts">${ts}</span>` : ''
    const wmark = platformMark(m.platform)

    // Show sender -> recipient for both directions (the links below swap by
    // m.self, so the separator itself is direction-free on purpose)
    const target = whisperUsers.get(m.key)
    const them = target?.displayName || m.user || m.key
    if (m.platform === 'twitch' && !m.self && !m.userId && target?.userId) m.userId = String(target.userId)
    const theirColor = (target ? target.color : m.color) ? sanitizeColor(target ? target.color : m.color) : undefined
    // a twitch sender is found by login (what chat's colour cache and the profile link are keyed by); rows saved before the login was kept fall back to the name
    const theirUsername = (
      (m.platform === 'twitch' && (target?.login || m.login)) ||
      target?.displayName ||
      m.user ||
      ''
    ).toLowerCase()

    // Build username links with hs-mc-user class for tooltip + click.
    // Paint the name with the user's 7TV cosmetic when known (Twitch only —
    // heatsync ids aren't 7TV-keyed); falls back to their plain color.
    function userLink(name, color, username, uid) {
      const lower = username.toLowerCase()
      const href =
        m.platform === 'heatsync'
          ? `https://heatsync.org/user/${encodeURIComponent(username)}`
          : `https://heatsync.org/twitch/${encodeURIComponent(username)}`
      // HeatSync paint (twitch whispers and native heatsync DMs alike) wins
      // over 7TV (twitch ids only), then the flat colour — one decision for
      // every surface (name-style.js); it also queues the lookups so a later
      // reopen paints even when nothing was cached this render.
      const p = hsNameParts({ name, userId: uid, platform: m.platform, colour: hsWhisperColour(color), login: lower })
      const cls = `hs-mc-user hs-dm-name${p.cls ? ` ${p.cls}` : ''}`
      return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="${cls}" data-username="${escapeHtml(lower)}"${p.attrs} style="${escapeHtml(p.style)}">${p.inner}</a>`
    }

    // Self side is a plain "you" token (matches the inline-dm row) — in a mixed
    // inbox "you ► tidolar" / "tidolar ► you" reads direction instantly, and the
    // white/cyan border + arrow reinforce it. The OTHER party keeps their
    // painted, clickable link.
    const themUid = target?.userId || ''
    const youTok = `<span class="hs-whisper-you">${escapeHtml(t('mc_tagcard_you'))}</span>`
    // a group line names who spoke and the group; the thread's id is no user's, so no name link is built for it
    const heads = m.group ? dmGroupHeads(m, userLink, youTok) : null
    const themLink = heads ? '' : userLink(them, theirColor, theirUsername, themUid)
    const senderLink = heads ? heads.sender : m.self ? youTok : themLink
    const recipientLink = heads ? heads.recipient : m.self ? themLink : youTok

    let statusHtml = ''
    if (m.status === 'pending') {
      statusHtml = ` <span class="hs-whisper-status" title="${escapeHtml(t('mc_misc_sending'))}">…</span>`
    } else if (m.status === 'failed') {
      const errText = m.error || t('mc_logs_failed')
      const idSafe = escapeHtml(m.sendId || '')
      if (m.errorKind === 'relink') {
        // relink can't auto-retry (retryAuthFailedWhispers only fires on a
        // logged-out→logged-in transition; this happens while already
        // authed) — keep manual retry available alongside the re-link link
        statusHtml = ` <a href="https://heatsync.org/api/auth/login?scopes=whispers&return_to=%2Fhome%2Fhot" target="_blank" rel="noopener noreferrer" class="hs-whisper-status hs-whisper-relogin" title="${escapeHtml(t('mc_misc_relink_title', [errText]))}">⚠︎ ${escapeHtml(t('mc_misc_relink'))}</a> <span class="hs-whisper-status hs-whisper-retry" title="${escapeHtml(t('mc_misc_click_retry'))}" data-retry="${idSafe}">${escapeHtml(t('common_retry'))}</span>`
      } else if (m.errorKind === 'follow') {
        // hs: keys carry the recipient's heatsync id — the only thing the
        // follow call needs. Non-hs keys can never reach this branch (the
        // code only comes from /api/dm), so there's no id to miss.
        const followIdSafe = escapeHtml(m.key?.startsWith('hs:') ? m.key.slice(3) : '')
        statusHtml = ` <span class="hs-whisper-status hs-whisper-follow" title="${escapeHtml(t('mc_misc_follow_title', [errText, them]))}" data-follow="${followIdSafe}" data-name="${escapeHtml(them)}" data-retry="${idSafe}">⚠︎ ${escapeHtml(t('mc_whisper_follow_to_dm', [them]))}</span>`
      } else if (m.errorKind === 'auth') {
        statusHtml = ` <a href="${HS_LOGIN_URL}" target="_blank" rel="noopener noreferrer" class="hs-whisper-status hs-whisper-relogin" title="${escapeHtml(t('mc_misc_login_title', [errText]))}">⚠︎ ${escapeHtml(t('mc_misc_login_send'))}</a>`
      } else {
        statusHtml = ` <span class="hs-whisper-status hs-whisper-retry" title="${escapeHtml(t('mc_misc_click_retry'))}" data-retry="${idSafe}">⚠︎ ${escapeHtml(t('mc_misc_err_retry', [errText]))}</span>`
      }
    }

    // All dynamic values pass through escapeHtml/sanitizeColor — safe innerHTML (all values escaped above)
    // @mentions in the whisper body paint like anywhere else a person is named
    // — route through highlightMentionsInHtml (skipMentions=true avoids the
    // double-anchor bug) exactly like the live sender path, so its HS-paint →
    // 7TV → color precedence + twitch-space id-guard are reused, not duplicated.
    // streamer mode: who and when stay, the words are held (m.text stays whole)
    const whisperBody = streamerHidesWords() ? streamerHeldHtml() : dmBodyHtml(m)
    // Reply affordance — clicking arms /r at the input so nobody has to
    // remember the command ("I keep forgetting to type /r"). Keyed per row:
    // replying to an older conversation retargets lastWhisperKey to it.
    const replyBtn = `<button class="hs-mc-reply-btn hs-whisper-reply" data-wkey="${escapeHtml(m.key)}" title="${escapeHtml(t('mc_misc_reply_to', [them]))}">↩︎</button>`
    const dirColor = m.self ? 'var(--hs-brand)' : 'var(--hs-reply)'
    const arrow = `<span class="hs-whisper-arrow" style="color:${dirColor}">\u25BA</span>`
    div.innerHTML = `${tsHtml}<span style="color:${wmark.color};font-size:13px;font-weight:700">${wmark.label}</span> ${senderLink}${arrow}${recipientLink}: <span class="hs-whisper-words">${whisperBody}</span>${statusHtml}${replyBtn}`
    frag.appendChild(div)
  }

  msgsEl.appendChild(frag)
  msgsEl.scrollTop = msgsEl.scrollHeight

  msgsEl.querySelectorAll('.hs-whisper-retry').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      const id = el.getAttribute('data-retry')
      if (id) retryWhisperSend(id)
    })
  })

  msgsEl.querySelectorAll('.hs-whisper-follow').forEach((el) => {
    el.addEventListener('click', async (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (el.dataset.busy) return
      const userId = el.getAttribute('data-follow')
      const sendId = el.getAttribute('data-retry')
      if (!userId) return
      if (hsLocalFollowMode()) {
        // no account: kept on this device; a whisper needs the account, so there is nothing to retry
        const name = el.getAttribute('data-name') || ''
        const r = await hsLocalFollowSet(userId, name, true)
        if (r === 'ok') showToast(t('mc_profile_following', [name]), 'success')
        else showToast(t(r === 'full' ? 'mc_local_follow_full' : 'mc_common_unknown'), 'error')
        return
      }
      el.dataset.busy = '1'
      const resp = await apiFetch(`/api/follow/${encodeURIComponent(userId)}`, { method: 'POST', auth: true })
      // 'already following' is the server's no-op answer, not a failure — the
      // gate wants BOTH directions, so the missing half may be theirs. Retry
      // either way and let the send report what's still missing.
      const followed =
        resp?.ok ||
        String(resp?.error || '')
          .toLowerCase()
          .includes('already following')
      if (!followed) {
        el.dataset.busy = ''
        if (hsNeedsAccount(resp)) return
        showToast(t('mc_profile_follow_failed', [resp?.error || t('mc_common_unknown')]), 'error')
        return
      }
      safeSendMessage({ type: 'refresh_followed_users' })
      if (sendId) retryWhisperSend(sendId)
    })
  })

  msgsEl.querySelectorAll('.hs-whisper-reply').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      const key = el.getAttribute('data-wkey')
      if (!key || !whisperUsers.has(key)) return
      lastWhisperKey = key
      // arm — /r targets this row's person until the send resolves or another
      // ↩ is clicked, immune to incoming whispers overwriting lastWhisperKey
      armedReplyKey = key
      whisperSaveDebounced()
      if (typeof _prefillMcInput === 'function') _prefillMcInput('/r ')
      if (typeof updateInputPlaceholder === 'function') {
        try {
          updateInputPlaceholder()
        } catch {}
      }
    })
  })
}
