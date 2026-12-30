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
 * tests/send-targets-vectors.test.js; the site's own port is shared/send-targets.ts). A tab joined to several
 * legs sends to ONE until you choose more (settled 12-06): a leg is on only when `sendTargets[id] === true`.
 * Nothing chosen → the default leg, a platform's first channel (its primary) that is live and you can send on, else
 * one you can send on; a live extra channel never outranks its own platform's primary. A reply also goes where the
 * line it answers came from, and in a platform with several channels in the tab ONLY there. Never nowhere.
 *
 * A leg is a channel: a primary's id is its platform (`twitch`), an extra's is its leg key (`twitch:name`). The
 * tab's order is twitch, kick, youtube, then the extras as written. `skip` names a platform (every leg of it) or one
 * leg; `live` and `replyTo` name legs. A tab with extra channels passes their leg keys as well as its platforms.
 * @param {Record<string, unknown>|null|undefined} sendTargets the tab's synced choice
 * @param {Record<string, unknown>|null|undefined} linkedPlatforms the legs joined (a platform, or a leg key)
 * @param {{skip?: Set<string>|null, live?: Set<string>|null, replyTo?: string|null}} [opts] skip = known unable
 *   (legsSkipFor); live = legs streaming now (liveLegsOf); replyTo = the leg of the line being answered
 * @returns {{twitch: boolean, kick: boolean, youtube: boolean} & Record<string, boolean>} every joined leg id, on or off
 *   (the three platforms always present)
 */
function resolveSendTargets(sendTargets, linkedPlatforms, opts) {
  const joined = joinedSendLegs(linkedPlatforms)
  /** @type {{twitch: boolean, kick: boolean, youtube: boolean} & Record<string, boolean>} */
  const out = { twitch: false, kick: false, youtube: false }
  for (const id of joined) out[id] = false
  if (!joined.length) return out
  let on = joined.filter((p) => sendTargets?.[p] === true)
  // a chosen leg you can't send on sits out, while another chosen one is left to carry the line
  const able = on.filter((p) => !sendLegSkipped(opts?.skip, p))
  if (able.length) on = able
  const reply = answeredSendLeg(joined, opts)
  const alone = replyAloneLeg(joined, opts)
  if (alone) on = [alone]
  else if (!on.length) on = [reply ?? defaultSendLeg(joined, opts)]
  else if (reply && !on.includes(reply)) on.push(reply)
  for (const p of on) out[p] = true
  return out
}

/** the tab's joined legs in the tab's order: the primaries (twitch, kick, youtube), then the extras as written */
function joinedSendLegs(linked) {
  return [
    ...SEND_LEGS.filter((p) => !!linked?.[p]),
    ...Object.keys(linked ?? {}).filter((k) => k.includes(':') && !!linked?.[k]),
  ]
}

/** the platform a leg id belongs to (`twitch:name` → `twitch`) */
function platformOfSendLeg(id) {
  return id.split(':', 1)[0]
}

// a platform in `skip` is every leg of it; a leg key is that leg alone
function sendLegSkipped(skip, id) {
  return !!skip && (skip.has(id) || (id.includes(':') && skip.has(platformOfSendLeg(id))))
}

// the one leg an untouched tab sends to: a platform's first channel that is live and sendable, else sendable, else any
// channel you can send on, else the first joined. An extra never outranks its own platform's first channel
function defaultSendLeg(joined, opts) {
  const heads = joined.filter((p, i) => joined.findIndex((q) => platformOfSendLeg(q) === platformOfSendLeg(p)) === i)
  return (
    heads.find((p) => !sendLegSkipped(opts?.skip, p) && opts?.live?.has(p)) ??
    heads.find((p) => !sendLegSkipped(opts?.skip, p)) ??
    joined.find((p) => !sendLegSkipped(opts?.skip, p)) ??
    joined[0]
  )
}

// the joined leg a reply also goes to; not when you cannot send there and another joined leg you can send on is left
// (it steps aside and the line carries the author as an @name, replyAsideLeg)
function answeredSendLeg(joined, opts) {
  const p = joined.find((l) => l === opts?.replyTo)
  return p && sendLegSkipped(opts?.skip, p) && joined.some((l) => l !== p && !sendLegSkipped(opts?.skip, l))
    ? undefined
    : p
}

// the one leg a reply goes to ALONE: the answered leg, when its platform has more than one channel in the tab
function replyAloneLeg(joined, opts) {
  const p = answeredSendLeg(joined, opts)
  return p && joined.filter((l) => platformOfSendLeg(l) === platformOfSendLeg(p)).length > 1 ? p : undefined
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
  // an extra channel is a leg of its own: its key is `twitch:name`
  if (ch.more?.length && typeof tabExtraLegs === 'function') {
    for (const l of tabExtraLegs(ch)) {
      const name =
        l.platform === 'youtube' && typeof tabYtHandle === 'function' ? tabYtHandle({ youtube: l.value }) : l.channel
      if (isChannelLive(name, l.platform)) live.add(l.key)
    }
  }
  return live
}

/** the send leg a reply answers ('twitch' | 'kick' | 'youtube'), '' when this is no reply */
function replyLegOf(rs) {
  const p = rs?.platform || ''
  const leg = /^(youtube|yt)$/.test(p) ? 'youtube' : p
  // a twitch row names no platform (its channel alone says where it came from)
  if ((!leg && !rs?.channel) || typeof tabReplyLegId !== 'function') return leg
  // in a tab holding extra channels the line answered came from ONE of them: its leg id
  const ch = typeof config === 'undefined' ? null : config.channels?.find((c) => c.id === currentTab)
  return ch?.more?.length ? tabReplyLegId(ch, rs) : leg
}

/** true when a tab has made a choice of its own (some joined leg is `true`), so its default does not apply */
function sendLegsChosen(sendTargets, linkedPlatforms) {
  return joinedSendLegs(linkedPlatforms).some((p) => sendTargets?.[p] === true)
}

/**
 * The tab's choice after one leg is switched (toggleSendTarget in the shared vectors): every joined leg written
 * out, what you saw is what is kept; null when it would switch the last one off or the leg is not joined.
 * @returns {Record<string, boolean>|null}
 */
function nextSendTargets(sendTargets, linkedPlatforms, platform, enabled, opts) {
  if (!linkedPlatforms?.[platform]) return null
  const joined = joinedSendLegs(linkedPlatforms)
  // a tab already chosen keeps its choice (a leg sitting out for now stays chosen); an untouched one starts from the
  // leg it was sending to
  const now = sendLegsChosen(sendTargets, linkedPlatforms)
    ? null
    : resolveSendTargets(sendTargets, linkedPlatforms, { skip: opts?.skip, live: opts?.live })
  /** @type {Record<string, boolean>} */
  const next = {}
  for (const p of joined) next[p] = p === platform ? enabled : now ? now[p] : sendTargets?.[p] === true
  return joined.some((p) => next[p]) ? next : null
}

/**
 * The leg the target key steps to: the next joined leg after the first one the line goes to now, in the tab's
 * order, wrapping, passing over a leg you cannot send on. Null when nothing else can carry the line.
 * @returns {string|null}
 */
function nextSendLeg(sendTargets, linkedPlatforms, opts) {
  const joined = joinedSendLegs(linkedPlatforms)
  if (joined.length < 2) return null
  const now = resolveSendTargets(sendTargets, linkedPlatforms, opts)
  const from = Math.max(
    0,
    joined.findIndex((p) => now[p]),
  )
  for (let i = 1; i <= joined.length; i++) {
    const id = joined[(from + i) % joined.length]
    if (!sendLegSkipped(opts?.skip, id)) return id === joined[from] ? null : id
  }
  return null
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
    SEND_LEGS.includes(/** @type {any} */ (platformOfSendLeg(replyTo))) &&
    linkedPlatforms?.[replyTo] &&
    !resolved?.[replyTo]
    ? replyTo
    : ''
}

/**
 * Map a YouTube send-relay error code → a short, lowercase, actionable line.
 * A send drives a real logged-in youtube.com tab; each failure is about that
 * tab — missing, logged-out, still loading, or YT refusing the message. With no
 * tab, heatsync's own route may post instead; its refusals ride as 'yt_<code>'.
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
    case 'no_video':
      return t('mc_yt_send_open_stream')
    case 'no_youtube_tab':
      return t('mc_yt_send_no_tab')
    // heatsync's own route answered with no tab on the stream: 'yt_' keeps these apart from the tab path's
    // codes ('chat_disabled' below means "log in to youtube"). Same words as the row (send-mark.js).
    case 'yt_not_linked':
      return t('mc_yt_send_not_linked')
    case 'yt_needs_post_permission':
      return t('mc_yt_send_needs_post_permission')
    case 'yt_not_live':
      return t('mc_yt_send_not_live')
    case 'yt_chat_disabled':
      return t('mc_yt_send_chat_off')
    case 'yt_quota_exhausted':
      return t('mc_yt_send_quota_exhausted')
    case 'yt_rate_limited':
      return t('mc_yt_send_rate_limited')
    // the tab path's own sign-in need, and heatsync's answer to a youtube send with no session
    // ({ok:false, error:'auth_required', reqId}): both say what to do, a bare code never reaches the toast
    case 'chat_disabled':
    case 'auth_required':
    case 'yt_auth_required':
    // no chat frame or no box, and no youtube login in this browser (06-message-gate.js sendYoutubeChat)
    case 'yt_not_logged_in':
      return t('mc_yt_send_login')
    case 'no_input':
      return t('mc_yt_send_loading')
    case 'send_disabled':
      return t('mc_yt_send_blocked')
    case 'send_not_confirmed':
      return t('mc_yt_send_not_confirmed')
    case 'bridge_timeout':
    case 'no_chat_frame':
      return t('mc_yt_send_bridge_timeout')
    case 'connect_failed':
      return t('mc_notif_r_connect_failed')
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
