// Twitch whispers the server kept while this device was not looking.
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES) after whispers.js, whose
// whisperTimeline, whisperUsers, dedup helpers and lastWhisperKey it merges into.
//
// The device keeps its own list (hs_whispers_v2) plus what arrived live. A whisper that came while the browser was
// closed is only on the server (GET /api/whispers, GET /api/whispers/:twitchId). On the first whispers-tab open
// of a page (and again after a socket gap or a sign-in) the server's side is merged in: nothing is added twice,
// what only this device holds stays. Signed out, or with the whispers switch off, nothing is asked.

let whisperServerLoaded = false
// a failed read is tried again no sooner than this, whatever repaints the tab meanwhile (a down server must not
// be asked again for every whisper that comes in); the person opening the tab gets one try at once
const WHISPER_SERVER_RETRY_MS = 60 * 1000
let whisperServerRetryAt = 0
const WHISPER_SERVER_THREADS = 12 // conversations read per load, newest first
const WHISPER_SERVER_TEXT_MAX = 2000

// one stored row of a thread as a timeline entry, or null when the device already holds it (or it is not usable)
function whisperFromServerRow(row, otherId, key, other) {
  if (!row || typeof row !== 'object' || typeof row.content !== 'string' || !row.content) return null
  const time = Date.parse(row.created_at)
  if (!Number.isFinite(time)) return null
  const text = row.content.slice(0, WHISPER_SERVER_TEXT_MAX)
  const self = String(row.from_twitch_id) !== String(otherId)
  if (self) {
    // the id is the row's own: the same one whisper:sent hands the sender's panel
    const id = String(row.id ?? '')
    if (id && _whisperMarkSeen(_whisperDedupKey('twitch-sent', id))) return null
    if (id && whisperTimeline.some((m) => m.self && m.platform === 'twitch' && m.id === id)) return null
    // a send made here that never heard its echo: the row takes the id and nothing is added
    const mine = whisperTimeline.find(
      (m) =>
        m.self &&
        m.platform === 'twitch' &&
        m.key === key &&
        !m.id &&
        m.status !== 'failed' &&
        String(m.text).trim() === text &&
        Math.abs(m.time - time) <= _WHISPER_SENT_MATCH_MS,
    )
    if (mine) {
      if (id) mine.id = id
      return null
    }
    return { user: 'you', text, color: '', time, self: true, platform: 'twitch', key, status: 'sent', id }
  }
  const user = String(row.from_twitch_display || row.from_twitch_login || other.displayName || 'unknown')
  if (typeof isUserBlocked === 'function' && isUserBlocked(user, 'twitch')) return null
  const id = String(row.external_message_id || '')
  if (_whisperMarkSeen(_whisperDedupKey('twitch', id, user, time, text))) return null
  const entry = {
    user,
    text,
    color: String(row.from_color || other.color || ''),
    time,
    self: false,
    platform: 'twitch',
    key,
    id,
    userId: String(row.from_twitch_id || otherId),
  }
  // the live copies (irc's numeric id, the push's uuid) and a stored row of a different shape pair by content
  if (whisperTimeline.some((m) => m.platform === 'twitch' && !m.self && m.id === id && id)) return null
  if (_whisperTimelineHasTwin(whisperTimeline, entry)) return null
  return entry
}

// The newest merged line from the other side answers /r when it is newer than whoever /r points at now.
function whisperServerLastKey(added, serverLast) {
  const newestIn = added.filter((m) => !m.self).sort((a, b) => b.time - a.time)[0]
  if (newestIn) {
    const heldAt = lastWhisperKey
      ? Math.max(0, ...whisperTimeline.filter((m) => m.key === lastWhisperKey && !added.includes(m)).map((m) => m.time))
      : 0
    if (newestIn.time > heldAt) return newestIn.key
  }
  // nothing new to merge and nobody to reply to yet: the server's own last received
  const login = String(serverLast?.login || '').toLowerCase()
  return !lastWhisperKey && login && whisperUsers.has(`twitch:${login}`) ? `twitch:${login}` : lastWhisperKey
}

function whisperServerFailed() {
  whisperServerLoaded = false
  whisperServerRetryAt = Date.now() + WHISPER_SERVER_RETRY_MS
}

/** The person opened the whispers tab: a failed read may be tried now, once. */
function whisperServerOpened() {
  whisperServerRetryAt = 0
}

/** Merge what the server kept, once per page, and again after a failure no sooner than the retry wait. */
function askServerWhispers() {
  if (whisperServerLoaded || !hsAuthToken || Date.now() < whisperServerRetryAt) return
  whisperServerLoaded = true
  mergeServerWhispers().catch((e) => {
    whisperServerFailed()
    log('[whispers] server history merge failed:', e?.message || e)
  })
}

async function mergeServerWhispers() {
  if (gateAtBoot('whispers') === false || !hsAuthToken) return
  const list = await apiFetch('/api/whispers')
  if (!list?.ok || !Array.isArray(list.data?.conversations)) {
    // 401 / 403 (no account, no twitch link) will not change by asking again; a dead worker or a 5xx will
    if (list?.status !== 401 && list?.status !== 403) whisperServerFailed()
    return
  }
  const added = []
  for (const c of list.data.conversations.slice(0, WHISPER_SERVER_THREADS)) {
    const otherId = String(c?.other_twitch_id || '')
    const login = String(c?.other_twitch_login || '').toLowerCase()
    if (!/^\d{1,20}$/.test(otherId) || !login) continue
    const key = `twitch:${login}`
    const other = {
      displayName: String(c.other_twitch_display || login),
      color: typeof c.other_color === 'string' ? c.other_color : '',
    }
    if (!whisperUsers.has(key)) {
      whisperUsersSet(key, { platform: 'twitch', userId: otherId, displayName: other.displayName, color: other.color })
    }
    const thread = await apiFetch(`/api/whispers/${encodeURIComponent(otherId)}`)
    if (!thread?.ok || !Array.isArray(thread.data?.messages)) {
      // a server that fails one thread is not asked the other eleven
      if (thread?.status !== 401 && thread?.status !== 403) {
        whisperServerFailed()
        break
      }
      continue
    }
    // newest first on the wire
    for (const row of thread.data.messages.slice().reverse()) {
      const entry = whisperFromServerRow(row, otherId, key, other)
      if (entry) {
        whisperTimeline.push(entry)
        added.push(entry)
      }
    }
  }
  const lastKey = whisperServerLastKey(added, list.data.last_received)
  if (lastKey && lastKey !== lastWhisperKey) lastWhisperKey = lastKey
  if (!added.length) return
  whisperTimeline.sort((a, b) => a.time - b.time)
  trimWhisperTimeline()
  if (currentTab === 'whispers') renderWhispersTab()
  whisperSaveDebounced()
}
