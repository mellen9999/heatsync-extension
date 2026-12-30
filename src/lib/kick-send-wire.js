/**
 * The kick chat send, on the wire: one definition for both ways it goes out.
 * A kick.com tab's content script (content.js kick_send_relay) and the service
 * worker's direct post (03-identity-cosmetics.js) both build the request here
 * and read kick's answer here, so the two cannot drift. The service worker
 * cannot import: build.js puts this file ahead of its parts (BG_LIB) and into
 * content.js (ENTRY_MODULES). The badge string of a kick line lives here too, for the
 * same reason: the worker's parts and the page's reader all make it.
 */

/**
 * The "name/version" badge string a kick line carries, from kick's badge objects. The
 * server's relay and the archive send {name, version:'1', count}, kick's own socket
 * {type, text, count}: the sub's months ride in `count` (version is always '1'), and
 * the sub art is picked by them. Only a subscriber takes months; any other badge keeps
 * its version (a gifter's count is gifts, not a tier). Kick's verified mark is no entry in the
 * server's list but a flag beside it (`isVerified`): a true flag adds the mark once.
 * @param {any} badges
 * @param {any} [verified]
 * @returns {string}
 */
export function kickBadgeString(badges, verified) {
  const list = Array.isArray(badges) ? badges : []
  const out = list.map((b) => {
    const name = b?.type || b?.name || 'badge'
    const months = name === 'subscriber' && Number.isInteger(b.count) && b.count > 0 ? b.count : 0
    return `${name}/${months || b?.version || b?.count || '1'}`
  })
  if (verified === true && !out.some((b) => b.startsWith('verified/'))) out.push('verified/1')
  return out.join(',')
}

/**
 * The one key a kick celebration notice has, whichever way it reached the page: the live relay
 * frame, the server's day-of-history replay, or the row already in the ring. A first sub and a
 * 1-month renewal are one kind (months count from 1); a gift counts at most 10 recipients, the
 * most the replay carries, so a 40-person gift matches its replay.
 * @param {{kind?: string, channel?: any, username?: any, eventType?: any, months?: any, giftees?: any, amount?: any}} n
 * @returns {string}
 */
export function kickNoticeKey(n) {
  const who = `${String(n.channel || '').toLowerCase()}|${n.username || ''}`
  if (n.kind === 'kicks') return `k|${who}|${Number(n.amount) || 0}`
  const gift = n.eventType === 'gift'
  const months = gift ? 0 : Math.max(1, Number(n.months) || 1)
  const seats = Array.isArray(n.giftees) ? Math.min(n.giftees.length, 10) : 0
  return `s|${who}|${gift ? 'gift' : 'sub'}|${months}|${seats}`
}

/**
 * The one request for a send: kick's own client payload shape, reply-shaped when
 * the caller carries a parent ref. Tokens arrive URL-encoded off the cookie jar.
 * @param {{channelId: string|number, content: string, reply?: any, xsrfToken?: string, sessionToken?: string}} message
 */
export function kickSendRequest(message) {
  const body = message.reply?.id
    ? {
        content: message.content,
        type: 'reply',
        metadata: {
          original_message: { id: message.reply.id, content: message.reply.content || '' },
          original_sender: {
            id: message.reply.senderId != null ? Number(message.reply.senderId) : 0,
            username: message.reply.senderUsername || '',
          },
        },
      }
    : { content: message.content, type: 'message' }
  /** @type {Record<string, string>} */
  const headers = { 'Content-Type': 'application/json' }
  // kick dropped the XSRF cookie; send the header only when the cookie came along
  if (message.xsrfToken) headers['X-XSRF-TOKEN'] = decodeURIComponent(message.xsrfToken)
  // Kick requires Authorization: Bearer <session_token> on sends now —
  // cookies+XSRF alone 403 "User is not authenticated" (2026-07).
  if (message.sessionToken) headers.Authorization = `Bearer ${decodeURIComponent(message.sessionToken)}`
  return {
    url: `https://kick.com/api/v2/messages/send/${message.channelId}`,
    init: {
      method: 'POST',
      headers,
      credentials: /** @type {RequestCredentials} */ ('include'),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    },
  }
}

/**
 * kick's answer to a send, as the result every caller reads. A 2xx carries the
 * posted message's id and who sent it (kick's own word for OUR send: an id to
 * stamp the echo with, the login we post as); anything else is the plain-english
 * reason plus the status and a machine code (never the raw body).
 * @param {{ok: boolean, status: number, text: () => Promise<string>}} r
 */
export async function kickSendAnswer(r) {
  const raw = await r.text().catch(() => '')
  if (r.ok) {
    try {
      const b = JSON.parse(raw)
      return { ok: true, messageId: b?.data?.id || null, username: b?.data?.sender?.username || null }
    } catch (_) {
      return { ok: true }
    }
  }
  const lock = kickLockCode(raw)
  return {
    ok: false,
    error: explainKickSendError(r.status, raw),
    status: r.status,
    code: kickSendErrorCode(raw),
    ...(lock && { lock }),
  }
}

/**
 * A fetch that threw instead of answering. A 10s timeout is normalized to the
 * literal 'timeout' (the POST may already be live in chat: no auto-retry);
 * other errors keep their message (a connection failure means it never landed).
 * @param {any} e
 */
export function kickSendThrown(e) {
  return { ok: false, error: e?.name === 'TimeoutError' ? 'timeout' : e?.message || 'kick send failed' }
}

// Machine-readable code for send-body shapes kick-send.js's retry logic
// needs to recognize (INVALID_EMOTE_ERROR → strip emote tokens and resend).
// Kept separate from explainKickSendError's human text so a retry decision
// never depends on parsing user-facing copy.
export function kickSendErrorCode(raw) {
  if (/INVALID_EMOTE/i.test(String(raw || ''))) return 'invalid_emote'
  if (KICK_LINKS_OFF.test(kickSaid(raw))) return 'links_off'
  return null
}

// kick's own words for a refusal: the message text of its JSON body, or a short plain-text body, one line,
// capped (never raw json, never markup). '' when it said nothing usable.
function kickSaid(raw) {
  let body = null
  try {
    body = JSON.parse(raw)
  } catch (_) {}
  const m = body
    ? body.message || body.status?.message || body.error
    : /^[^<{[]{1,200}$/.test(String(raw || '').trim())
      ? raw
      : ''
  return typeof m === 'string' ? m.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
}

// kick's own words for a refusal, one lowercase line with `_` and `-` read as breaks: a code in capitals
// (FOLLOWERS_ONLY_ERROR) and a sentence read the same. From `message`, else `status.message`, else `error` (the
// first that is text), else the plain body; at most 400 characters. The rule is the site's, as data
// (shared/kick-refusal.vectors.json, tests/kick-refusal-vectors.test.js); the site holds it in shared/kick-refusal.ts.
function kickRefusalWords(raw) {
  let text = String(raw || '')
  try {
    const b = JSON.parse(raw)
    const said = [b?.message, b?.status?.message, b?.error].find((x) => typeof x === 'string' && x)
    if (said) text = said
  } catch (_) {}
  return text.toLowerCase().slice(0, 400).replace(/[_-]+/g, ' ')
}

// What a refusal says: 'banned', 'followers_only', 'subs_only', 'slow_mode', or null (the vectors' own words). The one
// reader for the toast (explainKickSendError) and the box's lock, so they never disagree. Whole words only. What is
// about the LINE, not about you, reads null first: a banned / blocked word, term, phrase or link, and anything that
// names an emote (a sub-only emote is not a sub-only room). The real shapes are unproven until a live refusal is seen.
function kickRefusalCause(raw) {
  const w = kickRefusalWords(raw)
  if (
    /\b(?:banned|blocked|prohibited|forbidden|restricted)\s+(?:words?|terms?|phrases?|links?|urls?|emotes?)\b/.test(
      w,
    ) ||
    /\b(?:words?|terms?|phrases?|links?|urls?)\b.*\b(?:banned|blocked)\b/.test(w) ||
    /\bemotes?\b/.test(w)
  )
    return null
  if (/\b(?:banned|ban)\b/.test(w)) return 'banned'
  if (/\bfollowers?\b/.test(w) && /\bonly\b/.test(w)) return 'followers_only'
  if (/\b(?:subscribers?|subs?)\b/.test(w) && /\bonly\b/.test(w)) return 'subs_only'
  if (/\bslow/.test(w)) return 'slow_mode'
  return null
}

// the composer's lock word, its own field on the answer, never `code`: the retry logic keys off `code` and must not
// depend on copy. Slow mode is a rule of the room, not a lock on you: no word.
function kickLockCode(raw) {
  const c = kickRefusalCause(raw)
  return c === 'slow_mode' ? null : c
}

// a chatroom that refuses links says so in its own message (link / url / hyperlink)
const KICK_LINKS_OFF = /\b(links?|urls?|hyperlinks?)\b/i

// What a followers-only refusal says when the room's minimum is known (kick's followers_mode.min_duration, in
// minutes): how long to have followed, not "follow the channel" (a person who already followed was told to follow).
// null with no minimum (0 or unknown): the caller keeps its plain words. The same words are the site's and every app's.
export function kickFollowWords(mins) {
  const n = Math.floor(Number(mins))
  if (!(n > 0)) return null
  return `followers-only mode: you need to have followed for ${n} ${n === 1 ? 'minute' : 'minutes'}`
}

// Translate kick's send-endpoint rejection into the same copy twitch's IRC
// NOTICE handler uses for the equivalent case (src/_locales/en/messages.json
// mc_irc_notice_*) — never the raw status/body, which used to land straight
// in the retry toast as e.g. '403: {"status":{"message":"..."}}'. Kick's
// exact wording isn't pinned down here (no confirmed-live sample of every
// mode's rejection body), so this
// matches on the response's own message text rather than a fixed status
// code per condition, and degrades to a clean generic line instead of ever
// surfacing kick's raw body.
export function explainKickSendError(status, raw, followMins) {
  let body = null
  try {
    body = JSON.parse(raw)
  } catch (_) {}
  const msg = String(body?.message || body?.status?.message || raw || '').toLowerCase()
  const cause = kickRefusalCause(raw)
  if (cause === 'banned') return 'you are banned from this channel'
  if (cause === 'followers_only')
    return kickFollowWords(followMins) || 'followers-only mode — follow the channel to chat'
  if (cause === 'subs_only') return 'subscribers-only — sub to chat here'
  if (cause === 'slow_mode') return 'slow mode — please wait a moment'
  if (status === 429 || /rate.?limit/.test(msg)) return 'kick rate limited — wait a moment'
  if (
    status === 401 ||
    status === 403 ||
    status === 419 ||
    /not authenticated|not logged in|unauthenticated|unauthorized/.test(msg)
  ) {
    return "you're not logged into kick (or your session expired)"
  }
  if (status >= 500) return `kick server error (${status})`
  if (KICK_LINKS_OFF.test(kickSaid(raw))) return 'kick: links are off in this chat'
  const said = kickSaid(raw).toLowerCase()
  if (said) return `kick: ${said} (${status})`
  return `kick rejected the message (${status})`
}
