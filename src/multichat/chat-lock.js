// chat-lock.js — the composer says why you can't chat in a twitch channel
// (banned, timed out with the time left, a room rule you don't meet) and holds
// the send, instead of learning it from a toast after a refused send.
// Port of the site's chat/chat-lock.js + the rust app's lock.rs.
//
// No import/export: concatenated into the multichat bundle (see build.js
// MULTICHAT_MODULES) — top-level declarations are shared globals.
//
// Signals: a CLEARCHAT naming us (the moment it happens), and a NOTICE when a
// send is refused (also how a lock that began before this page loaded becomes
// known). A ban has no end and twitch never says it was lifted, so a ban shows
// but still lets a send through (twitch re-judges it); a room rule holds until
// ROOMSTATE turns the mode off, or CHAT_LOCK_RULE_RECHECK_MS passes.
// Memory only: a reload inside a timeout re-learns it from the first refusal.

const CHAT_LOCK_RULE_RECHECK_MS = 10 * 60 * 1000
const CHAT_LOCK_MAX = 200
const chatLocks = new Map() // key (twitch: the channel, kick: `kick:<slug>`) -> { cause, until, holds? }

/** the lock's key: a twitch room is its name, a kick room is `kick:` + its slug, so the same name on both never shares one */
function chatLockKey(platform, channel) {
  const c = String(channel || '')
    .toLowerCase()
    .replace(/^#/, '')
  return c && platform === 'kick' ? `kick:${c}` : c
}

const CHAT_LOCK_NOTICE_CAUSE = {
  msg_banned: 'banned',
  msg_timedout: 'timeout',
  msg_subsonly: 'subs',
  msg_followersonly: 'followers',
  msg_followersonly_followed: 'followers',
  msg_followersonly_zero: 'followers',
  msg_emoteonly: 'emote',
}

function chatLockPut(channel, cause, until, holds = true) {
  const k = String(channel || '').toLowerCase()
  if (!k || !cause) return
  chatLocks.delete(k)
  chatLocks.set(k, holds ? { cause, until: until ?? null } : { cause, until: until ?? null, holds: false })
  if (chatLocks.size > CHAT_LOCK_MAX) chatLocks.delete(chatLocks.keys().next().value)
}

function chatLockClear(channel) {
  chatLocks.delete(String(channel || '').toLowerCase())
}

/** @returns {{cause: string, until: number|null}|null} the lock in force */
function chatLockFor(channel, now = Date.now()) {
  const k = String(channel || '').toLowerCase()
  const v = chatLocks.get(k)
  if (!v) return null
  if (v.until != null && v.until <= now) {
    chatLocks.delete(k)
    return null
  }
  return v
}

// a refused-send NOTICE → the lock it implies, or null (slow mode, duplicate… are not a lock on you)
function chatLockFromNotice(msgId, line, now = Date.now()) {
  const cause = CHAT_LOCK_NOTICE_CAUSE[msgId]
  if (!cause) return null
  if (cause === 'banned') return { cause, until: null }
  if (cause === 'timeout') {
    const s = Number((String(line || '').match(/(\d+)\s+more\s+second/i) || [])[1])
    return Number.isFinite(s) && s > 0 ? { cause, until: now + s * 1000 } : null
  }
  return { cause, until: now + CHAT_LOCK_RULE_RECHECK_MS }
}

// CLEARCHAT aimed at us (the parsed timeout_success/ban_success notice) → lock, or null.
// Backlog replays of an old event must not lock us: a ban only counts when fresh.
function chatLockFromClearchat(msg, selfNames, now = Date.now()) {
  if (!msg || (msg.noticeType !== 'timeout_success' && msg.noticeType !== 'ban_success')) return null
  const target = String(msg.targetUser || '').toLowerCase()
  if (!target || !selfNames.includes(target)) return null
  const at = Number(msg.time) || now
  if (now - at > 60000) return null
  if (msg.noticeType === 'ban_success' || !(msg.banDuration > 0)) return { cause: 'banned', until: null }
  const until = at + msg.banDuration * 1000
  return until > now ? { cause: 'timeout', until } : null
}

// ROOMSTATE: a mode turned off frees whoever it was keeping out
function chatLockRoomstate(msg) {
  const v = msg?.channel ? chatLocks.get(String(msg.channel).toLowerCase()) : null
  if (!v) return
  if (
    (v.cause === 'subs' && msg.subsOnly === false) ||
    (v.cause === 'emote' && msg.emoteOnly === false) ||
    (v.cause === 'followers' && msg.followersOnly === -1)
  )
    chatLockClear(msg.channel)
}

function chatLockClock(secs) {
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = secs % 60
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s).padStart(2, '0')}`
}

/** "timed out · 4:59", "banned from this channel", or the room rule. */
function chatLockLabel(lock, now = Date.now()) {
  if (!lock) return ''
  if (lock.cause === 'timeout')
    return t('mc_lock_timed_out', [chatLockClock(Math.max(0, Math.ceil((lock.until - now) / 1000)))])
  const key = {
    banned: 'mc_lock_banned',
    subs: 'mc_lock_subs',
    followers: 'mc_lock_followers',
    emote: 'mc_lock_emote',
  }[lock.cause]
  return key ? t(key) : ''
}

// red = out of the room, yellow = a rule of the room
function chatLockIsRule(lock) {
  return !!lock && lock.cause !== 'banned' && lock.cause !== 'timeout'
}

// a ban only tells; timeouts and room rules hold the send. a rule learned from a kick refusal only tells: nothing
// on kick says the rule was lifted, so a held send could never find out
function chatLockHoldsSend(lock) {
  return !!lock && lock.cause !== 'banned' && lock.holds !== false
}

// kick's own word on your own name: the room says banned (no end), timed out (with its end) or unbanned. Not a
// ban or timeout aimed at us → null. `lift` is the unban.
function chatLockFromKickMod(msg, selfNames, now = Date.now()) {
  if (!msg || !selfNames?.includes(String(msg.targetUser || '').toLowerCase())) return null
  if (msg.action === 'unban') return { lift: true }
  if (msg.action === 'ban') return { cause: 'banned', until: null }
  if (msg.action === 'timeout' && msg.banDuration > 0) return { cause: 'timeout', until: now + msg.banDuration * 1000 }
  return null
}

// what kick's refusal of a send says about you: only a 4xx that names a lasting reason (the wire's `lock`); an outage,
// a timeout, a rate limit or a logged-out answer is no lock
const CHAT_LOCK_KICK_CODE = { banned: 'banned', followers_only: 'followers', subs_only: 'subs' }
function chatLockFromKickRefusal(resp, now = Date.now()) {
  const cause = CHAT_LOCK_KICK_CODE[resp?.lock]
  if (!cause || !(resp.status >= 400 && resp.status < 500)) return null
  return cause === 'banned' ? { cause, until: null } : { cause, until: now + CHAT_LOCK_RULE_RECHECK_MS, holds: false }
}

// the lock keys of the rooms the composer on this tab sends to: the twitch and kick legs the send reaches now.
// [] on a feed, a youtube-only tab, or when a youtube leg is on (that line can still go)
function chatLockTabKeys() {
  if (typeof currentTab === 'undefined') return []
  if (currentTab === 'live') {
    const here = typeof hostPlatform !== 'undefined' && typeof getLiveChannel === 'function' ? getLiveChannel() : ''
    return here && (hostPlatform === 'twitch' || hostPlatform === 'kick') ? [chatLockKey(hostPlatform, here)] : []
  }
  const ch = config?.channels?.find((c) => c.id === currentTab)
  if (!ch) return []
  const on = typeof sendLegsOf === 'function' ? sendLegsOf(ch, '') : { twitch: !!ch.twitch, kick: !!ch.kick }
  if (on.youtube) return []
  return [on.twitch && chatLockKey('twitch', ch.twitch), on.kick && chatLockKey('kick', ch.kick)].filter(Boolean)
}

/** the lock that holds a send to these rooms (null = leg not sent; '' = its room is not known): only when every one
 *  is locked and each lock holds */
function chatLockHeld(twitch, kick, now = Date.now()) {
  const locks = [
    twitch != null && chatLockFor(chatLockKey('twitch', twitch), now),
    kick != null && chatLockFor(chatLockKey('kick', kick), now),
  ].filter((l) => l !== false)
  return locks.length && locks.every(chatLockHoldsSend) ? locks[0] : null
}

/** the lock the composer shows here: every room it sends to is shut (one open room and the line still goes) */
function chatLockHere(now = Date.now()) {
  const keys = chatLockTabKeys()
  if (!keys.length) return null
  const locks = keys.map((k) => chatLockFor(k, now))
  return locks.every(Boolean) ? locks[0] : null
}

// 1s repaint while a timeout counts down; stops itself
let chatLockTimer = null
function chatLockTick() {
  const lock = chatLockHere()
  if (typeof updateInputPlaceholder === 'function') updateInputPlaceholder()
  if (!lock || lock.cause !== 'timeout') {
    clearInterval(chatLockTimer)
    chatLockTimer = null
  }
}
function chatLockArm() {
  if (chatLockTimer) return
  chatLockTimer = setInterval(chatLockTick, 1000)
}

// every signal funnels through here: store, then repaint the composer
function chatLockSet(channel, lock) {
  if (!lock) return
  chatLockPut(channel, lock.cause, lock.until, lock.holds !== false)
  if (lock.cause === 'timeout') chatLockArm()
  if (typeof updateInputPlaceholder === 'function') updateInputPlaceholder()
}

// a kick room's own word on you (the tap's ban / timeout / unban): lock, or lift and repaint
function chatLockKickEvent(msg) {
  const slug = String(msg?.channel || '').toLowerCase()
  const lk = slug ? chatLockFromKickMod(msg, typeof selfNamesFor === 'function' ? selfNamesFor('kick') : []) : null
  if (!lk) return
  if (lk.lift) {
    chatLockClear(chatLockKey('kick', slug))
    if (typeof updateInputPlaceholder === 'function') updateInputPlaceholder()
  } else chatLockSet(chatLockKey('kick', slug), lk)
}

// a line of ours got through on kick: nothing shuts us out of that room
function chatLockKickSent(slug) {
  const k = chatLockKey('kick', slug)
  if (!chatLocks.has(k)) return
  chatLockClear(k)
  if (typeof updateInputPlaceholder === 'function') updateInputPlaceholder()
}
