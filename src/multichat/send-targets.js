// send-targets.js — pure helpers deciding which linked platforms a chat
// message should be sent to for a given multichat channel config.
//
// No import/export: this file is concatenated (not module-loaded) into the
// multichat-<platform>.js bundle alongside input.js/main.js/channel-mgmt.js
// (see build.js MULTICHAT_MODULES) — plain top-level function declarations
// are shared globals across the whole bundle.

const SEND_LEGS = /** @type {const} */ (['twitch', 'kick', 'youtube'])

/**
 * Where a line typed in a tab goes: one rule for every app (shared/send-targets.vectors.json, run by
 * tests/send-targets-vectors.test.js). A tab joined to several platforms sends to ONE until you choose more
 * (mellen 12-06): a leg is on only when `sendTargets[p] === true`. Nothing chosen → the first joined of twitch,
 * kick, youtube that is live and you can send on, else the first you can send on. A reply also goes where the line
 * it answers came from. Never nowhere.
 * @param {{twitch?: unknown, kick?: unknown, youtube?: unknown}|null|undefined} sendTargets the tab's synced choice
 * @param {{twitch?: unknown, kick?: unknown, youtube?: unknown}|null|undefined} linkedPlatforms the platforms joined
 * @param {{skip?: Set<string>|null, live?: Set<string>|null, replyTo?: string|null}} [opts] skip = known unable
 *   (legsKnownUnlinked); live = legs streaming now (liveLegsOf); replyTo = the platform of the line being answered
 * @returns {{twitch: boolean, kick: boolean, youtube: boolean}}
 */
function resolveSendTargets(sendTargets, linkedPlatforms, opts) {
  const joined = SEND_LEGS.filter((p) => !!linkedPlatforms?.[p])
  const out = { twitch: false, kick: false, youtube: false }
  if (!joined.length) return out
  const skip = opts?.skip
  let on = joined.filter((p) => sendTargets?.[p] === true)
  // a chosen leg you can't send on sits out, while another chosen one is left to carry the line
  const able = on.filter((p) => !skip?.has(p))
  if (able.length) on = able
  // a reply to a platform you cannot send on (kick, signed out) is not lost on it: it steps aside while another leg
  // can carry the line, and with none it stays so the send says how to sign in
  const answered = joined.find((p) => p === opts?.replyTo)
  const reply =
    answered && skip?.has(answered) && joined.some((p) => p !== answered && !skip.has(p)) ? undefined : answered
  // an untouched tab: a live leg you can send on, else one you can send on
  const live = opts?.live
  if (!on.length)
    on = [reply ?? joined.find((p) => !skip?.has(p) && live?.has(p)) ?? joined.find((p) => !skip?.has(p)) ?? joined[0]]
  else if (reply && !on.includes(reply)) on.push(reply)
  for (const p of on) out[p] = true
  return out
}

/**
 * The legs of a tab streaming live now, for resolveSendTargets' `live` (an untouched tab talks to a live leg first).
 * Reads the bundle's live sets (isChannelLive, main-state.js); where they are not loaded, nothing is live.
 * @returns {Set<string>}
 */
function liveLegsOf(ch) {
  const live = new Set()
  if (!ch || typeof isChannelLive !== 'function') return live
  if (isChannelLive(ch.twitch?.toLowerCase(), 'twitch')) live.add('twitch')
  if (isChannelLive(ch.kick?.toLowerCase(), 'kick')) live.add('kick')
  if (ch.youtube && typeof tabYtHandle === 'function' && isChannelLive(tabYtHandle(ch), 'youtube')) live.add('youtube')
  return live
}

/** the send leg a reply answers ('twitch' | 'kick' | 'youtube'), '' when this is no reply */
function replyLegOf(rs) {
  const p = rs?.platform || ''
  return /^(youtube|yt)$/.test(p) ? 'youtube' : p
}

/** true when a tab has made a choice of its own (some joined leg is `true`), so its default does not apply */
function sendLegsChosen(sendTargets, linkedPlatforms) {
  return SEND_LEGS.some((p) => linkedPlatforms?.[p] && sendTargets?.[p] === true)
}

/**
 * The composer tag's letters: every linked platform in T, K, Y order with whether a send reaches it now. Fewer
 * than two linked platforms → [] (nothing to choose between). The tag shows an off leg in lower case and a click
 * on a letter flips it (nextSendTargets).
 * @returns {Array<{platform: 'twitch'|'kick'|'youtube', on: boolean}>}
 */
function sendTagLegs(sendTargets, linkedPlatforms, skip, live) {
  const all = SEND_LEGS.filter((p) => linkedPlatforms?.[p])
  if (all.length < 2) return []
  const resolved = resolveSendTargets(sendTargets, linkedPlatforms, { skip, live })
  return all.map((platform) => ({ platform, on: !!resolved[platform] }))
}

/**
 * The tab's choice after one platform is switched (toggleSendTarget in the shared vectors): every joined leg written
 * out, what you saw is what is kept; null when it would switch the last one off or the platform is not joined.
 * @returns {{twitch?: boolean, kick?: boolean, youtube?: boolean}|null}
 */
function nextSendTargets(sendTargets, linkedPlatforms, platform, enabled, opts) {
  if (!linkedPlatforms?.[platform]) return null
  // a tab already chosen keeps its choice (a leg sitting out for now stays chosen); an untouched one starts from the
  // leg it was sending to
  const now = sendLegsChosen(sendTargets, linkedPlatforms)
    ? null
    : resolveSendTargets(sendTargets, linkedPlatforms, { skip: opts?.skip, live: opts?.live })
  /** @type {{twitch?: boolean, kick?: boolean, youtube?: boolean}} */
  const next = {}
  for (const p of SEND_LEGS)
    if (linkedPlatforms[p]) next[p] = p === platform ? enabled : now ? now[p] : sendTargets?.[p] === true
  return SEND_LEGS.some((p) => next[p]) ? next : null
}

/** A click on a letter of the composer tag: that channel's sendTargets with the leg flipped, null when the last leg on would go off. */
function flipSendLeg(ch, platform, skip, live) {
  const linked = { twitch: !!ch.twitch, kick: !!ch.kick, youtube: !!ch.youtube }
  return nextSendTargets(
    ch.sendTargets,
    linked,
    platform,
    !resolveSendTargets(ch.sendTargets, linked, { skip, live })[platform],
    {
      skip,
      live,
    },
  )
}

/**
 * Pull the 11-char YouTube video id out of a watch / live / youtu.be url.
 * Returns '' for a bare channel url (/@handle, /channel/UC…, /@handle/live) —
 * those have NO fixed video id, and we must never hand background a guessed id
 * that could open (and send to) the wrong stream's chat. Only a concrete video
 * id ever comes back.
 * @param {string} url
 * @returns {string}
 */
function extractYoutubeVideoId(url) {
  const m = String(url || '').match(
    /(?:[?&]v=|\/live\/|\/shorts\/|youtu\.be\/|\/embed\/)([a-zA-Z0-9_-]{11})(?![a-zA-Z0-9_-])/,
  )
  return m ? m[1] : ''
}

// YouTube live chat's server-side message cap. Never confirmed via a public
// spec, but 200 is the long-observed practical ceiling — exceeding it gets
// the send rejected outright rather than truncated, so we treat it as a hard
// wall and skip the prepend rather than risk the send itself failing.
const YT_CHAT_MAX_LEN = 200

/** Per-platform chat message caps (chars). Twitch and Kick both allow 500. */
const CHAT_MAX_LEN = { twitch: 500, kick: 500, youtube: YT_CHAT_MAX_LEN }

// kick (docs.kick.com/apis/chat) takes 500 grapheme clusters AND at most 2048 UTF-8 bytes
const KICK_MAX_BYTES = 2048
const GRAPHEME_SEGMENTER =
  typeof Intl !== 'undefined' && /** @type {any} */ (Intl).Segmenter
    ? new /** @type {any} */ (Intl).Segmenter(undefined, { granularity: 'grapheme' })
    : null

/** User-perceived characters: a ZWJ family or a flag is one. UTF-16 units where Segmenter is missing. */
function graphemeCount(text) {
  if (!GRAPHEME_SEGMENTER) return text.length
  let n = 0
  for (const _ of GRAPHEME_SEGMENTER.segment(text)) n++
  return n
}

/**
 * What a trimmed line costs against a platform's cap, in that cap's own units (shared/send-limits.vectors.json,
 * run by tests/send-limits-vectors.test.js): twitch and youtube count UTF-16 units; kick counts graphemes, with its
 * 2048-byte ceiling folded in as bytes*500/2048 rounded up, so cost > cap means too long for either reason.
 * @param {'twitch'|'kick'|'youtube'} platform
 * @param {string} text
 * @returns {number}
 */
function sendCost(platform, text) {
  if (platform !== 'kick') return text.length
  const g = graphemeCount(text)
  // 3 bytes per UTF-16 unit is the most there is: a short line is settled without encoding it
  if (text.length * 3 <= KICK_MAX_BYTES && g <= CHAT_MAX_LEN.kick) return g
  return Math.max(g, Math.ceil((new TextEncoder().encode(text).length * CHAT_MAX_LEN.kick) / KICK_MAX_BYTES))
}

/**
 * How long the trimmed text counts against composerCharLimit(legs): the cap minus the room left on the tightest leg.
 * @param {{twitch?: boolean, kick?: boolean, youtube?: boolean}|null|undefined} legs
 * @param {string} text
 * @returns {number}
 */
function composerLength(legs, text) {
  const on = SEND_LEGS.filter((p) => legs?.[p])
  if (!on.length) return text.length
  return composerCharLimit(legs) - Math.min(...on.map((p) => CHAT_MAX_LEN[p] - sendCost(p, text)))
}

/**
 * The "n/limit" counter: silent until the line is within 10% of the cap (the
 * site's warning band), yellow there, red once over. Counts what goes on the
 * wire — trimmed, like every send path.
 * @returns {{text: string, level: 'warn'|'over'}|null}
 */
function charCountLabel(len, limit) {
  if (!(limit > 0) || !(len > limit * 0.9)) return null
  return { text: `${len}/${limit}`, level: len > limit ? 'over' : 'warn' }
}

/**
 * The composer's length cap for what the next send reaches: the tightest cap
 * among the active legs (a mirrored youtube leg is rejected past 200, not
 * truncated). No leg known → the 500 default.
 * @param {{twitch?: boolean, kick?: boolean, youtube?: boolean}|null|undefined} legs
 * @returns {number}
 */
function composerCharLimit(legs) {
  let lim = 500
  for (const p of ['twitch', 'kick', 'youtube']) if (legs?.[p]) lim = Math.min(lim, CHAT_MAX_LEN[p])
  return lim
}

/**
 * A reply that cannot carry its platform's reply id opens with the author's @name, the standing convention of chat:
 * youtube has no reply threading at all, and a reply to a kick line that goes out on twitch (you are signed out of
 * kick) cannot carry kick's id. Twitch/Kick replies that DO reach their own platform never pass through this.
 *
 * - No reply author → passthrough, untouched.
 * - User already typed the mention at the start (any case) → don't double it.
 * - Prepending would blow the tightest cap of the legs the line goes to → skip the prepend rather than truncate
 *   anything; the plain text still sends.
 * - A `/me` line keeps its `/me` in front: the name goes into the action.
 * @param {string} text
 * @param {string|null|undefined} replyAuthor
 * @param {{twitch?: boolean, kick?: boolean, youtube?: boolean}|null|undefined} legs the legs the line goes to
 * @returns {string}
 */
function replyMentionText(text, replyAuthor, legs) {
  const line = String(text || '')
  // yt authors arrive with their own @ (handle form) — strip it or the
  // prepend doubles to "@@name" (seen live 2026-07-18)
  const author = String(replyAuthor || '')
    .trim()
    .replace(/^@+/, '')
  if (!author) return line
  const me = line.match(/^(\/me\s+)([\s\S]*)$/i)
  const body = me ? me[2] : line
  const escapedAuthor = author.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const already = new RegExp(`^@${escapedAuthor}(?:\\s|$)`, 'i').test(body)
  if (already) return line
  const withMention = `@${author} ${body}`
  const limit = composerCharLimit(legs)
  if (composerLength(legs, withMention) > limit) {
    log(`reply mention skipped — @${author} would push send over ${limit} chars`)
    return line
  }
  return me ? me[1] + withMention : withMention
}

/**
 * YouTube live chat has no reply-threading API — sending the bare text drops the reply context entirely, so its copy
 * of a reply opens with "@<author> " (replyMentionText on youtube's 200-char cap). Youtube-leg-only.
 * @param {string} text
 * @param {string|null|undefined} replyAuthor
 * @returns {string}
 */
function ytReplyText(text, replyAuthor) {
  return replyMentionText(text, replyAuthor, { youtube: true })
}

/**
 * The joined platform a reply answers that this send does NOT reach (you cannot send there, so resolveSendTargets
 * sent the line where the tab sends anyway): '' when nothing is answered, the platform is not joined, or it is on.
 * Such a line carries the author's @name (replyMentionText) and its status row says where it went.
 * @param {{twitch?: boolean, kick?: boolean, youtube?: boolean}|null|undefined} resolved resolveSendTargets' answer
 * @param {{twitch?: unknown, kick?: unknown, youtube?: unknown}|null|undefined} linkedPlatforms
 * @param {string|null|undefined} replyTo replyLegOf(replyState)
 * @returns {string}
 */
function replyAsideLeg(resolved, linkedPlatforms, replyTo) {
  return replyTo &&
    SEND_LEGS.includes(/** @type {any} */ (replyTo)) &&
    linkedPlatforms?.[replyTo] &&
    !resolved?.[replyTo]
    ? replyTo
    : ''
}

/**
 * Map a YouTube send-relay error code → a short, lowercase, actionable line.
 * YouTube has no send API usable at scale (Data API ≈ 50 msgs/day per project),
 * so every send drives a real logged-in youtube.com tab; each failure is about
 * that tab — missing, logged-out, still loading, or YT refusing the message.
 * @param {string} err
 * @returns {string}
 */
function youtubeSendErrorMessage(err) {
  // "chat_restricted:<yt's human reason>" — reason travels on the code string
  // (sendYoutubeMessage keeps the string protocol its callers compare against).
  const s = String(err || '')
  if (s.startsWith('chat_restricted')) {
    const reason = s.includes(':') ? s.slice(s.indexOf(':') + 1) : ''
    return reason ? t('mc_yt_send_restricted_reason', [reason.toLowerCase()]) : t('mc_yt_send_restricted')
  }
  switch (err) {
    case 'no_youtube_tab':
    case 'no_video':
      return t('mc_yt_send_open_stream')
    case 'chat_disabled':
      return t('mc_yt_send_login')
    case 'no_input':
      return t('mc_yt_send_loading')
    case 'send_disabled':
      return t('mc_yt_send_blocked')
    case 'send_not_confirmed':
      return t('mc_yt_send_not_confirmed')
    case 'bridge_timeout':
      return t('mc_yt_send_bridge_timeout')
    default:
      return t('mc_yt_send_failed')
  }
}

/**
 * Same job as youtubeSendErrorMessage, for the mod verbs. Only 'not_moderator'
 * had copy — every other code from youtube-content.js's handleYtModAction
 * reached the toast raw, so a mod would read "delete failed: message_not_found".
 * @param {string} err code from the yt mod relay
 * @returns {string}
 */
function youtubeModErrorMessage(err) {
  switch (err) {
    case 'not_moderator':
      return t('mc_yt_mod_not_moderator')
    case 'message_not_found':
      return t('mc_yt_mod_message_not_found')
    case 'no_context_menu':
      return t('mc_yt_mod_no_context_menu')
    case 'action_unmapped':
      return t('mc_yt_mod_action_unmapped')
    case 'yt_rejected':
      return t('mc_yt_mod_rejected')
    case 'not_signed_in':
      return t('mc_yt_mod_not_signed_in')
    case 'no_message':
      return t('mc_yt_mod_no_message')
    default:
      // An unknown code still beats nothing — pass it through rather than
      // flattening every future yt error into one useless sentence.
      return err ? String(err) : t('mc_common_unknown')
  }
}
