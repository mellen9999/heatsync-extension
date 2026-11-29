// A leg you cannot send on because you are not logged in over there (kick signed out, no twitch
// login) is a known state, not a refused send. It is said once per tab per session, with the way
// in; after that the leg is skipped on every send without a row, a toast or a line, and the send
// tag stops naming it. Logging in brings it back (probeUnlinkedLegs): no reload. A real refusal
// (banned word, slow mode, followers-only) is none of this and keeps its failed row.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).

// what a leg answers when there is no login behind it (kick-send.js, auth-irc.js)
const UNLINKED_RESULTS = {
  kick: new Set(['kick_not_logged_in']),
  twitch: new Set(['auth_failed', 'no_user']),
}

const unlinkedLegs = new Set() // platforms known signed out, this session
const saidUnlinked = new Set() // `${tab}|${platform}` already told
let unlinkedProbeAt = 0
let sendProbing = false // a send is waiting on the probe: its repeats (Enter held, a click) are the same submit

/** is this leg's answer "not logged in" rather than a refusal of this line */
function isUnlinkedResult(platform, result) {
  return typeof result === 'string' && !!UNLINKED_RESULTS[platform]?.has(result)
}

/** the platforms a send skips quietly (a live Set: read, never write) */
function legsKnownUnlinked() {
  return unlinkedLegs
}

/**
 * A leg answered "not logged in". It is skipped from now on; the first time on this tab it is said
 * once through `say(platform)`.
 * @returns {boolean} true when this call said it
 */
function noteLegUnlinked(platform, tab, say) {
  unlinkedLegs.add(platform)
  const key = `${tab}|${platform}`
  if (saidUnlinked.has(key)) return false
  saidUnlinked.add(key)
  try {
    say?.(platform)
  } catch (_) {}
  return true
}

/**
 * Bring back the legs that are logged in again. `loggedIn(platform)` answers true only on proof.
 * @param {(platform: string) => Promise<boolean>} loggedIn
 * @param {number} [minGapMs] skip when asked again inside this gap (the focus / tag callers)
 * @returns {Promise<boolean>} true when a leg came back
 */
async function probeUnlinkedLegs(loggedIn, minGapMs = 0) {
  if (!unlinkedLegs.size) return false
  const now = Date.now()
  if (minGapMs && now - unlinkedProbeAt < minGapMs) return false
  unlinkedProbeAt = now
  let back = false
  for (const p of [...unlinkedLegs]) {
    let ok = false
    try {
      ok = (await loggedIn(p)) === true
    } catch (_) {}
    if (!ok) continue
    unlinkedLegs.delete(p)
    for (const k of [...saidUnlinked]) if (k.endsWith(`|${p}`)) saidUnlinked.delete(k)
    back = true
  }
  return back
}

// A leg that answered "not logged in" while the other posted: said once on this tab (notifs.js
// leg-unlinked), skipped on every later send, named by the send tag no more.
// Returns true when it was that, so no failed row is made for it.
function quietUnlinkedLeg(leg, result, tab) {
  if (!isUnlinkedResult(leg, result)) return false
  noteLegUnlinked(leg, tab, (p) => {
    try {
      HsNotifs.emit(`leg-unlinked-${p}`, { tab })
    } catch (_) {}
  })
  updateSendTag()
  return true
}

// proof a platform is logged in right now (the probe in leg-unlinked.js); false when not or unknown
async function legLoggedIn(platform) {
  if (platform === 'kick') return (await safeSendMessage({ type: 'kick_session_status' }))?.loggedIn === true
  if (platform === 'twitch') return (await getTwitchLoginAsync())?.loggedIn === true
  return false
}
