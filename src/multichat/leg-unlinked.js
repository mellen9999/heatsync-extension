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
const linkedLegs = new Set() // platforms proven logged in, this page (seedUnlinkedLegs)
const saidUnlinked = new Set() // `${tab}|${platform}` already told
let unlinkedProbeAt = 0
const SEND_PROBE_CAP_MS = 4000 // the most a send waits on the login probe (readyLegsForSend)
let sendProbing = false // a send is waiting on the probe: its repeats (Enter held, a click) are the same submit

/**
 * The message key for a twitch sign-in need: "log into twitch.tv to chat" for a browser with no twitch login (or one
 * whose name cannot be read), "sign-in failed, log in again" only when a login exists and twitch turned it down.
 * Asks the browser (getTwitchLoginAsync never rejects).
 * @param {string} result the leg's answer ('auth_failed' | 'no_user')
 * @returns {Promise<string>}
 */
const twitchLoginKey = (result) =>
  getTwitchLoginAsync().then((r) =>
    result === 'auth_failed' && r.loggedIn ? 'mc_input_auth_failed' : 'mc_notif_login_twitch',
  )

/**
 * The reason a twitch leg's failed send is recorded under. A twitch login that was never made is its own reason, so the
 * retry toast, the red row and the way in all say "log into twitch.tv to chat" once, and nothing says a sign-in "failed"
 * that was never tried. On kick.com the login a person can see is kick's, so that is the one named when kick is in the tab.
 * A login that exists and was turned down keeps its own reason ("sign-in failed"). Anything else passes through.
 * The browser is asked (getTwitchLoginAsync never rejects); one that does not answer in 1.5s is not proof of anything.
 * @param {string} result the leg's answer
 * @param {{ kick?: boolean }} joined the legs of the tab
 * @returns {Promise<string>}
 */
async function twitchFailReason(result, joined) {
  if (result !== 'auth_failed' && result !== 'no_user') return result
  const out = await Promise.race([getTwitchLoginAsync(), new Promise((r) => setTimeout(r, 1500, { loggedIn: true }))])
  if (out?.loggedIn) return result
  return typeof hostPlatform !== 'undefined' && hostPlatform === 'kick' && joined?.kick
    ? 'kick_not_logged_in'
    : 'twitch_not_logged_in'
}

/** record a failed twitch leg under its reason (twitchFailReason) and, when a login is the way out, say so once */
async function failTwitchSend(synthId, result, joined) {
  const why = await twitchFailReason(result, joined)
  markPendingFailed(synthId, why)
  if (why === 'auth_failed' || why === 'no_user') emitTwitchLoginNeed(why)
}

/** tell the twitch sign-in need through the toast (twitch-auth-required) */
const emitTwitchLoginNeed = (result) =>
  twitchLoginKey(result).then((k) => {
    try {
      HsNotifs.emit('twitch-auth-required', { text: t(k) })
    } catch (_) {}
  })

/** is this leg's answer "not logged in" rather than a refusal of this line */
function isUnlinkedResult(platform, result) {
  return typeof result === 'string' && !!UNLINKED_RESULTS[platform]?.has(result)
}

/**
 * A leg answered "not logged in". It is skipped from now on; the first time on this tab it is said
 * once through `say(platform)`.
 * @returns {boolean} true when this call said it
 */
function noteLegUnlinked(platform, tab, say) {
  unlinkedLegs.add(platform)
  linkedLegs.delete(platform)
  const key = `${tab}|${platform}`
  if (saidUnlinked.has(key)) return false
  saidUnlinked.add(key)
  try {
    say?.(platform)
  } catch (_) {}
  return true
}

const seededLegs = new Set() // platforms asked once this page (seedUnlinkedLegs)

/**
 * Before the first send of a page from a tab that sends to ONE leg until you choose more (send-targets.js), find
 * out which joined legs are provably not logged in, so the default is one you can send on. Asked once per
 * platform per page; `loggedOut(platform)` answers true only on proof (an unknown answer leaves the leg alone).
 * Youtube has no login to ask about and is never seeded. Silent: the leg is skipped, nothing is said.
 * @param {string[]} platforms
 * @param {(platform: string) => Promise<boolean>} loggedOut
 * @param {(platform: string) => Promise<boolean>} [loggedIn] true only on proof; a proven leg is kept in linkedLegs
 */
async function seedUnlinkedLegs(platforms, loggedOut, loggedIn) {
  for (const p of platforms) {
    if (p === 'youtube' || seededLegs.has(p)) continue
    seededLegs.add(p)
    if (unlinkedLegs.has(p)) continue
    let out = false
    try {
      out = (await loggedOut(p)) === true
    } catch (_) {}
    if (out) {
      unlinkedLegs.add(p)
      continue
    }
    try {
      if (loggedIn && (await loggedIn(p)) === true) linkedLegs.add(p)
    } catch (_) {}
  }
}

/**
 * The legs a send skips. Known signed out, plus: an untouched tab joined to twitch and kick never lands on a kick leg
 * that is not proven logged in while twitch is (a person who never chose kick is not sent there on a guess, a live
 * kick room or a failed login probe included). Chosen tabs keep only the known signed out. The leg of the line being
 * answered is never guessed away: replying to a kick line is a choice of kick, so only proof that you are signed out
 * of kick sets the reply aside (resolveSendTargets).
 * @param {any} ch the channel tab
 * @param {string} [answered] replyLegOf(replyState)
 * @returns {Set<string>}
 */
function legsSkipFor(ch, answered = '') {
  const joined = { twitch: !!ch?.twitch, kick: !!ch?.kick, youtube: !!ch?.youtube }
  const skip = new Set(unlinkedLegs)
  if (!joined.twitch || !joined.kick || sendLegsChosen(ch.sendTargets, ch.more?.length ? tabJoinedLegs(ch) : joined))
    return skip
  if (skip.has('twitch') || linkedLegs.has('kick') || answered === 'kick') return skip
  const twitchIn = linkedLegs.has('twitch') || (typeof getTwitchAuthToken === 'function' && !!getTwitchAuthToken())
  if (twitchIn) skip.add('kick')
  return skip
}

/**
 * The legs a send from this tab reaches now: the shared rule (resolveSendTargets) over what the tab joins, what is
 * known signed out, what is live and the platform of the line being answered. Every composer reader asks this, so
 * the tag, the counter, the emote law and the send agree.
 * @param {any} ch the channel tab
 * @param {string} [answered] replyLegOf(replyState)
 * @returns {{twitch: boolean, kick: boolean, youtube: boolean} & Record<string, boolean>} a tab with extra channels
 *   also answers each of them by leg id
 */
function sendLegsOf(ch, answered = '') {
  return resolveSendTargets(
    ch.sendTargets,
    ch.more?.length ? tabJoinedLegs(ch) : { twitch: !!ch.twitch, kick: !!ch.kick, youtube: !!ch.youtube },
    { skip: legsSkipFor(ch, answered), live: liveLegsOf(ch), replyTo: answered || null },
  )
}

/**
 * Did the person turn this leg on themselves (chosen on the tab) or answer a line from that platform? Only then is
 * "not logged in" said out loud; a default or a handoff leg is skipped without a word.
 */
function legWasAsked(ch, leg, replyState) {
  return ch?.sendTargets?.[leg] === true || replyLegOf(replyState) === leg
}

/** the joined platforms still to ask about before this page's first send (none once asked) */
function unseededLegs(platforms) {
  return platforms.filter((p) => p !== 'youtube' && !seededLegs.has(p))
}

/**
 * The joined legs not yet asked about this page that a send needs to know: those of an untouched tab (it sends to one),
 * and the platform of a line being answered, which the send tries first (a reply to a kick line learns whether kick
 * is signed out before it goes there, chosen tab or not).
 */
function legsToAsk(ch, joined, answered = '') {
  const legs = SEND_LEGS.filter((p) => joined[p])
  if (legs.length < 2) return []
  /** @type {Set<string>} */
  const ask = new Set(sendLegsChosen(ch.sendTargets, joined) ? [] : legs)
  if (joined[answered]) ask.add(platformOfSendLeg(answered))
  return unseededLegs([...ask])
}

/** a send has something to ask or bring back first (sync, so a send with nothing to ask never yields before it clears the box) */
function legsNeedReady(ch, joined, answered = '') {
  return unlinkedLegs.size > 0 || legsToAsk(ch, joined, answered).length > 0
}

/**
 * Before the legs are chosen for a send: ask about the joined legs not asked yet (a tab on its default sends to the
 * first one it can send on) and bring back the legs that are logged in again. Resolves false when this same submit is
 * already being asked (a repeat of Enter or a click: the caller returns), true to go on.
 * @param {any} ch the channel tab (its sendTargets)
 * @param {{twitch?: boolean, kick?: boolean, youtube?: boolean}} joined
 * @param {string} [answered] replyLegOf(replyState)
 */
async function readyLegsForSend(ch, joined, answered = '') {
  const ask = legsToAsk(ch, joined, answered)
  if (sendProbing) return false
  sendProbing = true
  try {
    // bounded: a service worker that never answers must not hold every later send behind a probe that never ends (each
    // would return here with no word, the box full and nothing sent). Past the cap the send goes on with what is known.
    await Promise.race([
      (async () => {
        await seedUnlinkedLegs(ask, legLoggedOut, legLoggedIn)
        if ((await probeUnlinkedLegs(legLoggedIn)) || ask.length) updateSendStrip()
      })(),
      new Promise((resolve) => setTimeout(resolve, SEND_PROBE_CAP_MS)),
    ])
  } finally {
    sendProbing = false
  }
  return true
}

/**
 * The leg that takes a line its default leg could not send ("not logged in"): the leg an untouched tab would send to
 * without `from` (the first live one, else the first, in twitch, kick, youtube order) among the joined legs not known
 * signed out (youtube only when its stream is known), or undefined.
 * @param {{twitch?: boolean, kick?: boolean, youtube?: boolean}} joined
 * @param {string} from the leg that answered unlinked
 * @param {boolean} ytKnown the youtube stream is known (a send reaches it)
 * @param {Set<string>|null} [live] legs streaming now (liveLegsOf)
 * @returns {'twitch'|'kick'|'youtube'|undefined}
 */
function nextHandoffLeg(joined, from, ytKnown, live) {
  const able = SEND_LEGS.filter((p) => joined[p] && p !== from && !unlinkedLegs.has(p) && (p !== 'youtube' || ytKnown))
  const pick = resolveSendTargets(null, Object.fromEntries(able.map((p) => [p, true])), { live })
  return able.find((p) => pick[p])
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
// `asked` false (a leg the person never chose): skipped and remembered, never said.
function quietUnlinkedLeg(leg, result, tab, asked = true) {
  if (!isUnlinkedResult(leg, result)) return false
  noteLegUnlinked(leg, tab, (p) => {
    if (!asked) return // twitch: a login that was refused says so; none says log in (the toast's own default)
    const say = (textKey) => {
      try {
        HsNotifs.emit(`leg-unlinked-${p}`, { tab, textKey })
      } catch (_) {}
    }
    if (p === 'twitch') twitchLoginKey(result).then(say)
    else say()
  })
  updateSendStrip()
  return true
}

// proof a platform is NOT logged in right now: only a real answer of "no" counts, never a failed ask
async function legLoggedOut(platform) {
  if (platform === 'kick') return (await safeSendMessage({ type: 'kick_session_status' }))?.loggedIn === false
  if (platform === 'twitch') {
    if (getTwitchAuthToken()) return false
    return (await safeSendMessage({ type: 'twitch_auth_status' }))?.loggedIn === false
  }
  return false
}

// proof a platform is logged in right now (the probe in leg-unlinked.js); false when not or unknown
async function legLoggedIn(platform) {
  if (platform === 'kick') return (await safeSendMessage({ type: 'kick_session_status' }))?.loggedIn === true
  if (platform === 'twitch') return (await getTwitchLoginAsync())?.loggedIn === true
  return false
}
