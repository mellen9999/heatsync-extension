// Community mutes — the people many others muted in a channel, hidden there. Opt-in, off by default.
//
// With the switch on, each twitch and kick channel in a tab (and the page's own) asks heatsync.org
// which names at least `hs_community_mute_threshold` people muted there (the count is 25 to start),
// and asks again every ten minutes. Those names' lines are hidden in that channel only, the way a
// block hides them (isMsgUserDropped): the buffers keep the lines, so turning it off brings them
// back. The site (community-mute-manager.js) and the terminal (crowd.rs) have the same switch.
//
// Only the channel's name leaves the machine: the ask is anonymous (no login, no cookie). The lists
// live in memory, never stored; turning the switch off drops every one at once. Your own lines are
// never hidden. The site writes these as account mutes; here nothing is kept.

const CM_EVERY_MS = 10 * 60 * 1000 // how often a channel's list is asked again (the site's refresh)
const CM_RETRY_MS = 60 * 1000 // a failed ask is tried again after this, not after ten minutes
const CM_TICK_MS = 30 * 1000
const CM_MAX_ROOMS = 64
const CM_MAX_NAMES = 500 // the server's own cap on one list
const CM_ROOM_RE = /^[a-z0-9_-]{1,64}$/
const CM_NAME_RE = /^[a-z0-9_-]{1,40}$/
const CM_PLATFORMS = new Set(['twitch', 'kick', 'youtube'])

const _cmLists = new Map() // room (lowercase channel name) → Set of 'platform:login', or a bare login (any platform)
const _cmAsked = new Map() // room → when it was last asked
let _cmBusy = false
let _cmDebounce = 0

const communityMutesOn = () => getSetting('hs_community_mutes') === true

function communityMuteCount() {
  const n = Math.round(Number(getSetting('hs_community_mute_threshold')))
  return Number.isFinite(n) ? Math.min(500, Math.max(2, n)) : 25
}

/** The twitch and kick rooms open right now: every tab's legs, and the page's own. */
function communityMuteRooms() {
  const out = new Set()
  const lk = getChannelLookup()
  const live = getLivePlatformNames()
  for (const name of [...lk.twitch.keys(), ...lk.kick.keys(), live.twitch, live.kick]) {
    const room = String(name || '').toLowerCase()
    if (CM_ROOM_RE.test(room)) out.add(room)
  }
  return [...out]
}

/** One room's answer as a name set, or null when it is not a list: `platform:login`, else the bare login. */
function communityMuteNames(data) {
  const rows = data?.mutes
  if (!Array.isArray(rows)) return null
  const out = new Set()
  for (const r of rows) {
    const name = String(r?.username ?? '')
      .trim()
      .toLowerCase()
    if (!CM_NAME_RE.test(name)) continue
    out.add(CM_PLATFORMS.has(r.platform) ? `${r.platform}:${name}` : name)
    if (out.size >= CM_MAX_NAMES) break
  }
  return out
}

/** Does the room's list hide this line? Twitch and kick rows only; never your own. */
function communityMuteHides(m) {
  if (_cmLists.size === 0 || !m?.user || !m.channel) return false
  const p = m.platform || 'twitch' // twitch chat carries no platform
  if (p !== 'twitch' && p !== 'kick') return false
  const names = _cmLists.get(String(m.channel).toLowerCase())
  return !!names && userSetMatches(names, m.user, p) && !isSelf(m, p)
}

const _cmSame = (a, b) => !!a && a.size === b.size && [...b].every((n) => a.has(n))

/** Draw the open tab again: lines leave, or come back from the buffer. */
function _cmRepaint() {
  if (currentTab !== 'settings' && document.getElementById('hs-mc-messages')) renderMessages(currentTab)
}

/** Ask each open room that is due, one after another: well under the server's 60 asks a minute. */
async function communityMutesPump() {
  if (_cmBusy || !communityMutesOn()) return
  _cmBusy = true
  try {
    const n = communityMuteCount()
    let changed = false
    const rooms = communityMuteRooms()
    for (const room of rooms.slice(0, CM_MAX_ROOMS)) {
      if (Date.now() - (_cmAsked.get(room) || 0) < CM_EVERY_MS) continue
      _cmAsked.set(room, Date.now())
      const res = await safeSendMessage({
        type: 'api_fetch',
        path: `/api/community-mutes/${room}?threshold=${n}&limit=${CM_MAX_NAMES}`,
      })
      // the switch or the count moved while it was out: that answer is for something else now
      if (!communityMutesOn() || n !== communityMuteCount()) break
      const names = res?.ok ? communityMuteNames(res.data) : null
      if (!names) {
        // a failed ask keeps what the channel had, and is tried again soon
        _cmAsked.set(room, Date.now() - CM_EVERY_MS + CM_RETRY_MS)
        continue
      }
      const had = _cmLists.get(room)
      if (!_cmSame(had, names) && !(had === undefined && names.size === 0)) changed = true
      _cmLists.set(room, names)
    }
    // rooms nobody has open any more
    const open = new Set(rooms)
    for (const room of [..._cmLists.keys()]) {
      if (!open.has(room)) {
        _cmLists.delete(room)
        _cmAsked.delete(room)
        changed = true
      }
    }
    if (changed) _cmRepaint()
  } finally {
    _cmBusy = false
  }
}

/** The switch or the count moved: off drops every list now; a new count asks every room again. */
function communityMutesSettingChanged() {
  if (!communityMutesOn()) {
    const had = _cmLists.size > 0
    _cmLists.clear()
    _cmAsked.clear()
    if (had) _cmRepaint()
    return
  }
  _cmAsked.clear() // the count may have moved: what was asked at the old one is stale
  cleanup.clearTimeout(_cmDebounce) // a slider sends many; ask once it stops
  _cmDebounce = cleanup.setTimeout(communityMutesPump, 800)
}

/** Once per overlay: look for due rooms now and then. A hidden page does not ask. */
function initCommunityMutes() {
  cleanup.setTimeout(communityMutesPump, 4000) // the tabs are in by then
  cleanup.setIntervalIfVisible(communityMutesPump, CM_TICK_MS)
}
