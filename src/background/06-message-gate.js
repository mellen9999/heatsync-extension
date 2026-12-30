// background part 6 of 11 — the tab bridge (youtube sends), the onMessage gate.
// build.js concatenates src/background/* in BG_PARTS order into background.js (the service worker cannot import);
// one scope, so a later part may read an earlier part's constants, never the reverse.

// ========== TAB BRIDGE (youtube sends) ==========
//
// A youtube send through the page drives a real, logged-in tab of youtube that is ALREADY OPEN on that stream.
// The extension never opens a window or a tab of its own to send: a window appears on a tiling desktop
// as a tile, on Windows it is pulled into view, and a pinned tab double-sent. With no tab on the stream the
// send goes through heatsync's own youtube route when the account has linked youtube (07-handle-message.js), and
// otherwise says plainly what it needs. Kick has no bridge either: an open kick tab takes the call, else the
// service worker makes it (03-identity-cosmetics.js).
//
// What is left is a sweep: nothing makes a bridge tab (its url carries #hs-bridge) any more, so any found is a
// leftover of an older build and the alarm closes it.
const TAB_BRIDGE_MARK = '#hs-bridge'

// The alarm's one call: close every bridge tab an older build left open (youtube's live_chat, kick's privacy page).
async function sweepBridgeTabs() {
  for (const url of ['*://www.youtube.com/live_chat*', '*://kick.com/privacy-policy*']) {
    for (const t of await browser.tabs.query({ url }).catch(() => [])) {
      if (t.id != null && (t.url || '').includes(TAB_BRIDGE_MARK)) await browser.tabs.remove(t.id).catch(() => {})
    }
  }
}

const YT_VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/

// The one way a message reaches a youtube live chat frame: the overlay's
// composer, a send relayed from heatsync.org, and a mod action alike.
// Resolves the frame's answer ({ ok, error?, reason?, ... }); never throws.
//
// With a videoId, only ever drive an open tab on THAT stream, so a send can't land in
// the wrong stream's chat. Without one, only the sender's own youtube tab —
// the old active-tab / any-tab fallbacks leaked messages into unrelated
// streams. Never guess a tab, never open one: no tab = 'no_youtube_tab', and the caller decides.
async function driveYoutubeChat({ videoId, senderTabId, payload }) {
  try {
    let tabId = null
    if (YT_VIDEO_ID.test(videoId || '')) {
      const ytTabs = await browser.tabs.query({ url: '*://www.youtube.com/*' }).catch(() => [])
      tabId = ytTabs.find((t) => (t.url || '').includes(videoId))?.id ?? null
    } else if (senderTabId != null) {
      const t = await browser.tabs.get(senderTabId).catch(() => null)
      if (t && /youtube\.com/.test(t.url || '')) tabId = senderTabId
    }
    if (tabId == null) return { ok: false, error: 'no_youtube_tab' }
    // youtube-content.js always answers. Nothing back means no chat frame in that tab heard it: the overlay
    // collapses native chat on a watch tab, which unloads the live_chat iframe, and the page's other scripts
    // listen without answering — so it resolves empty, no error.
    try {
      return (await browser.tabs.sendMessage(tabId, payload)) || { ok: false, error: 'no_chat_frame' }
    } catch (e) {
      // "message port closed" means the frame got it and died mid-way: the post (or the ban) may already be done
      const unheard = /Receiving end does not exist|Could not establish connection/i.test(e?.message || '')
      return { ok: false, error: unheard ? 'no_chat_frame' : e?.message || 'tab_send_failed' }
    }
  } catch (e) {
    log('driveYoutubeChat error:', e?.message)
    return { ok: false, error: e?.message || 'send_failed' }
  }
}

// awaitConfirm makes youtube-content.js wait to see the line land, so a
// rate-limit / slow-mode / disabled button is reported, not called sent.
async function sendYoutubeChat({ videoId, text, senderTabId }) {
  const r = await driveYoutubeChat({
    videoId,
    senderTabId,
    payload: { type: 'youtube_send_relay', text, awaitConfirm: true },
  })
  // a chat frame that never answered, or one with no box, is "try again" copy for someone who is logged in, and the
  // wrong copy for someone who never logged into youtube: that is the cause, so say it
  if (!r.ok && (r.error === 'no_chat_frame' || r.error === 'no_input') && (await youtubeLoggedIn()) === false) {
    return { ok: false, error: 'yt_not_logged_in' }
  }
  return r
}

// Is this browser logged into youtube: true / false, null when it cannot be told (no cookie api, a read that threw),
// and null never changes an answer. youtube's own session cookies, read here and never sent anywhere or logged.
async function youtubeLoggedIn() {
  try {
    if (!browser.cookies?.get) return null
    for (const name of ['SAPISID', '__Secure-3PAPISID']) {
      if (await browser.cookies.get({ url: 'https://www.youtube.com', name })) return true
    }
    return false
  } catch {
    return null
  }
}

// The reasons heatsync's youtube route gives for a refused send (its error_code), said to the panel as
// 'yt_<code>' so they never collide with the tab path's own codes ('chat_disabled' there means "log in to
// youtube"). rejected / upstream stay the plain send_failed: youtube's own refusal has no next step to name.
const YT_API_REASONS = new Set([
  'not_linked',
  'needs_post_permission',
  'not_live',
  'chat_disabled',
  'quota_exhausted',
  'rate_limited',
  'auth_required',
])

// With no youtube tab on the stream, a send goes through heatsync's own route when the account has linked youtube
// (the site's youtube chat route: the account's own grant, one shared daily quota). null = it cannot be tried,
// the caller keeps its plain "open the stream" answer: no heatsync session (no token, or a 401 that survived the
// token retry). Any other refusal is said: { ok:false, error:'yt_<code>' } for a reason
// the route names (not linked, no permission, not live, chat off, paused for today, too fast), else send_failed.
// The body is read defensively (it may not be json) and never logged.
async function sendYoutubeViaApi(videoId, text) {
  if (!YT_VIDEO_ID.test(videoId || '')) return null
  const post = async (token) =>
    fetchWithTimeout(`${API_URL}/api/youtube/chat/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ videoId, text }),
    })
  try {
    const token = authToken || (await getAuthCookie())
    if (!token) return null
    let resp = await post(token)
    if (resp.status === 401) {
      const live = await tokenAfterRejection(token)
      if (live) resp = await post(live)
    }
    if (resp.ok) return { ok: true, via: 'heatsync' }
    if (resp.status === 401) return null
    const body = await resp.json().catch(() => null)
    const code = typeof body?.error_code === 'string' ? body.error_code : ''
    if (YT_API_REASONS.has(code)) return { ok: false, error: `yt_${code}` }
    // youtube refused this line and the route carries its own reason (blocked word, banned, members only…): said as
    // the restricted code the tab path uses, with youtube's words, never flattened into a plain failure
    const why = code === 'rejected' && typeof body?.detail === 'string' ? body.detail.slice(0, 80) : ''
    return why ? { ok: false, error: 'chat_restricted', reason: why } : { ok: false, error: 'send_failed' }
  } catch (e) {
    // the route never answered (offline, timed out): that is a failed connection, not "no tab / not signed in"
    log('youtube send via heatsync failed:', e?.message)
    return { ok: false, error: 'connect_failed' }
  }
}

// ========== COSMETICS ==========

// Handle messages from content scripts
browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const senderUrl = sender?.tab?.url || sender?.url || ''
  const isFromPopup = !sender?.tab // popup/options pages have no tab
  // Reject messages from other extensions — must originate from this extension's
  // content scripts (sender.id matches) or our own popup/options (no tab).
  const isOwnExtension = sender?.id === browser.runtime.id
  const isValidOrigin =
    isFromPopup || /^https:\/\/([a-z0-9-]+\.)*(twitch\.tv|kick\.com|heatsync\.org|youtube\.com)(\/|$)/.test(senderUrl)
  const isValidSender = isOwnExtension && isValidOrigin

  if (!isValidSender) {
    sendResponse({ ok: false, error: 'unauthorized sender' })
    return true
  }
  // the side panel asks as its pseudo tab (01-panel-page.js), so a reply or a join lands in it
  sender = asPanelSender(sender)

  // A surface the user opened, buffered for the next health check-in. Named
  // surfaces only, no ids and no timing — see noteSurfaceOpen.
  if (message.type === 'hs_surface_open') {
    noteSurfaceOpen(String(message.surface || ''))
    try {
      sendResponse({ ok: true })
    } catch {}
    return true
  }

  // How a follow leg went, buffered for the next health check-in. A closed
  // name (platform + outcome), no ids — see noteFollowOutcome.
  if (message.type === 'hs_follow_outcome') {
    noteFollowOutcome(String(message.name || ''))
    try {
      sendResponse({ ok: true })
    } catch {}
    return true
  }

  // Health check ping from content scripts
  if (message.type === 'extension_reload') {
    // Dev hook so automation can reload a local build without chrome://extensions.
    // Fired by content.js on window.postMessage({type:'heatsync-reload-extension'}).
    // Refused in packaged builds (__HS_DEV_BUILD__ folds to false): a page script
    // must never be able to restart a published extension and orphan every tab.
    if (!(typeof __HS_DEV_BUILD__ !== 'undefined' ? __HS_DEV_BUILD__ : true)) {
      try {
        sendResponse({ ok: false })
      } catch {}
      return false
    }
    log(' 🔁 extension_reload requested via page message')
    try {
      sendResponse({ ok: true })
    } catch {}
    setTimeout(() => {
      try {
        chrome.runtime.reload()
      } catch (e) {
        console.error('[heatsync] reload failed:', e)
      }
    }, 50)
    return true
  }
  if (message.type === 'device_login_start' || message.type === 'device_login_poll') {
    const run = message.type === 'device_login_start' ? deviceLoginStart(String(message.tool || '')) : deviceLoginPoll()
    run.then(sendResponse).catch(() => sendResponse({ ok: false, state: 'no' }))
    return true
  }
  if (message.type === 'blocked_terms') {
    // A twitch channel's blocked terms (blocked-terms-panel in multichat).
    // op: list | add | remove. The server's helix call is the moderator check,
    // so a 403 here means "not a mod of this channel", not a bad session.
    ;(async () => {
      try {
        const broadcasterId = String(message.broadcasterId || '').replace(/[^0-9]/g, '')
        const op = message.op === 'add' || message.op === 'remove' ? message.op : message.op === 'list' ? 'list' : ''
        if (!broadcasterId || !op) {
          sendResponse({ ok: false, error: 'missing params' })
          return
        }
        const authToken = await getAuthCookie()
        const url = `${API_URL}/api/mod/blocked-terms`
        const headers = {}
        let res
        if (op === 'list') {
          res = await modFetch(authToken, `${url}?broadcaster_id=${broadcasterId}`, { credentials: 'omit', headers })
        } else {
          const body =
            op === 'add'
              ? { broadcaster_id: broadcasterId, text: String(message.text || '').trim() }
              : { broadcaster_id: broadcasterId, id: String(message.id || '') }
          res = await modFetch(authToken, url, {
            method: op === 'add' ? 'POST' : 'DELETE',
            credentials: 'omit',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
        }
        const data = await res.json().catch(() => null)
        if (res.ok) {
          sendResponse(
            op === 'list'
              ? { ok: true, terms: Array.isArray(data?.terms) ? data.terms : [] }
              : { ok: true, term: data?.term || null },
          )
        } else if (res.status === 401) {
          // relink_required (a flag, not an error string, on this route) = the
          // twitch grant lacks the blockedterms scopes; a bare 401 is OUR
          // expired session, which relinking twitch cannot fix.
          sendResponse({
            ok: false,
            device_tool: data?.device_tool,
            error:
              data?.error === 'relink_required' || data?.relink_required === true ? 'relink_required' : 'auth_required',
          })
        } else if (res.status === 403) {
          sendResponse({ ok: false, error: 'not_moderator' })
        } else if (res.status === 404) {
          sendResponse({ ok: false, error: 'gone' })
        } else if (res.status === 429) {
          sendResponse({ ok: false, error: 'rate_limited' })
        } else {
          sendResponse({ ok: false, error: data?.error || `http ${res.status}` })
        }
      } catch (e) {
        sendResponse({ ok: false, error: e?.message || 'network error' })
      }
    })()
    return true
  }
  if (message.type === 'pin') {
    // The pinned message of a twitch/kick room (pin-bar in multichat).
    // op: get (public) | set | clear (mod). The server resolves the pinned line
    // from its own archive, so set carries only the message id. Same bearer +
    // error vocabulary as blocked_terms; 409 = the line is not archived yet.
    ;(async () => {
      try {
        const platform = message.platform === 'kick' ? 'kick' : message.platform === 'twitch' ? 'twitch' : ''
        const channel = String(message.channel || '')
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, '')
        const op = message.op === 'set' || message.op === 'clear' ? message.op : message.op === 'get' ? 'get' : ''
        const messageId = String(message.messageId || '').slice(0, 100)
        if (!platform || !channel || !op || (op === 'set' && !messageId)) {
          sendResponse({ ok: false, error: 'missing params' })
          return
        }
        let res
        if (op === 'get') {
          res = await fetchWithTimeout(
            `${API_URL}/api/pin?platform=${platform}&channel=${encodeURIComponent(channel)}`,
            { credentials: 'omit' },
          )
        } else {
          const authToken = await getAuthCookie()
          if (!authToken) {
            sendResponse({ ok: false, error: 'auth_required' })
            return
          }
          res = await fetchWithTimeout(`${API_URL}/api/mod/pin`, {
            method: op === 'set' ? 'POST' : 'DELETE',
            credentials: 'omit',
            headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(op === 'set' ? { platform, channel, message_id: messageId } : { platform, channel }),
          })
        }
        const data = await res.json().catch(() => null)
        if (res.ok) {
          sendResponse({ ok: true, pin: data?.pin && typeof data.pin === 'object' ? data.pin : null })
        } else if (res.status === 401) {
          sendResponse({
            ok: false,
            error:
              data?.error === 'relink_required' || data?.relink_required === true ? 'relink_required' : 'auth_required',
          })
        } else if (res.status === 403) {
          sendResponse({ ok: false, error: 'not_moderator' })
        } else if (res.status === 409) {
          sendResponse({ ok: false, error: 'not_archived' })
        } else if (res.status === 503) {
          // the server could not ask the platform who moderates (kick.com did not answer): try again, not "no"
          sendResponse({ ok: false, error: 'platform_unreachable' })
        } else if (res.status === 429) {
          sendResponse({ ok: false, error: 'rate_limited' })
        } else {
          sendResponse({ ok: false, error: data?.error || `http ${res.status}` })
        }
      } catch (e) {
        sendResponse({ ok: false, error: e?.message || 'network error' })
      }
    })()
    return true
  }
  if (message.type === 'chat_settings') {
    // A twitch channel's chat modes (modes cell + /slow /followers /emoteonly …).
    // op: get | set. Same bearer + error vocabulary as blocked_terms; the
    // server's helix call is the moderator check, so a 403 means "not a mod".
    ;(async () => {
      try {
        const channel = String(message.channel || '')
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '')
        const op = message.op === 'set' ? 'set' : message.op === 'get' ? 'get' : ''
        if (!channel || !op) {
          sendResponse({ ok: false, error: 'missing params' })
          return
        }
        const authToken = await getAuthCookie()
        const url = `${API_URL}/api/mod/chat-settings`
        const headers = {}
        let res
        if (op === 'get') {
          res = await modFetch(authToken, `${url}?channel=${encodeURIComponent(channel)}`, {
            credentials: 'omit',
            headers,
          })
        } else {
          // only the helix fields the site accepts — nothing else rides along
          const settings = {}
          for (const k of ['emote_mode', 'subscriber_mode', 'unique_chat_mode', 'slow_mode', 'follower_mode']) {
            if (typeof message.settings?.[k] === 'boolean') settings[k] = message.settings[k]
          }
          for (const k of ['slow_mode_wait_time', 'follower_mode_duration']) {
            if (Number.isFinite(message.settings?.[k])) settings[k] = Math.trunc(message.settings[k])
          }
          res = await modFetch(authToken, url, {
            method: 'POST',
            credentials: 'omit',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ platform: 'twitch', channel, settings }),
          })
        }
        const data = await res.json().catch(() => null)
        if (res.ok) {
          // GET answers with the settings object itself; POST answers {success:true}
          sendResponse({ ok: true, settings: op === 'get' && data && typeof data === 'object' ? data : null })
        } else if (res.status === 401) {
          sendResponse({
            ok: false,
            device_tool: data?.device_tool,
            error:
              data?.error === 'relink_required' || data?.relink_required === true ? 'relink_required' : 'auth_required',
          })
        } else if (res.status === 403) {
          sendResponse({ ok: false, error: 'not_moderator' })
        } else if (res.status === 429) {
          sendResponse({ ok: false, error: 'rate_limited' })
        } else {
          sendResponse({ ok: false, error: data?.error || `http ${res.status}` })
        }
      } catch (e) {
        sendResponse({ ok: false, error: e?.message || 'network error' })
      }
    })()
    return true
  }
  if (message.type === 'mod_suite') {
    // A twitch channel's mod suite (mod-suite.js in multichat): shield, warn,
    // unban requests, automod settings, shoutout, chatters. One handler, one op
    // per server route; the server's helix call is the moderator check.
    // Failures carry a code (relink_required / auth_required / not_moderator /
    // rate_limited / gone / error) and `message`: the server's own words.
    ;(async () => {
      try {
        const clean = (v) =>
          String(v || '')
            .toLowerCase()
            .replace(/[^a-z0-9_]/g, '')
        const channel = clean(message.channel)
        const op = String(message.op || '')
        const lvl = (n) => (Number.isInteger(n) && n >= 0 && n <= 4 ? n : null)
        const AM = [
          'overall_level',
          'disability',
          'aggression',
          'sexuality_sex_or_gender',
          'misogyny',
          'bullying',
          'swearing',
          'race_ethnicity_or_religion',
          'sex_based_terms',
        ]
        const base = `${API_URL}/api/mod`
        const q = (path, extra = {}) => `${base}/${path}?${new URLSearchParams({ channel, ...extra })}`
        let req = null // [method, url, body?]
        if (op === 'shield_get') req = ['GET', q('shield')]
        else if (op === 'shield_set' && typeof message.active === 'boolean')
          req = ['POST', `${base}/shield`, { channel, is_active: message.active }]
        else if (op === 'warn' && clean(message.user) && String(message.reason || '').trim())
          req = [
            'POST',
            `${base}/warn`,
            { channel, user: clean(message.user), reason: String(message.reason).trim().slice(0, 500) },
          ]
        else if (op === 'raid' && clean(message.user))
          req = ['POST', `${API_URL}/twitch/raid`, { channel, to_user: clean(message.user) }] // device only
        else if (op === 'shoutout' && clean(message.user))
          req = ['POST', `${base}/shoutout`, { channel, to_user: clean(message.user) }]
        else if (op === 'unban_list') {
          const status = ['pending', 'approved', 'denied'].includes(message.status) ? message.status : 'pending'
          req = ['GET', q('unban-requests', { status })]
        } else if (op === 'unban_resolve' && message.id && ['approved', 'denied'].includes(message.status)) {
          const body = { channel, id: String(message.id), status: message.status }
          const text = String(message.text || '')
            .trim()
            .slice(0, 500)
          if (text) body.resolution_text = text
          req = ['POST', `${base}/unban-requests/resolve`, body]
        } else if (op === 'automod_get') req = ['GET', q('automod-settings')]
        else if (op === 'automod_set' && AM.includes(message.key) && lvl(message.level) !== null)
          req = ['PUT', `${base}/automod-settings`, { channel, [message.key]: message.level }]
        else if (op === 'chatters') req = ['GET', q('chatters')]
        if (!channel || !req) {
          sendResponse({ ok: false, error: 'missing params' })
          return
        }
        const authToken = await getAuthCookie()
        const headers = {}
        const init = { credentials: 'omit', headers }
        if (req[0] !== 'GET') {
          init.method = req[0]
          init.headers = { ...headers, 'Content-Type': 'application/json' }
          init.body = JSON.stringify(req[2])
        }
        const res = await modFetch(op === 'raid' ? null : authToken, req[1], init)
        const data = await res.json().catch(() => null)
        if (res.ok) {
          sendResponse({ ok: true, data: data && typeof data === 'object' ? data : {} })
          return
        }
        const words = typeof data?.error === 'string' ? data.error : ''
        // a 401 flagged relink_required = the twitch grant lacks the modsuite
        // pack; a bare 401 is OUR expired session, which relinking cannot fix
        const error =
          res.status === 401
            ? data?.relink_required === true || data?.error === 'relink_required'
              ? 'relink_required'
              : 'auth_required'
            : res.status === 403
              ? 'not_moderator'
              : res.status === 404
                ? 'gone'
                : res.status === 429
                  ? 'rate_limited'
                  : 'error'
        sendResponse({
          ok: false,
          error,
          message: error === 'relink_required' ? '' : words,
          status: res.status,
          device_tool: data?.device_tool,
        })
      } catch (e) {
        sendResponse({ ok: false, error: 'error', message: e?.message || 'network error' })
      }
    })()
    return true
  }
  if (message.type === 'follower_emotes') {
    // the room's follower emotes for the signed-in viewer (02-auth-live.js): the SW asks, content never does
    ;(async () => {
      const login = String(message.login || '')
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '')
      try {
        sendResponse({ emotes: login ? await fetchFollowerEmotes(login) : [] })
      } catch {
        sendResponse({ emotes: [] })
      }
    })()
    return true
  }
  if (message.type === 'resolve_twitch_id') {
    // login → numeric twitch id for content scripts. They must not fetch
    // heatsync.org themselves — CF edge bot-checks 503 cross-origin
    // content-script requests (the origin never sees them); SW fetches pass.
    ;(async () => {
      const login = String(message.login || '')
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '')
      try {
        sendResponse({ id: login ? await lookupTwitchUserId(login) : null })
      } catch {
        sendResponse({ id: null })
      }
    })()
    return true
  }
  if (message.type === 'automod_watch') {
    // Register/keepalive the server-side AutoMod-hold watch for a channel this
    // user moderates (automod-queue.js sweeps its joined+modded channels on an
    // interval and calls this per channel). Throttled — see AUTOMOD_WATCH_THROTTLE_MS.
    ;(async () => {
      try {
        const broadcasterId = String(message.broadcasterId || '').replace(/[^0-9]/g, '')
        if (!broadcasterId) {
          sendResponse({ ok: false, error: 'missing broadcasterId' })
          return
        }
        const now = Date.now()
        const last = _automodWatchThrottle.get(broadcasterId) || 0
        // wantPending = a page that has just opened its queue and has nothing
        // in it. The throttle is there to keep the keepalive cheap, and it
        // does its job for the sweep — but a reload inside the window would
        // otherwise be handed no backfill at all, which is the exact case the
        // backfill exists for. One extra call per channel per page load.
        if (!message.wantPending && now - last < AUTOMOD_WATCH_THROTTLE_MS) {
          sendResponse({ ok: true, throttled: true })
          return
        }
        const authToken = await getAuthCookie()
        if (!authToken) {
          sendResponse({ ok: false, error: 'not logged in' })
          return
        }
        _automodWatchThrottle.set(broadcasterId, now)
        if (_automodWatchThrottle.size > 500) _automodWatchThrottle.delete(_automodWatchThrottle.keys().next().value)
        const res = await fetchWithTimeout(`${API_URL}/api/mod/automod-watch`, {
          method: 'POST',
          credentials: 'omit', // Bearer-only → CSRF-exempt (matches every other heatsync.org mutation)
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
          body: JSON.stringify({ broadcaster_id: broadcasterId }),
        })
        if (res.ok) {
          // The watch response carries whatever is STILL held on this channel.
          // Before this, a hold existed only in the websocket frame that
          // announced it: reload the page and the queue was empty while twitch
          // was still holding the messages. Normalized through the same
          // function as the live push so the two can't drift.
          const data = await res.json().catch(() => null)
          const pending = Array.isArray(data?.pending)
            ? data.pending
                .slice(0, 100)
                .map(normalizeAutomodHold)
                .filter((h) => h.msgId && h.broadcasterLogin)
            : []
          sendResponse({ ok: true, pending })
          return
        }
        if (res.status === 401) {
          // Two very different 401s arrive here and only one is about twitch.
          // `relink_required` means the twitch grant is missing the automod
          // scope. A BARE 401 is authRequired rejecting OUR bearer token — an
          // expired heatsync session. Reporting both as 'relink_required' sent
          // people to relink twitch over and over for a problem relinking
          // twitch cannot fix; the toast was already gated correctly, this
          // response was not.
          const data = await res.json().catch(() => null)
          if (data?.error === 'relink_required') {
            notifyAutomodRelinkOnce()
            sendResponse({ ok: false, error: 'relink_required' })
          } else {
            sendResponse({ ok: false, error: 'auth_required' })
          }
          return
        }
        log(' automod_watch failed:', res.status)
        sendResponse({ ok: false, error: 'subscribe_failed' })
      } catch (e) {
        log(' automod_watch error:', e?.message)
        sendResponse({ ok: false, error: e?.message || 'network error' })
      }
    })()
    return true
  }
  if (message.type === 'modlog_watch') {
    // Keep the server's mod-log sub alive for one channel this user moderates
    // (mod-log-watch.js sweeps). The server answers 401 {scope_pack:'modlog'}
    // until the mod turns the pack on; that is the page's cue to offer it.
    ;(async () => {
      try {
        const broadcasterId = String(message.broadcasterId || '').replace(/[^0-9]/g, '')
        if (!broadcasterId) return sendResponse({ ok: false, error: 'missing broadcasterId' })
        const now = Date.now()
        if (now - (_modlogWatchThrottle.get(broadcasterId) || 0) < AUTOMOD_WATCH_THROTTLE_MS) {
          return sendResponse({ ok: true, throttled: true })
        }
        const authToken = await getAuthCookie()
        if (!authToken) return sendResponse({ ok: false, error: 'auth_required' })
        _modlogWatchThrottle.set(broadcasterId, now)
        if (_modlogWatchThrottle.size > 500) _modlogWatchThrottle.delete(_modlogWatchThrottle.keys().next().value)
        const res = await fetchWithTimeout(`${API_URL}/api/mod/log-watch`, {
          method: 'POST',
          credentials: 'omit', // Bearer-only → CSRF-exempt
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
          body: JSON.stringify({ broadcaster_id: broadcasterId }),
        })
        if (res.ok) return sendResponse({ ok: true })
        const data = await res.json().catch(() => null)
        // a bare 401 is our own session gone, not the twitch grant
        if (res.status === 401)
          return sendResponse({ ok: false, error: data?.scope_pack === 'modlog' ? 'needs_pack' : 'auth_required' })
        sendResponse({ ok: false, error: data?.error === 'not_moderator' ? 'not_moderator' : 'subscribe_failed' })
      } catch (e) {
        log(' modlog_watch error:', e?.message)
        sendResponse({ ok: false, error: 'network error' })
      }
    })()
    return true
  }
  if (message.type === 'automod_action') {
    // Resolve a held message — allow/deny. automod-queue.js shows the
    // optimistic 'resolving…' state; the confirming automod:update broadcast
    // (any mod, any tab) is what actually flips the row to allowed/denied.
    ;(async () => {
      try {
        const msgId = String(message.msgId || '')
        const action = message.action === 'deny' ? 'deny' : message.action === 'allow' ? 'allow' : ''
        if (!msgId || !action) {
          sendResponse({ ok: false, error: 'missing params' })
          return
        }
        const authToken = await getAuthCookie()
        if (!authToken) {
          // No heatsync session — OUR cookie, not the twitch grant. Answering
          // 'relink_required' here put "automod queue needs a twitch relink"
          // in front of someone whose twitch link was perfectly fine, and no
          // amount of relinking could clear it. Same split the 401 branches
          // below already make.
          sendResponse({ ok: false, error: 'auth_required' })
          return
        }
        const res = await fetchWithTimeout(`${API_URL}/api/mod/automod-action`, {
          method: 'POST',
          credentials: 'omit',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
          body: JSON.stringify({ msg_id: msgId, action }),
        })
        if (res.ok) {
          sendResponse({ ok: true })
          return
        }
        if (res.status === 404 || res.status === 400) {
          // 400 too: msgId+action are validated before the request goes out,
          // so a 400 back is twitch rejecting the msg_id — a hold that was
          // already actioned (by this mod pre-refresh, another mod, or
          // expiry). Reporting it as a generic failure produced a red
          // "action failed" on a message that was in fact already handled.
          sendResponse({ ok: false, error: 'gone' })
        } else if (res.status === 401) {
          // Same split as automod_watch: only a server-declared
          // `relink_required` is about the twitch grant. A bare 401 is our own
          // expired session.
          const data = await res.json().catch(() => null)
          if (data?.error === 'relink_required') {
            notifyAutomodRelinkOnce()
            sendResponse({ ok: false, error: 'relink_required' })
          } else {
            sendResponse({ ok: false, error: 'auth_required' })
          }
        } else if (res.status === 403) {
          sendResponse({ ok: false, error: 'not_moderator' })
        } else {
          const data = await res.json().catch(() => null)
          sendResponse({ ok: false, error: data?.error || `http ${res.status}` })
        }
      } catch (e) {
        sendResponse({ ok: false, error: e?.message || 'network error' })
      }
    })()
    return true
  }
  if (message.type === 'ping') {
    sendResponse({ ok: true })
    return true
  }
  if (message.type === 'yt_resolve_live_video') {
    // Resolve a channel-shaped youtube URL (/channel/UC…/live, /@handle/live)
    // to its CURRENT live videoId from THIS browser. YouTube serves
    // datacenter IPs a stale non-live page (observed 2026-08-23: prod fetched
    // …/live and got an old video with no isLiveNow), so the server's own
    // resolver dead-ends — a residential fetch is the only reliable answer.
    // Canonical link first (authoritative), bare videoId regex as fallback;
    // isLive gates on the live-now marker so an offline channel's latest VOD
    // never gets subscribed as if it were chat.
    ;(async () => {
      try {
        const url = String(message.url || '')
        if (!/^https:\/\/(www\.)?youtube\.com\//i.test(url)) {
          sendResponse({ ok: false })
          return
        }
        const cached = _ytLiveResolveCache.get(url)
        if (cached && Date.now() - cached.ts < YT_LIVE_RESOLVE_TTL) {
          sendResponse(cached.v)
          return
        }
        const resp = await fetchWithTimeout(url, { credentials: 'omit' }, 10000)
        if (!resp.ok) {
          sendResponse({ ok: false })
          return
        }
        const html = await resp.text()
        const isLive = html.includes('"isLiveNow":true')
        const canon = html.match(
          /<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})"/,
        )
        const bare = html.match(/"videoId":"([A-Za-z0-9_-]{11})"/)
        const videoId = isLive ? canon?.[1] || bare?.[1] || null : null
        // a scheduled broadcast is not live yet but has a waiting-room chat: the relay says `upcoming` for it, so
        // the page must not call it "not live" first
        const upcoming = !isLive && html.includes('"isUpcoming":true')
        const v = { ok: true, isLive, upcoming, videoId }
        _ytLiveResolveCache.set(url, { v, ts: Date.now() })
        if (_ytLiveResolveCache.size > 50) _ytLiveResolveCache.delete(_ytLiveResolveCache.keys().next().value)
        sendResponse(v)
      } catch (_) {
        sendResponse({ ok: false })
      }
    })()
    return true
  }
  if (message.type === 'dbg_kick_tap') {
    // Read-only tap/relay state snapshot — reachable only from our own content
    // scripts (sender gate above); nothing secret, just routing liveness.
    try {
      sendResponse({
        enabled: KICK_TAP,
        wsState: _kpWs ? _kpWs.readyState : null,
        connected: _kpConnected,
        // The tap's backoff has an end: streak/stopped/lastReason say whether
        // it is retrying, stood down (and why), or healthy; subFails is per channel.
        net: { ..._kpNet, subFails: [..._kpNet.subFails.entries()] },
        lastDataAgeMs: _kpLastData ? Date.now() - _kpLastData : null,
        channels: [..._kpChannels.entries()],
        chatroomCache: [..._kpChatroomCache.entries()],
        tap: [..._kickSrcStats.tap.entries()],
        relay: [..._kickSrcStats.relay.entries()],
        tapUnmatched: _kickSrcStats.tapUnmatched,
        // Mode-banner chain liveness — a swallowed ChatroomUpdatedEvent is
        // otherwise invisible (the exact silent failure that cost this session
        // a debug loop). events/broadcasts counters + last error surface it.
        modes: {
          slugs: [..._kpModes.keys()],
          events: _kpModeStats.events,
          broadcasts: _kpModeStats.broadcasts,
          baselines: _kpModeStats.baselines,
          lastError: _kpModeStats.lastError,
        },
        // Celebration events off the tap. `dropped` non-zero means kick is
        // shipping a payload shape we don't parse — the one failure mode that
        // would otherwise look identical to "nobody subscribed".
        events: { ..._kpEventStats },
      })
    } catch (e) {
      sendResponse({ error: e?.message || 'unknown' })
    }
    return true
  }

  // videoId → @handle, for naming a tab that was added by pasting a watch URL.
  // Thin wrapper over the same cached oEmbed lookup the subscribe path uses.
  if (message.type === 'yt_channel_handle') {
    const vid = String(message.videoId || '')
    if (!/^[\w-]{11}$/.test(vid)) {
      sendResponse({ handle: null })
      return true
    }
    getYtChannelHandle(vid)
      .then((handle) => sendResponse({ handle: handle || null }))
      .catch(() => sendResponse({ handle: null }))
    return true
  }

  // The channel a video or a handle belongs to, as both ids a saved tab can hold: { handle, uc }. A page's stream is
  // matched to a saved tab's youtube leg on these (the leg may be saved as @handle, as a UC id or as a watch url).
  // Same cached lookups the subscribe and emote paths use; a miss is null, never a guess.
  if (message.type === 'yt_identify') {
    const vid = String(message.videoId || '')
    const given = String(message.handle || '').replace(/^@/, '')
    ;(async () => {
      try {
        let handle = /^[\w.-]{1,100}$/.test(given) ? given : null
        if (!handle && /^[\w-]{11}$/.test(vid)) handle = (await getYtChannelHandle(vid)) || null
        const uc = handle && message.wantUc ? await resolveYtChannelId(handle, `@${handle}`) : null
        sendResponse({ handle: handle ? handle.toLowerCase() : null, uc: uc || null })
      } catch (_) {
        sendResponse({ handle: null, uc: null })
      }
    })()
    return true
  }

  // Chatroom id for a kick slug — used by the page-side send path
  // (kick-send.js) without its own kick API round-trip when BG already knows.
  if (message.type === 'kick_chatroom_id') {
    const slug = (message.slug || '').toLowerCase()
    sendResponse({ id: _kpChannels.get(slug) ?? _kpChatroomCache.get(slug) ?? null })
    return true
  }

  // Serialized ui_settings patch. Content scripts must NOT get→merge→set the
  // key themselves — they race this SW's uiSettingsRmw chain (and each other),
  // and the loser's write is silently overwritten. Keys are governed by the
  // settings registry via sanitizeUiSettings, so only the shape is checked here.
  if (message.type === 'ui_settings_rmw') {
    const patch = message.patch
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      sendResponse({ ok: false, error: 'patch must be a plain object' })
      return true
    }
    // dropRetired: the overlay has migrated this device's retired keys — clear them from the blob.
    // A list names just those (native chat folds only the old filter keys); a non-retired key is ignored.
    const dr = message.dropRetired
    const drop = dr === true ? [...RETIRED_UI_KEYS] : Array.isArray(dr) ? dr.filter((k) => RETIRED_UI_KEYS.has(k)) : []
    uiSettingsRmw((ui) => {
      const next = { ...ui, ...patch }
      for (const k of drop) delete next[k]
      return sanitizeUiSettings(next)
    })
      .then((r) => sendResponse(r?.ok ? { ok: true } : { ok: false, error: r?.error || 'write failed' }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }))
    return true
  }

  // A per-site overlay switch. Stored through the same serialized rmw, then
  // sent as the same ui-state:sync patch the settings page's writes ride — a
  // storage-only write was reverted at the next boot, when the server's
  // ui_state (which never heard of it) won the merge.
  if (message.type === 'site_overlay_set') {
    let subsystems = null
    uiSettingsRmw((ui) => {
      const next = siteOverlayMerge(ui, message.gate, message.on)
      if (!next) throw new Error('unknown gate')
      subsystems = next.subsystems
      return sanitizeUiSettings(next)
    }).then((r) => {
      if (r?.ok) wsSend({ type: 'ui-state:sync', patch: { subsystems } })
      sendResponse(r?.ok ? { ok: true } : { ok: false, error: r?.error || 'write failed' })
    })
    return true
  }

  // Content-script error appends. Same rationale as ui_settings_rmw: the SW
  // owns the serialized hs_errors get→concat→set chain, so unserialized
  // content-script writes would drop whole batches.
  if (message.type === 'report_error') {
    try {
      const rep = globalThis.__hsErrorReporterSw
      const errs = Array.isArray(message.errors) ? message.errors.slice(0, 50) : []
      const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '')
      for (const r of errs) {
        if (!r || typeof r !== 'object' || Array.isArray(r)) continue
        rep?.capture({
          ts: typeof r.ts === 'number' ? r.ts : Date.now(),
          type: str(r.type, 20) || 'error',
          plat: str(r.plat, 20) || 'other',
          ver: str(r.ver, 20) || 'unknown',
          url: str(r.url, 200),
          msg: str(r.msg, 500),
          stack: str(r.stack, 2000),
          file: str(r.file, 200),
          line: typeof r.line === 'number' ? r.line : 0,
        })
      }
    } catch (_) {}
    sendResponse({ ok: true })
    return true
  }

  // Cached server health (kill-switch + version-floor). Fail-open default if
  // we've never successfully fetched. Synchronous content-script callers use
  // this to early-bail before painting any UI.
  if (message.type === 'get_health') {
    getCachedHealth()
      .then((h) => sendResponse({ ok: true, health: h }))
      .catch(() => sendResponse({ ok: true, health: HEALTH_DEFAULT }))
    return true
  }

  // Diag snapshot for bug reports — bundled with errors on copy.
  if (message.type === 'get_diag') {
    buildDiagSnapshot()
      .then((d) => sendResponse({ ok: true, diag: d }))
      .catch(() => sendResponse({ ok: false, diag: null }))
    return true
  }
  // Ensure in-memory state is populated before any handler reads it (MV3 SW restart race)
  ;(async () => {
    if (initPromise) await initPromise
    handleMessage(message, sender, sendResponse)
  })().catch((err) => {
    console.error('[heatsync-ext] onMessage dispatch error:', err)
    try {
      sendResponse({ ok: false, error: String(err?.message || err) })
    } catch {}
  })
  return true
})
