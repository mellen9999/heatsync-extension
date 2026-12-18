/**
 * The kick moderation calls (ban / timeout / unban / delete-message, plus the
 * web.kick.com routes), on the wire: one definition for both ways they go out.
 * A kick.com tab's content script (content.js kick_mod_relay) and the service
 * worker's direct call (03-identity-cosmetics.js kickModDirect) both build the
 * request here and read kick's answer here, so the two cannot drift. Same
 * sharing as kick-send-wire.js: build.js puts this file ahead of the service
 * worker's parts (BG_LIB) and into content.js (ENTRY_MODULES).
 */

// A refused kick mod call in words a mod can act on; '' for anything else.
export function explainKickMod(status) {
  if (status === 401 || status === 403 || status === 419) {
    return "you're not a mod on kick here (or your kick session expired)"
  }
  if (status === 404) return 'user or message not found on kick'
  if (status === 429) return 'kick rate limited — wait a moment'
  if (status >= 500) return `kick server error (${status})`
  return ''
}

// kick takes a timeout of at most 7 days (minutes). Refused whole, not shortened: a mod who typed 14d must
// not get 7d and a green toast. The words are the ones the site's server answers with.
export const KICK_MAX_TIMEOUT_MIN = 10080
export const KICK_TIMEOUT_CAP_WORDS = 'kick timeouts max out at 7 days'

// The only web.kick.com routes a mod call may reach: the host, the numeric channel
// id, and one of three chat routes. Nothing the page or the caller hands over
// widens it.
const KICK_WEB_MOD_URL =
  /^https:\/\/web\.kick\.com\/api\/v1\/channels\/\d+\/chat\/(?:banned-words|moderation-rules|active-chatters)$/

/**
 * The one request for a mod relay message, or {error} when it must not be made.
 * Tokens arrive URL-encoded off the cookie jar. `web` marks a web.kick.com call,
 * which kick's own client sends with the bearer only (no xsrf, no cookies).
 * @param {{action?: string, slug?: string, username?: string, durationMin?: number, reason?: string,
 *   chatroomId?: string|number, messageId?: string, web?: any, xsrfToken?: string, sessionToken?: string}} message
 * @returns {{error: string} | {url: string, init: RequestInit, web: boolean}}
 */
export function kickModRequest(message) {
  const bearer = message.sessionToken ? `Bearer ${decodeURIComponent(message.sessionToken)}` : ''
  if (message.web) {
    const w = message.web
    if (!bearer) return { error: 'kick_not_logged_in' }
    if ((w.method !== 'GET' && w.method !== 'PUT') || !KICK_WEB_MOD_URL.test(w.url)) {
      return { error: 'unknown action' }
    }
    /** @type {Record<string, string>} */
    const headers = { Accept: 'application/json', Authorization: bearer, 'x-app-platform': 'web' }
    if (w.body) headers['Content-Type'] = 'application/json'
    return {
      url: w.url,
      web: true,
      init: {
        method: w.method,
        headers,
        body: w.body ? JSON.stringify(w.body) : undefined,
        signal: AbortSignal.timeout(8000),
      },
    }
  }
  /** @type {Record<string, string>} */
  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' }
  // kick dropped the XSRF cookie; send the header only when the cookie came along
  if (message.xsrfToken) headers['X-XSRF-TOKEN'] = decodeURIComponent(message.xsrfToken)
  // Same bearer requirement as the send (2026-07 kick auth change).
  if (bearer) headers.Authorization = bearer
  const slug = encodeURIComponent(String(message.slug || ''))
  const username = String(message.username || '').replace(/^@/, '')
  let url
  let method
  /** @type {Record<string, any> | null} */
  let body = null
  if (message.action === 'timeout' && Math.floor(Number(message.durationMin) || 0) > KICK_MAX_TIMEOUT_MIN) {
    return { error: KICK_TIMEOUT_CAP_WORDS }
  }
  if (message.action === 'ban' || message.action === 'timeout') {
    url = `https://kick.com/api/v2/channels/${slug}/bans`
    method = 'POST'
    body =
      message.action === 'ban'
        ? { banned_username: username, permanent: true }
        : {
            banned_username: username,
            permanent: false,
            duration: Math.max(1, Math.floor(Number(message.durationMin) || 10)),
          }
    if (message.reason) body.reason = message.reason
  } else if (message.action === 'unban') {
    url = `https://kick.com/api/v2/channels/${slug}/bans/${encodeURIComponent(username)}`
    method = 'DELETE'
  } else if (message.action === 'delete') {
    if (!message.chatroomId || !message.messageId) return { error: 'missing params' }
    url = `https://kick.com/api/v2/chatrooms/${encodeURIComponent(message.chatroomId)}/messages/${encodeURIComponent(message.messageId)}`
    method = 'DELETE'
  } else {
    return { error: 'unknown action' }
  }
  return {
    url,
    web: false,
    init: {
      method,
      headers,
      credentials: /** @type {RequestCredentials} */ ('include'),
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    },
  }
}

/**
 * kick's answer to a mod call, as the result every caller reads. A web route
 * carries its data; the rest is ok or the plain-english reason, always with the
 * status (never kick's raw body).
 * @param {{ok: boolean, status: number, json: () => Promise<any>, text: () => Promise<string>}} r
 * @param {boolean} web
 */
export async function kickModAnswer(r, web) {
  if (web && r.ok) {
    const data = await r.json().catch(() => null)
    return { ok: true, data: data?.data ?? data ?? {} }
  }
  if (!web && (r.ok || r.status === 204)) return { ok: true }
  // never kick's raw body: a mapped status says what to do, any other says kick refused it, and which status
  return { ok: false, status: r.status, error: explainKickMod(r.status) || `kick refused it (${r.status})` }
}

/**
 * A fetch that threw instead of answering. A timeout is its own words (the call
 * may already be done on kick: no auto-retry); other errors keep their message.
 * @param {any} e
 */
export function kickModThrown(e) {
  return {
    ok: false,
    error: e?.name === 'TimeoutError' ? 'kick request timed out' : e?.message || 'kick mod call failed',
  }
}

/**
 * The chat-mode change (slow / followers / subs / emotes-only): a PUT on the
 * chatroom row. Tokens arrive URL-encoded off the cookie jar.
 * @param {{chatroomId: string|number, body?: any, xsrfToken?: string, sessionToken?: string}} message
 */
export function kickChatModeRequest(message) {
  /** @type {Record<string, string>} */
  const headers = { 'Content-Type': 'application/json' }
  // kick dropped the XSRF cookie; send the header only when the cookie came along
  if (message.xsrfToken) headers['X-XSRF-TOKEN'] = decodeURIComponent(message.xsrfToken)
  if (message.sessionToken) headers.Authorization = `Bearer ${decodeURIComponent(message.sessionToken)}`
  return {
    url: `https://kick.com/api/v1/chatrooms/${encodeURIComponent(message.chatroomId)}`,
    init: {
      method: 'PUT',
      headers,
      credentials: /** @type {RequestCredentials} */ ('include'),
      body: JSON.stringify(message.body || {}),
      signal: AbortSignal.timeout(10000),
    },
  }
}

/**
 * kick's answer to a chat-mode change. The PUT echoes the authoritative chatroom
 * row; hand it back so the caller can confirm without a second (cached, stale) read.
 * @param {{ok: boolean, status: number, text: () => Promise<string>}} r
 */
export async function kickChatModeAnswer(r) {
  const t = await r.text().catch(() => '')
  if (r.ok) {
    let row = null
    try {
      row = JSON.parse(t)
    } catch (_) {}
    return { ok: true, row }
  }
  return { ok: false, status: r.status, error: `${r.status}: ${t.slice(0, 160)}` }
}

/**
 * A chat-mode fetch that threw instead of answering.
 * @param {any} e
 */
export function kickChatModeThrown(e) {
  return { ok: false, error: e?.message || 'kick chat mode failed' }
}
