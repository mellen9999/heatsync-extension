// Group dm threads in the whispers tab. The site's dms are threads (GET /api/dm/threads, /:id/messages, /:id/read,
// /:id/typing); the whispers tab was one timeline of 1:1 rows keyed hs:<userId>, so a group thread's lines (dm:message
// carries a threadId, not is_group) were drawn as a 1:1 "bob → you" and /r answered bob outside the group.
//
// A group is a conversation key `hsg:<threadId>` in the same timeline: its rows say who spoke and the group's name,
// the reply arrow and /r arm the group, a send goes to the thread. Create / rename / members / leave stay on the site.
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES) after whispers.js, whose
// whisperTimeline, whisperUsers, lastWhisperKey, armedReplyKey and render it reads at call time. Signed out: nothing.
// Every answer is hostile: rebuilt field by field, bounded, drawn as text.

const DM_THREADS_MAX = 200
const DM_GROUP_HISTORY_GROUPS = 10
const DM_GROUP_HISTORY_LINES = 30
const DM_TYPING_OUT_MS = 3000
const DM_GROUP_KEY = 'hsg:'
const DM_LIST_EVERY_MS = 30 * 1000 // a thread update re-reads the list no more often than this
const DM_LIST_RETRY_MS = 60 * 1000 // and after a failed read, no sooner than this

/** @type {Map<string, {id: string, group: boolean, name: string, members: {id: string, name: string}[], unread: number, at: number}>} */
const dmThreads = new Map()
let dmThreadsLoading = null
let dmListAt = 0
let dmListRetryAt = 0
let dmTypingAt = 0
const dmGroupText = (v, n) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .slice(0, n)

const dmGroupKey = (id) => `${DM_GROUP_KEY}${id}`
const dmGroupId = (key) =>
  typeof key === 'string' && key.startsWith(DM_GROUP_KEY) ? key.slice(DM_GROUP_KEY.length) : ''

/** the thread list, rebuilt: ids are digits, text bounded, names never trusted */
function dmThreadsClean(data) {
  const me = String(hsCurrentUserId ?? '')
  const out = []
  for (const th of Array.isArray(data?.threads) ? data.threads.slice(0, DM_THREADS_MAX) : []) {
    const id = dmGroupText(th?.id, 20)
    if (!/^\d+$/.test(id)) continue
    const members = (Array.isArray(th.members) ? th.members.slice(0, 50) : [])
      .map((m) => ({ id: dmGroupText(m?.user_id, 64), name: dmGroupText(m?.display_name || m?.username, 60).trim() }))
      .filter((m) => m.id)
    const group = th.is_group === true
    const named = dmGroupText(th.name, 100).trim()
    const others = members
      .filter((m) => m.id !== me && m.name)
      .map((m) => m.name)
      .join(', ')
      .slice(0, 60)
    const unread = Number(th.unread_count)
    const at = Date.parse(th.last_message_at)
    out.push({
      id,
      group,
      name: group ? named || others || t('mc_dmgroup_fallback') : '',
      members,
      unread: Number.isFinite(unread) && unread > 0 ? Math.min(Math.floor(unread), 999) : 0,
      at: Number.isFinite(at) ? at : 0,
    })
  }
  return out
}

/** the sender of a stored message, bounded */
function dmGroupRowOf(m, th) {
  const id = dmGroupText(m?.id, 40)
  const at = Date.parse(m?.created_at)
  const content = dmGroupText(m?.content, 2000).trim()
  if (!id || !content || !Number.isFinite(at)) return null
  const color = dmGroupText(m.sender_color ?? m.from_color, 7)
  const sender = dmGroupText(m.sender_display_name || m.from_display_name || m.sender_username, 60)
  const own = String(m.sender_id ?? m.from_user_id) === String(hsCurrentUserId)
  if (!own && !sender) return null
  return {
    user: own ? 'you' : sender,
    text: content,
    color: !own && /^#[0-9a-f]{6}$/i.test(color) ? color : '',
    time: at,
    self: own,
    platform: 'heatsync',
    key: dmGroupKey(th.id),
    id,
    group: true,
    login: dmGroupText(m.sender_username, 60).toLowerCase(),
    ...dmRowRefs(m.emote_refs, content),
  }
}

/** the list answered: it is the threads now, and each group is a conversation of the whispers tab; returns the groups, newest first */
function dmThreadsApply(data) {
  dmThreads.clear()
  for (const th of dmThreadsClean(data)) dmThreads.set(th.id, th)
  const groups = [...dmThreads.values()].filter((th) => th.group).sort((a, b) => b.at - a.at)
  for (const th of groups) {
    whisperUsersSet(dmGroupKey(th.id), {
      platform: 'heatsync',
      userId: th.id,
      displayName: th.name,
      color: '',
      group: true,
    })
  }
  dmListAt = Date.now()
  return groups
}

/** read the thread list; the groups become conversations of the whispers tab, with their last lines */
async function dmGroupsLoad() {
  if (!hsAuthToken) return false
  if (dmThreadsLoading) return dmThreadsLoading
  dmThreadsLoading = (async () => {
    try {
      const r = await apiFetch('/api/dm/threads')
      if (!r?.ok) {
        dmListRetryAt = Date.now() + DM_LIST_RETRY_MS
        return false
      }
      const groups = dmThreadsApply(r.data)
      await Promise.all(groups.slice(0, DM_GROUP_HISTORY_GROUPS).map(dmGroupHistory))
      return true
    } catch (e) {
      dmListRetryAt = Date.now() + DM_LIST_RETRY_MS
      log('[dm-groups] list failed:', e?.message || e)
      return false
    } finally {
      dmThreadsLoading = null
    }
  })()
  return dmThreadsLoading
}

/** a thread moved (dm:thread-update names it): the list again, but no more than every 30s and not for a while after a
 * failed read, and only the named thread's lines when it is a group this panel had not met; never the ten histories.
 * A frame inside the wait (or while a load is in flight, whose list may be older than the frame) is not lost: ONE
 * read comes when the wait ends, however many frames arrived, and the tab is drawn again then. */
let dmMovedTimer = 0
let dmMovedChained = false
let dmMovedId = ''

function dmMovedSchedule() {
  if (dmMovedTimer) return
  const wait = Math.max(dmListRetryAt, dmListAt + DM_LIST_EVERY_MS) - Date.now()
  // a page timer: the owed read is storage + network, a channel switch must not drop it (and `if (dmMovedTimer)` guards)
  dmMovedTimer = cleanup.setPageTimeout(() => {
    dmMovedTimer = 0
    if (!hsAuthToken) return
    dmGroupsThreadMoved(dmMovedId)
      .then((read) => {
        if (read && currentTab === 'whispers') renderWhispersTab()
      })
      .catch(() => {})
  }, Math.max(wait, 0) + 50)
}

/** a sign-in or a sign-out: a read owed to the last account is not this one's */
function dmGroupsReset() {
  if (dmMovedTimer) cleanup.clearTimeout(dmMovedTimer)
  dmMovedTimer = 0
  dmMovedId = ''
  dmListAt = 0
  dmListRetryAt = 0
}

async function dmGroupsThreadMoved(threadId) {
  const id = dmGroupText(threadId, 20)
  if (!hsAuthToken || !/^\d+$/.test(id)) return false
  dmMovedId = id
  if (dmThreadsLoading) {
    // one read after the load that is under way, once its own 30s have begun
    if (!dmMovedChained) {
      dmMovedChained = true
      dmThreadsLoading.finally(() => {
        dmMovedChained = false
        if (hsAuthToken) dmMovedSchedule()
      })
    }
    return false
  }
  const now = Date.now()
  if (now < Math.max(dmListRetryAt, dmListAt + DM_LIST_EVERY_MS)) {
    dmMovedSchedule()
    return false
  }
  dmListAt = now
  try {
    const r = await apiFetch('/api/dm/threads')
    if (!r?.ok) {
      dmListRetryAt = Date.now() + DM_LIST_RETRY_MS
      return false
    }
    const met = dmThreads.has(id)
    dmThreadsApply(r.data)
    const th = dmThreads.get(id)
    if (!met && th?.group) await dmGroupHistory(th)
    return true
  } catch (e) {
    dmListRetryAt = Date.now() + DM_LIST_RETRY_MS
    log('[dm-groups] thread read failed:', e?.message || e)
    return false
  }
}

async function dmGroupHistory(th) {
  const r = await apiFetch(`/api/dm/threads/${th.id}/messages?limit=${DM_GROUP_HISTORY_LINES}`)
  if (!r?.ok || !Array.isArray(r.data?.messages)) return
  let added = false
  for (const m of r.data.messages.slice(0, DM_GROUP_HISTORY_LINES)) {
    const row = dmGroupRowOf(m, th)
    if (!row) continue
    if (_whisperMarkSeen(_whisperDedupKey('heatsync', row.id, row.user, row.time, row.text))) continue
    whisperTimeline.push(row)
    added = true
  }
  if (!added) return
  whisperTimeline.sort((a, b) => a.time - b.time)
  trimWhisperTimeline()
  whisperSaveDebounced()
  if (currentTab === 'whispers') renderWhispersTab()
}

/** a dm:message frame (shaped by the worker): true when this module drew it or will decide, false = a 1:1 line */
function dmGroupRoute(data) {
  const threadId = dmGroupText(data?.threadId, 20)
  if (!/^\d+$/.test(threadId)) return false
  const th = dmThreads.get(threadId)
  if (th) {
    if (!th.group) return false
    dmGroupLine(data, th)
    return true
  }
  if (!hsAuthToken) return false
  // a thread this panel has not met (a group just made, or a first line from a stranger): read the list, then decide.
  // a load already in flight began before this frame, so its list may not hold the thread: one fresh load after it
  const staleList = !!dmThreadsLoading
  ;(async () => {
    await dmGroupsLoad()
    if (!dmThreads.has(threadId) && staleList) await dmGroupsLoad()
    const th = dmThreads.get(threadId)
    if (th?.group) dmGroupLine(data, th)
    else if (th) {
      if (String(data.from_user_id) !== String(hsCurrentUserId)) handleIncomingDm(data)
    } else if (String(data.from_user_id) !== String(hsCurrentUserId)) {
      // the list never answered for this thread: say what is known (a conversation, who spoke), never a 1:1 line,
      // and leave /r where it was; the next load names the thread
      dmGroupLine(
        data,
        { id: threadId, group: true, name: t('mc_dmgroup_fallback'), members: [], unread: 0, at: 0 },
        true,
      )
    }
  })()
  return true
}

/** a newer line in a group moves a plain /r to it, except while a "/r " draft is in the box: that reply is for the one it was begun for */
function dmGroupAimsReply(key) {
  if (typeof getInputText === 'function' && /^\/r\s/i.test(getInputText())) return
  if (lastWhisperKey === key) return
  lastWhisperKey = key
  if (typeof updateInputPlaceholder === 'function') updateInputPlaceholder()
}

function dmGroupLine(data, th, unlisted = false) {
  const row = dmGroupRowOf({ ...data, sender_id: data.from_user_id, sender_username: data.from_username }, th)
  if (!row) return
  const key = row.key
  if (row.self) {
    // the line this tab sent comes back in the frame: it takes the id; a line from another client of yours is drawn
    const twin = whisperTimeline.find((m) => m.key === key && m.self && !m.id && m.text === row.text)
    if (twin) {
      twin.id = row.id
      _whisperMarkSeen(_whisperDedupKey('heatsync', row.id, row.user, row.time, row.text))
      return
    }
  }
  if (_whisperMarkSeen(_whisperDedupKey('heatsync', row.id, row.user, row.time, row.text))) return
  whisperTimeline.push(row)
  trimWhisperTimeline()
  if (row.self) {
    if (currentTab === 'whispers') renderWhispersTab()
    whisperSaveDebounced()
    return
  }
  if (!unlisted) dmGroupAimsReply(key)
  if (dmThreads.get(th.id) === th) th.unread = Math.min(th.unread + 1, 999)
  noteSeenEvent('whispers', row.time)
  if (currentTab === 'whispers') {
    bumpSeen('whispers')
    renderWhispersTab()
  } else {
    // a line addressed to you is a row in the chat on screen, never a popup (force: past the old inline-dm switch)
    injectInlineNotif(
      'dm',
      {
        type: 'inline-dm',
        user: row.user,
        userId: data.from_user_id,
        text: row.text,
        color: row.color,
        time: row.time,
        platform: 'heatsync',
        groupName: th.name,
      },
      { force: true },
    )
  }
  whisperSaveDebounced()
}

/** send into a group (the retry of a failed line carries its own send id) */
async function dmGroupSend(key, text) {
  const id = dmGroupId(key)
  if (!/^\d+$/.test(id)) return { ok: false, error: t('mc_whisper_unknown_user') }
  const line = `${key}\n${text}`
  const r = await apiFetch(`/api/dm/threads/${id}/messages`, {
    method: 'POST',
    body: { content: text, sendId: hsDmSendId(line) },
  })
  if (r?.ok) hsDmPending.delete(line)
  return { ok: !!r?.ok, error: r?.error || '', status: r?.status }
}

/** the group rows' two heads: who spoke and the group (the row's own name links stay out of it) */
function dmGroupHeads(m, userLink, youTok) {
  const name = whisperUsers.get(m.key)?.displayName || t('mc_dmgroup_fallback')
  const sender = m.self
    ? youTok
    : userLink(m.user, m.color ? sanitizeColor(m.color) : undefined, m.login || String(m.user).toLowerCase(), '')
  return { sender, recipient: `<span class="hs-dm-group">${escapeHtml(name)}</span>` }
}

/** the groups' read marks: a group is read when its rows are on screen and the tab is looked at, up to the newest
 * row drawn (one PUT per group with something unread; a group with no row drawn, or a hidden tab, marks nothing) */
function dmGroupsMarkRead() {
  if (!hsAuthToken || currentTab !== 'whispers' || document.hidden) return
  const newest = new Map()
  for (const m of whisperTimeline.slice(-WHISPER_DRAWN_ROWS)) {
    if (m.group && !(newest.get(m.key) >= m.time)) newest.set(m.key, m.time)
  }
  for (const th of dmThreads.values()) {
    const at = newest.get(dmGroupKey(th.id))
    if (!th.group || !th.unread || !at) continue
    th.unread = 0
    // +1ms: the stored time has microseconds, a mark at the row's own millisecond would leave that row unread
    apiFetch(`/api/dm/threads/${th.id}/read`, {
      method: 'PUT',
      body: { last_read_at: new Date(at + 1).toISOString() },
    }).catch(() => {})
  }
}

/** the thread the composer would send into: the armed group, or the 1:1 thread with the armed person */
function dmThreadOfKey(key) {
  const gid = dmGroupId(key)
  if (gid) return dmThreads.has(gid) ? gid : ''
  if (typeof key === 'string' && key.startsWith('hs:')) {
    const other = key.slice(3)
    for (const th of dmThreads.values()) {
      if (!th.group && th.members.length === 2 && th.members.some((m) => m.id === other)) return th.id
    }
  }
  return ''
}

/** "bob …" for a group member who is typing (the 1:1 row stays whisperUsers' own) */
function dmGroupTyping(userId, threadId) {
  const th = dmThreads.get(dmGroupText(threadId, 20))
  if (!th?.group) return false
  const who = th.members.find((m) => m.id === String(userId))
  const msgsEl = currentTab === 'whispers' ? document.getElementById('hs-mc-messages') : null
  if (!who?.name || !msgsEl || String(userId) === String(hsCurrentUserId)) return true
  const key = `${dmGroupKey(th.id)}:${who.id}`
  for (const old of msgsEl.querySelectorAll('.hs-dm-typing')) {
    if (/** @type {HTMLElement} */ (old).dataset.key === key) old.remove()
  }
  const row = document.createElement('div')
  row.className = 'hs-mc-empty hs-dm-typing'
  row.dataset.key = key
  row.textContent = `${who.name} (${th.name}) …`
  msgsEl.appendChild(row)
  setTimeout(() => row.remove(), 6000)
  return true
}

/** you are typing a reply to the armed conversation (a "/r " line; a /w or /dm to someone else is not): the other side
 * sees "… " (the site's own route, once per 3s) */
function dmTypingOut(text = '') {
  if (!hsAuthToken || currentTab !== 'whispers' || !/^\/r\s+\S/i.test(text)) return
  const now = Date.now()
  if (now - dmTypingAt < DM_TYPING_OUT_MS) return
  const id = dmThreadOfKey(armedReplyKey || lastWhisperKey)
  if (!id) return
  dmTypingAt = now
  apiFetch(`/api/dm/threads/${id}/typing`, { method: 'POST' }).catch(() => {})
}

try {
  // the tab comes to the front with group lines already drawn: they are read now
  document.addEventListener(
    'visibilitychange',
    () => {
      if (!document.hidden) dmGroupsMarkRead()
    },
    { signal: mcSignal },
  )
} catch {}
try {
  document.addEventListener(
    'input',
    (e) => {
      const el = /** @type {HTMLInputElement|null} */ (e.target)
      if (el?.id === 'hs-mc-input') dmTypingOut(typeof getInputText === 'function' ? getInputText() : el.value)
    },
    { signal: mcSignal, capture: true },
  )
} catch {}
