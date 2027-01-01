// background part 2 of 11 — http and auth, inventory, live status.
// build.js concatenates src/background/* in BG_PARTS order into background.js (the service worker cannot import);
// one scope, so a later part may read an earlier part's constants, never the reverse.

// Auto-detect login/logout via httpOnly cookie changes
browser.cookies.onChanged.addListener((changeInfo) => {
  try {
    const c = changeInfo.cookie
    // the site's sign-out marker: noted, so the next start knows this sign-out was already heard
    if (c.name === 'hs_out' && c.domain.includes('heatsync.org')) {
      if (!changeInfo.removed) browser.storage.local.set({ [HS_OUT_SEEN]: c.value }).catch(() => {})
      return
    }
    if (c.name !== 'auth' || !c.domain.includes('heatsync.org')) return

    // changeInfo.removed fires both for actual deletion AND for overwrite
    // (when the server sets a new auth cookie that replaces the old one).
    // Only treat as logout for true deletion — overwrite is followed by a
    // 'set' event that re-establishes auth.
    if (changeInfo.removed && changeInfo.cause !== 'overwrite') {
      log(' Auth cookie removed — logging out')
      // only a sign-out you chose forgets the account's emotes (a shared computer must not hand them on); a lapse
      // (expired, evicted) takes the token and nothing else: the list stays drawn from this device's copy of it
      const chosen = changeInfo.cause === 'explicit'
      // only an explicit sign-out ends the push switch and its subscription; a lapsed session
      // keeps both, and the same account signing back in carries on (see pushSignedOut)
      pushSignedOut(changeInfo.cause, authToken).catch((err) => log(' push sign-out failed:', err?.message))
      pingIgnoresSignedOut()
      forgetAccount(chosen)
    } else {
      log(' Auth cookie set — logging in')
      authToken = c.value
      authFailedBlock = false
      storeToken(c.value).catch((err) => log(' storeToken failed:', err?.message))
      fetchEmoteInventory().catch((err) => log(' fetchEmoteInventory failed:', err?.message))
      fetchBlockedEmotes().catch((err) => log(' fetchBlockedEmotes failed:', err?.message))
      fetchFollowedUsers().catch((err) => log(' fetchFollowedUsers failed:', err?.message))
      fetchUserInfo().catch((err) => log(' fetchUserInfo failed:', err?.message))
      fetchViewerSettings().catch((err) => log(' fetchViewerSettings failed:', err?.message))
      connectWebSocket().catch((err) => log(' connectWebSocket failed:', err?.message))
      browser.storage.session?.remove?.('hs_push_acct_ok')
      confirmPushIfOn(c.value).catch((err) => log(' push confirm failed:', err?.message))
      refreshGoLive(c.value).catch((err) => log(' going-live refresh failed:', err?.message))
      broadcastToTabs({ type: 'auth_changed', loggedIn: true })
    }
  } catch (err) {
    log(' cookies.onChanged error:', err?.message)
  }
})
// The login is gone from this device: the token and what hangs off it. `chosen` (a sign-out you pressed) also forgets the
// account's emotes, so the next person on this computer is never offered them; a lapse keeps them, and the list stays drawn.
function forgetAccount(chosen) {
  authToken = null
  if (chosen) emoteInventory = []
  blockedEmotes = new Set()
  followedUsers = []
  viewerShowSexual = false
  viewerShowGore = false
  viewerShowDrug = false
  viewerShowHate = false
  cwAccount = null
  browser.storage.local
    .remove([
      ...(chosen
        ? [
            'emote_inventory',
            'emote_favorites',
            'emote_favorites_device',
            'emote_favorites_unsent',
            'emote_favorites_owner',
          ]
        : []),
      'blocked_emotes',
      'auth_token_encrypted',
      'auth_token',
      'user_info',
      'viewer_show_sexual',
      'viewer_show_gore',
      'viewer_show_weapon', // no switch reads it now; an older build's copy of the account's answer
      'viewer_show_drug',
      'viewer_show_hate',
      ...accountCacheKeys(),
    ])
    .catch((err) => log(' storage remove failed:', err?.message))
  // the account's emotes go with the sign-in; this device's list stays, and is all that is left
  if (chosen) elRebuild([]).catch((err) => log(' device list rebuild failed:', err?.message))
  broadcastToTabs({ type: 'auth_changed', loggedIn: false })
}

// A sign-out made while the extension was off leaves no cookie event to hear. The site's sign-out leaves `hs_out` (the
// time, nothing else); a marker this device has not seen is a sign-out that happened while off, and is treated as one.
// A lapse leaves no marker, so it keeps the list. The first marker ever met is only noted: nothing says when it was.
const HS_OUT_SEEN = 'hs_out_seen'
async function checkSignOutWhileOff() {
  try {
    const marker = (await browser.cookies.get({ url: 'https://heatsync.org', name: 'hs_out' }))?.value
    if (!marker) return
    const seen = (await browser.storage.local.get(HS_OUT_SEEN))[HS_OUT_SEEN]
    if (seen === marker) return
    await browser.storage.local.set({ [HS_OUT_SEEN]: marker })
    if (seen === undefined) return
    log(' Signed out while the extension was off — forgetting the account')
    forgetAccount(true)
  } catch (err) {
    log(' sign-out check failed:', err?.message)
  }
}
const API_URL = 'https://heatsync.org' // Production
const WS_URL = 'wss://heatsync.org' // Production WebSocket

// Network online/offline — react instantly to transitions instead of waiting
// for backoff timers. Service workers have `self` (global), and these events
// fire while the SW is alive. If the SW is asleep when the network changes,
// it'll re-evaluate on next wake anyway.
try {
  self.addEventListener('online', () => {
    log(' 🌐 Network online — kicking fresh WS connect')
    reconnectAttempts = 0
    emoteRefetchNow()
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    if (!hsWsIdleClosed && !isSocketOpen())
      connectWebSocket().catch((err) => log(' onlineConnect failed:', err?.message))
  })
  self.addEventListener('offline', () => {
    log(' 🚫 Network offline — pausing reconnect attempts')
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  })
} catch {}

// Normalize relative emote URLs to absolute (API returns /uploads/... paths)
// Hosts whose images we link to and never copy — emote CDNs serving creator
// artwork we have no licence to host. Keep in sync with the direct-render list
// in src/multichat/feed-embed.js (HS_IMG_DIRECT_HOSTS), which is why a bare link
// to one of these still renders.
const HOTLINK_ONLY_HOSTS = new Set([
  'cdn.7tv.app',
  'cdn.betterttv.net',
  'cdn.frankerfacez.com',
  'static-cdn.jtvnw.net',
  'files.kick.com',
])

function absUrl(url) {
  if (!url) return url
  return url.startsWith('/') ? API_URL + url : url
}

// senderKeys off a WS emote push — server-originated but bound anyway: plain
// platform:id strings, capped, or null when absent/invalid (null = legacy path).
function sanitizeSenderKeys(v) {
  if (!Array.isArray(v) || !v.length) return null
  const out = v.filter((k) => typeof k === 'string' && k.length > 0 && k.length < 200 && k.includes(':')).slice(0, 30)
  return out.length ? out : null
}

// emote-ver cache-bust token: short opaque string, never interpolated as code.
function sanitizeVer(v) {
  return v == null
    ? undefined
    : String(v)
        .replace(/[^0-9a-zA-Z_-]/g, '')
        .slice(0, 32) || undefined
}

// Track intervals for cleanup (memory leak prevention)
const activeIntervals = new Set()
function trackInterval(id) {
  activeIntervals.add(id)
  return id
}
function untrackInterval(id) {
  clearInterval(id)
  activeIntervals.delete(id)
}

// Fetch with 10s timeout to prevent hung requests
// Global heatsync.org backoff state — when the server sends 429 with Retry-After,
// every subsequent heatsync fetch short-circuits until the window passes. Keeps
// 10k extensions from hammering a stressed server one endpoint at a time.
let heatsyncBackoffUntil = 0
// In-flight heatsync AbortControllers — on the FIRST 429 we cancel every other
// pending heatsync fetch so a single rate-limit hit doesn't cascade into N-1
// redundant 429s (concurrent channel-emote / cosmetics bursts were spamming
// hundreds of "backing off" warns; the server already told us to slow down).
const heatsyncInflightAborts = new Set()
let _heatsyncBackoffWarnAt = 0
// (Removed: heatsync concurrency cap. The 4-slot semaphore could starve
// critical calls behind queued retries during sustained backoff windows.
// Cascade-abort + warn dedupe below are enough; if bursts return, revisit.)
function fakeBackoffResponse() {
  // Match the Response interface enough that callers checking .status / .ok / .json() / .body work.
  return {
    ok: false,
    status: 429,
    statusText: 'Too Many Requests (client-side backoff)',
    headers: new Headers(),
    body: null,
    json: () => Promise.resolve(null),
    text: () => Promise.resolve(''),
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
  }
}
// 7TV's Cloudflare 403s (or, behind a misrouted VPN/tunnel, times out) requests
// from datacenter/VPN exit IPs, so 7tv.io is unreachable for some users. When a
// direct GET to 7tv.io fails, retry through heatsync's server (clean IP) which
// returns 7TV's native JSON unchanged. Once a failure is seen, skip the doomed
// direct hit entirely so channel-emote loads never hang behind it.
let sevenTVApiBlocked = false
// A third-party host that 429s gets left alone until its Retry-After passes:
// the per-chatter sender-emote lookups don't cache an errored reply (on
// purpose — a 429 is not "no emotes"), so without this every message from
// every unresolved chatter asked again — 1,600 BTTV 429s in 45s on three busy
// tabs. heatsync.org and kick.com keep their own backoffs.
const thirdPartyBackoffUntil = new Map() // host -> ts

// A response nobody reads holds its network pipe — a 2MB shared-memory buffer —
// until the SW happens to garbage-collect it, and a small SW heap almost never
// does. Error replies are the ones callers drop (`r.ok ? r.json() : null`), so
// they're read here while small, cancelled when not. Measured 2026-10-13: three
// busy twitch tabs pinned 900+ of these (1.8GB) in under a minute; 300MB after.
async function settleErrorBody(resp) {
  if (resp.ok || resp.status < 200) return resp
  let body = null
  if (Number(resp.headers.get('content-length')) > 65536) resp.body?.cancel().catch(() => {})
  else body = await resp.arrayBuffer().catch(() => null)
  return new Response(body, { status: resp.status, statusText: resp.statusText, headers: resp.headers })
}

// ── 7tv v3 canary ───────────────────────────────────────────────────────────
// We ride 7tv's v3 REST (7tv.io/v3) and EventAPI (events.7tv.io/v3) and have
// chosen not to move to their newer API. The cost of that call is finding out
// late: when v3 is switched off or reshaped, every channel quietly loses its 7tv
// emotes and nothing says why. These three signals are what a retiring API
// sends first, and each lands ONCE (per 6h) in the error ring the popup's "copy
// errors" exports — the same ring src/lib/diag.js writes — under a stable code:
//
//   stv-canary:sunset  a Sunset / Deprecation header came back
//   stv-canary:gone    410 — the endpoint is gone
//   stv-canary:schema  a 200 the parsers cannot read (not json, or the fields
//                      they take emotes from are missing)
//
// Recording only. Nothing here changes what a caller gets back, throws, or
// blocks: v3 failing stays the soft failure it always was. Bodies are never
// read or cloned here (settleErrorBody's note on why); the shape checks run on
// the parsed data a parser already holds.
const STV_CANARY_KEY = 'hs_stv_canary'
const STV_CANARY_TTL_MS = 6 * 60 * 60 * 1000
let stvCanarySeen = null // `${code}|${kind}` -> last recorded ts; loaded once per SW life
let stvCanaryLoad = null

function stvKindOf(url) {
  const m = /^https:\/\/(?:7tv\.io|heatsync\.org\/api\/7tv)\/v3\/([a-z-]+)(\/global)?/.exec(String(url))
  if (!m) return null
  if (m[1] === 'users') return 'user'
  if (m[1] === 'emote-sets') return m[2] ? 'global' : 'set'
  return m[1] === 'gql' ? 'gql' : 'rest'
}

async function stvCanary(code, kind, detail) {
  try {
    const key = `${code}|${kind}`
    const now = Date.now()
    if (!stvCanarySeen) {
      stvCanaryLoad ||= browser.storage.local.get(STV_CANARY_KEY).then(
        (got) => {
          const saved = got?.[STV_CANARY_KEY]
          stvCanarySeen = saved && typeof saved === 'object' ? { ...saved } : {}
        },
        () => {
          stvCanarySeen = {}
        },
      )
      await stvCanaryLoad
    }
    if (now - (Number(stvCanarySeen[key]) || 0) < STV_CANARY_TTL_MS) return
    stvCanarySeen[key] = now
    const rep = globalThis.__hsErrorReporterSw
    rep?.capture?.({
      ts: now,
      type: 'diag',
      plat: 'sw',
      ver: rep.ver,
      url: 'background',
      msg: `${code} ${kind}: ${String(detail).slice(0, 200)}`,
      stack: code,
    })
    browser.storage.local.set({ [STV_CANARY_KEY]: stvCanarySeen }).catch(() => {})
  } catch (_) {}
}

// What a v3 answer says about v3 itself — headers and status only. The report
// names the kind of call, never the url (a channel's id or name has no business
// in a report someone pastes).
function stvCanaryResponse(url, resp) {
  try {
    const kind = stvKindOf(url)
    if (!kind || !resp?.headers) return
    if (resp.status === 410) stvCanary('stv-canary:gone', kind, '410 gone')
    for (const h of ['sunset', 'deprecation']) {
      const v = (resp.headers.get(h) || '').trim()
      // `Deprecation: false` is a server saying it is NOT deprecated
      if (v && v.toLowerCase() !== 'false') stvCanary('stv-canary:sunset', kind, `${h}: ${v.slice(0, 80)}`)
    }
    const type = resp.headers.get('content-type')
    if (resp.ok && resp.status !== 204 && type && !/json/i.test(type))
      stvCanary('stv-canary:schema', kind, `answered ${type.slice(0, 40)}, not json`)
  } catch (_) {}
}

// Can the parsers read this? '' when yes, else why not. `user` is a /users/*
// lookup, `set` an emote set (channel, global or personal) — the two shapes the
// emote loaders take emotes from. Only what a parser actually needs is checked:
// a field 7tv adds is not a problem, a field they lean on going missing is.
const STV_USER_KEYS = ['emote_set', 'emote_set_id', 'user', 'emote_sets', 'connections', 'username']
function stvShapeProblem(kind, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'body is not an object'
  if (kind === 'user') {
    // /users/<platform>/<id> carries emote_set + emote_set_id + user; the plain /users/<id>
    // (the username fallback) carries emote_sets + connections instead. Neither leaning on
    // any of them is a payload that has stopped being a user.
    if (!STV_USER_KEYS.some((k) => k in data)) return 'none of the fields a user lookup carries'
    if (data.emote_set != null && typeof data.emote_set !== 'object') return 'emote_set is not an object'
    return ''
  }
  const list = data.emotes
  if (list == null) return ''
  if (!Array.isArray(list)) return 'emotes is not a list'
  for (const e of list.slice(0, 5)) {
    if (!e || typeof e.id !== 'string' || typeof e.name !== 'string') return 'an emote has no id or name'
  }
  return ''
}

// An EventAPI frame: a numeric op, and per op the one field the handlers read
// (hello → session_id, dispatch → type).
function stvEnvelopeProblem(message) {
  if (typeof message?.op !== 'number') return 'frame has no numeric op'
  if (message.op === 1 && typeof message.d?.session_id !== 'string') return 'hello has no session_id'
  if (message.op === 0 && typeof message.d?.type !== 'string') return 'dispatch has no type'
  return ''
}

// A body that would not parse as json at all — same code, same kind.
function stvCheckParse(kind, err) {
  if (err instanceof SyntaxError) stvCanary('stv-canary:schema', kind, 'body is not json')
}

// Record a shape problem; true when there was one (the poll uses that to skip a
// diff it cannot trust). `kind` is user|set|global|events.
function stvCheckShape(kind, data) {
  const why = stvShapeProblem(kind === 'global' ? 'set' : kind, data)
  if (why) stvCanary('stv-canary:schema', kind, why)
  return !!why
}

async function fetchWithTimeout(url, opts = {}, ms = 10000) {
  const is7tvGet =
    typeof url === 'string' && url.startsWith('https://7tv.io/') && (opts.method || 'GET').toUpperCase() === 'GET'
  if (is7tvGet && !opts.__no7tvFallback) {
    const proxyUrl = url.replace('https://7tv.io/', 'https://heatsync.org/api/7tv/')
    // noBackoff: the proxy is heatsync.org, so without this the shared heatsync
    // backoff (tripped by an unrelated 429 from colors/inventory/cosmetics) would
    // fake-429 these 7TV proxy calls and silently kill channel emotes for ~60s —
    // fatal for IP-blocked users, whose ONLY 7TV path is the proxy. It's a cached,
    // read-only GET, so exempting it from the write-protection backoff is safe.
    const proxyOpts = { ...opts, noBackoff: true }
    if (sevenTVApiBlocked) return fetchWithTimeout(proxyUrl, proxyOpts, ms)
    try {
      const r = await fetchWithTimeout(url, { ...opts, __no7tvFallback: true }, ms)
      // 403 = this IP is blocked by 7TV's WAF; it's instant + permanent for the
      // session, so flip to the proxy for every subsequent 7TV call.
      if (r.status === 403) {
        sevenTVApiBlocked = true
        return fetchWithTimeout(proxyUrl, proxyOpts, ms)
      }
      // 5xx/429 = 7TV outage or rate-limit (not an IP block) — the proxy may
      // hold a cached set, so render keeps working through 7TV downtime.
      if (r.status >= 500 || r.status === 429) return fetchWithTimeout(proxyUrl, proxyOpts, ms)
      return r
    } catch (_) {
      // Timeout/network error — could be a slow large channel, not a block.
      // Try the proxy for THIS call only; don't permanently flip.
      return fetchWithTimeout(proxyUrl, proxyOpts, ms)
    }
  }
  const isHeatsync = typeof url === 'string' && /^https?:\/\/(www\.)?heatsync\.org/.test(url)
  // noBackoff: opt a non-critical, high-volume call (sender-emote batch) OUT of the
  // shared heatsync backoff. Otherwise a 429 from ANY heatsync call (colors, inventory,
  // cosmetics — common in busy channels) fake-429s it for up to 60s and it never loads;
  // and a batch 429 shouldn't in turn block those critical calls.
  const backoffManaged = isHeatsync && !opts.noBackoff
  if (backoffManaged && Date.now() < heatsyncBackoffUntil) {
    return fakeBackoffResponse()
  }
  let host = ''
  try {
    host = new URL(url).hostname
  } catch {}
  const thirdParty = host && !isHeatsync && host !== 'kick.com'
  if (thirdParty && Date.now() < (thirdPartyBackoffUntil.get(host) || 0)) return fakeBackoffResponse()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  if (opts.signal) {
    opts.signal.addEventListener('abort', () => ctrl.abort())
  }
  if (backoffManaged) heatsyncInflightAborts.add(ctrl)
  // Default credentials: 'omit' for third-party APIs (no cookie leakage to 7TV/FFZ/BTTV/etc).
  // heatsync.org calls override with credentials: 'include' explicitly.
  const credentials = opts.credentials ?? (isHeatsync ? 'include' : 'omit')
  let resp
  try {
    resp = await settleErrorBody(await fetch(url, { ...opts, credentials, signal: ctrl.signal }))
  } finally {
    clearTimeout(timer)
    if (backoffManaged) heatsyncInflightAborts.delete(ctrl)
  }
  stvCanaryResponse(url, resp)
  if (thirdParty && resp.status === 429) {
    const n = parseInt(resp.headers.get('retry-after') || '', 10)
    thirdPartyBackoffUntil.set(host, Date.now() + (n > 0 ? Math.min(300, n) * 1000 : 30_000))
  }
  if (backoffManaged && resp.status === 429) {
    const retryAfter = resp.headers.get('retry-after')
    let waitMs = 5000
    if (retryAfter) {
      const n = parseInt(retryAfter, 10)
      if (!Number.isNaN(n) && n > 0) waitMs = Math.min(60000, n * 1000)
    }
    const firstHit = Date.now() >= heatsyncBackoffUntil
    heatsyncBackoffUntil = Date.now() + waitMs
    if (firstHit) {
      // Cancel every other in-flight heatsync request — they were issued before
      // we knew about the rate-limit and would each get 429'd individually.
      for (const a of heatsyncInflightAborts) {
        if (a !== ctrl) {
          try {
            a.abort()
          } catch {}
        }
      }
    }
    // Dedupe the warn — one per backoff window. Include URL so future storms
    // can be traced back to the noisy endpoint.
    if (Date.now() - _heatsyncBackoffWarnAt > 1000) {
      _heatsyncBackoffWarnAt = Date.now()
      console.warn('[heatsync] 429 — backing off all heatsync fetches for', waitMs, 'ms (first url:', url, ')')
    }
  }
  return resp
}

// ── kick.com token bucket + backoff ─────────────────────────────────────────
// get_kick_user_cosmetics + the sender-emote-batch resolver both hit
// kick.com/api/v1/users/<name> per-chatter with zero pacing — a busy channel's
// chatter churn fired up to 8 lookups every 800ms with no backoff, tripping
// kick.com's rate limit and then repeating the exact same burst on the next
// flush forever. A small token bucket paces steady-state volume; a 429's
// Retry-After (or a 5s default) pauses every kick.com call until it passes —
// same shape as the heatsync.org backoff above, scoped to this one host.
const KICK_COM_BUCKET_RATE = 3 // tokens refilled per second
const KICK_COM_BUCKET_CAPACITY = 5 // burst allowance
let _kickComTokens = KICK_COM_BUCKET_CAPACITY
let _kickComTokensAt = Date.now()
let kickComBackoffUntil = 0
let _kickComBackoffWarnAt = 0
function _kickComTakeToken() {
  const now = Date.now()
  const elapsed = (now - _kickComTokensAt) / 1000
  _kickComTokens = Math.min(KICK_COM_BUCKET_CAPACITY, _kickComTokens + elapsed * KICK_COM_BUCKET_RATE)
  _kickComTokensAt = now
  if (_kickComTokens >= 1) {
    _kickComTokens -= 1
    return true
  }
  return false
}
async function fetchKickCom(url, opts = {}, ms = 10000) {
  while (Date.now() < kickComBackoffUntil) {
    await new Promise((r) => setTimeout(r, Math.min(500, kickComBackoffUntil - Date.now())))
  }
  // Bounded poll for a bucket token rather than a real queue — nothing to
  // lose on an MV3 service-worker restart, and callers here are already
  // fire-and-await per-chatter lookups.
  while (!_kickComTakeToken()) {
    await new Promise((r) => setTimeout(r, 100))
  }
  const resp = await fetchWithTimeout(url, opts, ms)
  if (resp.status === 429) {
    const retryAfter = resp.headers.get('retry-after')
    let waitMs = 5000
    if (retryAfter) {
      const n = parseInt(retryAfter, 10)
      if (!Number.isNaN(n) && n > 0) waitMs = Math.min(60000, n * 1000)
    }
    kickComBackoffUntil = Math.max(kickComBackoffUntil, Date.now() + waitMs)
    if (Date.now() - _kickComBackoffWarnAt > 1000) {
      _kickComBackoffWarnAt = Date.now()
      console.warn('[heatsync] kick.com 429 — backing off', waitMs, 'ms')
    }
  }
  return resp
}

// Per-URL ETag cache for politeness toward third-party CDN APIs (7TV/BTTV/FFZ).
// We store last seen ETag in chrome.storage.local under hs_etag:{url}; on the
// next fetch we send If-None-Match. A 304 response body is empty so the caller
// must short-circuit on { notModified: true } and reuse its parsed payload.
const ETAG_KEY_PREFIX = 'hs_etag:'
async function fetchWithEtag(url, opts = {}, ms = 10000) {
  let storedEtag = null
  try {
    const k = ETAG_KEY_PREFIX + url
    const got = await browser.storage.local.get(k)
    storedEtag = got[k] || null
  } catch {}
  const headers = { ...(opts.headers || {}) }
  if (storedEtag) headers['If-None-Match'] = storedEtag
  const resp = await fetchWithTimeout(url, { ...opts, headers }, ms)
  if (resp.status === 304) {
    // body is already empty on 304 — nothing to cancel
    return { ok: true, status: 304, notModified: true, json: () => null }
  }
  if (resp.ok) {
    const newEtag = resp.headers.get('etag')
    if (newEtag && newEtag !== storedEtag) {
      try {
        await browser.storage.local.set({ [ETAG_KEY_PREFIX + url]: newEtag })
      } catch {}
    }
  }
  return resp
}

// ============================================
// TOKEN AT REST (SubtleCrypto + IndexedDB)
// ============================================
// What this is, said plainly: the heatsync session token is kept in
// storage.local as AES-GCM ciphertext (`auth_token_encrypted`, "v2:" + base64
// of iv + ciphertext). The key is a random 256-bit CryptoKey generated once on
// this install with extractable=false and kept in IndexedDB as a structured
// clone. Nothing about it is derived from a public value, and nothing needed to
// rebuild it sits beside the data.
//
// What it buys: a copy of storage.local on its own (a diagnostics dump, a
// bug-report export, a backup of that one store) holds nothing usable, and no
// API will ever hand the key's bytes out.
//
// What it does not buy: any code running in this service worker can still call
// decrypt, and a copy of the whole profile folder carries the IndexedDB too.
// The browser's cookie jar stays the source of truth for the login
// (getAuthCookie reads it first); this blob is only the fallback for when the
// cookie cannot be read.
//
// The previous scheme (PBKDF2 over the public extension id, salt stored next to
// the ciphertext) was obfuscation, not encryption: anyone holding storage.local
// could rebuild the key. It is kept below as decryptLegacyToken, decrypt-only,
// so an upgrade moves the stored token onto the real key once and deletes the
// old salt. A token that will not decrypt either way is dropped and the user
// signs in again — never a crash, never a retry loop.

const TOKEN_BLOB_V2 = 'v2:'
const TOKEN_KEY_DB = 'hs-token-key'
const TOKEN_KEY_STORE = 'keys'
const TOKEN_KEY_ID = 'auth-token-aes-gcm'
// binds a ciphertext to its purpose: a blob made for something else never opens as the login
const TOKEN_AAD = new TextEncoder().encode('heatsync/auth-token/v2')

function openTokenKeyDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(TOKEN_KEY_DB, 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore(TOKEN_KEY_STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error || new Error('token key db open failed'))
    req.onblocked = () => reject(new Error('token key db open blocked'))
  })
}

async function loadOrCreateTokenKey() {
  const db = await openTokenKeyDb()
  try {
    const existing = await new Promise((resolve, reject) => {
      const get = db.transaction(TOKEN_KEY_STORE, 'readonly').objectStore(TOKEN_KEY_STORE).get(TOKEN_KEY_ID)
      get.onsuccess = () => resolve(get.result || null)
      get.onerror = () => reject(get.error || new Error('token key read failed'))
    })
    if (existing) return existing
    const fresh = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    // put-if-absent in ONE readwrite transaction: two callers that both found
    // nothing cannot each keep a different key (the loser adopts the winner's).
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(TOKEN_KEY_STORE, 'readwrite')
      const store = tx.objectStore(TOKEN_KEY_STORE)
      let winner = fresh
      const get = store.get(TOKEN_KEY_ID)
      get.onsuccess = () => {
        if (get.result) winner = get.result
        else store.put(fresh, TOKEN_KEY_ID)
      }
      tx.oncomplete = () => resolve(winner)
      tx.onerror = () => reject(tx.error || new Error('token key write failed'))
      tx.onabort = () => reject(tx.error || new Error('token key write aborted'))
    })
  } finally {
    try {
      db.close()
    } catch {}
  }
}

// one load per worker lifetime; a failure is not cached, the next call retries
let _tokenKeyP = null
function tokenKey() {
  if (!_tokenKeyP) {
    _tokenKeyP = loadOrCreateTokenKey().catch((err) => {
      _tokenKeyP = null
      throw err
    })
  }
  return _tokenKeyP
}

// Answers the stored form, or null when it could not be encrypted. Never
// writes the token in the clear.
async function encryptToken(token) {
  if (!token) return null
  try {
    const key = await tokenKey()
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: TOKEN_AAD },
      key,
      new TextEncoder().encode(token),
    )
    const combined = new Uint8Array(iv.length + encrypted.byteLength)
    combined.set(iv)
    combined.set(new Uint8Array(encrypted), iv.length)
    return TOKEN_BLOB_V2 + btoa(String.fromCharCode(...combined))
  } catch (err) {
    log(' Encryption failed:', err?.message)
    return null
  }
}

function unpackTokenBlob(b64) {
  const combined = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  return { iv: combined.slice(0, 12), data: combined.slice(12) }
}

// The v2 blob's token, or null when the ciphertext does not open under the key
// (corrupt, or a key that is gone). THROWS when the key itself could not be
// read (IndexedDB unavailable) — a failure that says nothing about the blob.
async function decryptTokenV2(blob) {
  const key = await tokenKey()
  try {
    const { iv, data } = unpackTokenBlob(blob.slice(TOKEN_BLOB_V2.length))
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: TOKEN_AAD }, key, data)
    return new TextDecoder().decode(plain)
  } catch (err) {
    log(' Stored token does not open under the key:', err?.message)
    return null
  }
}

// DECRYPT-ONLY, kept for the one-time move off the old scheme. Its key was
// derived from the public extension id, so this is obfuscation being read, not
// a secret being opened. Reads the stored salt; never creates one.
async function legacyTokenKey(salt) {
  const extensionId = browser.runtime.id || 'heatsync-default'
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(`${extensionId}-heatsync-token-key`),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  )
}

async function decryptLegacyToken(blob) {
  let parts
  try {
    parts = unpackTokenBlob(blob)
  } catch {
    return null
  }
  const salts = []
  try {
    const hex = (await browser.storage.local.get('encryption_salt')).encryption_salt
    if (typeof hex === 'string' && hex.length > 0 && hex.length % 2 === 0) {
      const arr = new Uint8Array(hex.length / 2)
      for (let i = 0; i < arr.length; i++) arr[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
      salts.push(arr)
    }
  } catch {}
  salts.push(new TextEncoder().encode('heatsync-salt')) // the first release's fixed salt
  for (const salt of salts) {
    try {
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: parts.iv },
        await legacyTokenKey(salt),
        parts.data,
      )
      return new TextDecoder().decode(plain)
    } catch {}
  }
  return null
}

// Answers the token or null. A pre-v2 blob is only READ here; retrieveToken
// moves it onto the real key.
async function decryptToken(blob) {
  if (!blob || typeof blob !== 'string') return null
  if (blob.startsWith(TOKEN_BLOB_V2)) return decryptTokenV2(blob)
  return decryptLegacyToken(blob)
}

// Secure token storage helpers
async function storeToken(token) {
  const encrypted = await encryptToken(token)
  if (!encrypted) return
  await browser.storage.local.set({ auth_token_encrypted: encrypted })
  // the clear-text token and the old scheme's salt have no business left
  await browser.storage.local.remove(['auth_token', 'encryption_salt'])
}

// The browser's cookie store is the truth about being logged in; the token
// this worker holds is a copy that goes stale. heatsync.org reissues the
// session cookie when an account is unlinked (and rolls it near expiry), and
// the old token is retired on the server the same moment. A request made with
// the copy then fails — and that failure used to read as "logged out": the
// socket pinned itself in authFailedBlock, the stored login was wiped, and
// every panel on every platform said "log in at heatsync.org first" for a
// browser that was logged in, until the next real login (gauntlet
// youtube+kick row). Re-read the cookie first. Answers the live
// cookie when it differs from the rejected token (memory + storage adopt it),
// null when the browser agrees the session is gone — only then is it a logout.
async function tokenAfterRejection(rejected) {
  try {
    const cookie = await browser.cookies.get({ url: 'https://heatsync.org', name: 'auth' })
    const live = cookie?.value || null
    if (!live || live === rejected) return null
    log(' rejected token was retired — the cookie moved on, adopting it')
    authToken = live
    await storeToken(live)
    return live
  } catch (err) {
    log(' cookie re-read after rejection failed:', err?.message)
    return null
  }
}

// The messages route answers the follows / followed-tags filter with no valid login as a 200 carrying
// { messages: [], error: 'Authentication required for following filter' } instead of a 401 (a server quirk the
// site should fix). Matched narrowly, on exactly that line and a 200, so no other body is ever read as a lapsed
// login. true = this answer is a refused login.
const AUTH_REQUIRED_FILTER = /^Authentication required for (following|followed tags) filter$/
function authRequiredAnswer(resp, data) {
  return resp?.status === 200 && typeof data?.error === 'string' && AUTH_REQUIRED_FILTER.test(data.error)
}

async function retrieveToken() {
  const data = await browser.storage.local.get(['auth_token_encrypted', 'auth_token', 'encryption_salt'])
  const blob = data.auth_token_encrypted
  if (typeof blob === 'string' && blob) {
    let token = null
    let keyReadable = true
    try {
      token = await decryptToken(blob)
    } catch (err) {
      // the key store itself failed (IndexedDB unavailable): that says nothing
      // about the blob, so it is left alone for the next try
      keyReadable = false
      log(' Token key unavailable:', err?.message)
    }
    if (token) {
      if (!blob.startsWith(TOKEN_BLOB_V2)) {
        log(' Moving the stored token onto the real key')
        await storeToken(token) // writes v2, deletes the old salt
      } else if (data.encryption_salt) {
        await browser.storage.local.remove('encryption_salt')
      }
      return token
    }
    if (keyReadable) {
      // opens under nothing we hold: gone for good. Dropped so the popup stops
      // claiming a login that no longer exists; the next sign-in writes a new one.
      log(' Stored token is unreadable — dropping it, sign-in will replace it')
      await browser.storage.local.remove(['auth_token_encrypted', 'encryption_salt'])
    }
  }
  // Fallback to unencrypted (migration) and re-encrypt
  if (data.auth_token) {
    log(' Migrating unencrypted token to encrypted storage')
    await storeToken(data.auth_token)
    return data.auth_token
  }
  return null
}

// HeatSync emotes are smuggled into native chat as fake FFZ-style CDN URLs
// (__FFZ__999999::HASH__FFZ__) and rewritten to real URLs client-side by the
// autocomplete-hook MutationObserver on both Chrome and Firefox. No background
// hash→URL map or webRequest interception needed — the DOM-rewrite path is the
// single cross-browser mechanism.

// Get auth token (read from memory, storage, or httpOnly cookie via cookies API)
async function getAuthCookie({ fresh = false } = {}) {
  if (authToken && !fresh) {
    log(' Using auth token from memory')
    return authToken
  }

  // Read fresh cookie FIRST. Encrypted storage was preferred before, but a
  // stale stored token (from a logout/re-login on heatsync.org while the SW
  // was suspended) would silently reauth with the dead value, the server
  // would reply authentication_failed, and authFailedBlock would pin us in
  // a no-reconnect state. The browser's cookie store is the source of truth.
  try {
    const cookie = await browser.cookies.get({ url: 'https://heatsync.org', name: 'auth' })
    if (cookie?.value) {
      log(' ✓ Read auth cookie via cookies API')
      // unchanged on a fresh re-read: nothing to re-encrypt
      if (cookie.value !== authToken) {
        authToken = cookie.value
        await storeToken(cookie.value)
      }
      return cookie.value
    }
  } catch (err) {
    log(' cookies.get failed:', err.message)
  }

  // Fallback: encrypted storage (cookie may be unavailable — third-party
  // contexts, restricted profiles).
  try {
    const stored = await retrieveToken()
    if (stored) {
      log(' Read auth token from encrypted storage')
      authToken = stored
      return stored
    }
  } catch (err) {
    console.error('[HS] retrieveToken error:', err)
  }

  log(' No auth token available')
  return null
}

// ============================================
// TWITCH SESSION — the twitch.tv login cookie stays in this worker
// ============================================
// `auth-token` on twitch.tv is the user's twitch login. Content scripts used to
// ask for it by value (`get_twitch_auth_token`) for several jobs, and
// most never needed the value:
//   - "is there a twitch login, and whose"  → twitch_auth_status (yes/no + name)
//   - the authed chat socket on kick/youtube pages must send `PASS oauth:<token>`
//     from the page's own WebSocket → get_twitch_auth_token, still handed out
//     (that one job), but only to the overlay's top frame on a twitch / kick /
//     youtube tab. Never to heatsync.org, a subframe, the popup or another
//     extension, and at most TWITCH_GRANT_MAX times a minute per tab.
//
// Why the socket is NOT moved into this worker (decided, not forgotten): that
// socket is long-lived (whispers arrive on it, NOTICEs drive send toasts, join
// acks gate sends, a reconnect queue holds unsent text). Chrome's worker stays
// up only while frames flow and dies on any quiet stretch; firefox's event page
// dies on idle regardless. A dying owner means a flapping socket: dropped
// whispers, lost JOINs, sends that vanish with no NOTICE. On twitch.tv itself
// the page already reads the cookie, so the move would only help kick/youtube,
// at the cost of the send path's reliability. So the grant is narrowed instead:
// a connect asks once and keeps the value in its own closure; reconnects reuse it,
// so a legit page asks a handful of times a session, and a page that loops on
// the call is cut off.
const TWITCH_WEB_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko'
const TWITCH_SESSION_HOSTS = /^https:\/\/((?:[a-z0-9-]+\.)*twitch\.tv|(?:[a-z0-9-]+\.)*kick\.com|www\.youtube\.com)$/

// Who may use the twitch login at all: this extension's own content script, in
// the TOP frame of a tab that is on twitch / kick / youtube. The frame's own
// url and the tab's must be the same origin (a page cannot dress an iframe up as
// the tab). This extension's own side panel page may too: it is the chat itself, run with no tab under it.
// Anything else — heatsync.org, an iframe, no tab at all — is refused.
function twitchSessionSenderOk(sender) {
  try {
    if (!sender || sender.id !== browser.runtime.id) return false
    if (sender.tab?.id === PANEL_TAB_ID) return sender.url === browser.runtime.getURL(PANEL_PAGE)
    if (!sender.tab || sender.tab.id == null || sender.frameId !== 0) return false
    const frame = new URL(sender.url || '')
    if (frame.origin !== new URL(sender.tab.url || '').origin) return false
    return TWITCH_SESSION_HOSTS.test(frame.origin)
  } catch {
    return false
  }
}

const TWITCH_GRANT_MAX = 6
const TWITCH_GRANT_WINDOW_MS = 60_000
const twitchGrantLog = new Map() // tabId -> recent grant timestamps

// Count a token hand-out for this tab; false once it has had TWITCH_GRANT_MAX in
// the last minute. Only called after twitchSessionSenderOk passed.
function twitchGrantAllowed(sender, now = Date.now()) {
  const id = sender.tab.id
  const recent = (twitchGrantLog.get(id) || []).filter((t) => now - t < TWITCH_GRANT_WINDOW_MS)
  if (recent.length >= TWITCH_GRANT_MAX) {
    twitchGrantLog.set(id, recent)
    return false
  }
  recent.push(now)
  twitchGrantLog.set(id, recent)
  if (twitchGrantLog.size > 64)
    for (const [k, v] of twitchGrantLog) if (!v.some((t) => now - t < TWITCH_GRANT_WINDOW_MS)) twitchGrantLog.delete(k)
  return true
}

// What the twitch_gql_authed bridge will run as the user's twitch login. The
// content script sends the query text, so a compromised page could otherwise run
// ANY query (or mutation) as the user. Instead: only the fixed shapes the overlay
// actually sends. A query is compared with every quoted string folded to "_" and
// whitespace squeezed, so the channel login / id the caller fills in is the only
// part that varies. A new caller must add its shape here (tests/twitch-gql-allowlist
// fails until it does). Mod mutations (predictions, bans) are not here: they go
// through twitch_relay, which runs inside a real twitch tab.
const TWITCH_GQL_PRED_FIELDS =
  'id title status createdAt endedAt predictionWindowSeconds winningOutcome { id } outcomes { id title totalPoints totalUsers color } self { prediction { outcome { id } points } }'
const TWITCH_GQL_POLL_FIELDS =
  'id title status durationSeconds remainingDurationMilliseconds startedAt choices { id title totalVoters } totalVoters'
function normalizeTwitchGql(q) {
  return String(q)
    .replace(/"(?:[^"\\]|\\.)*"/g, '"_"')
    .replace(/\s+/g, '')
}
const TWITCH_GQL_ALLOWED = new Set(
  [
    // reads
    '{ currentUser { login } }',
    '{ user(login: "x") { self { isModerator } } }',
    '{ user(login: "x") { chatColor } }',
    '{ user(login: "x") { channel { socialMedias { name title url } } } }',
    '{ user(login: "x") { id chatColor stream { type createdAt game { name } } } }',
    '{ user(login: "x") { chatSettings { slowModeDurationSeconds followersOnlyDurationMinutes isEmoteOnlyModeEnabled isSubscribersOnlyModeEnabled isUniqueChatModeEnabled } } }',
    '{ user(login: "x") { id displayName stream { id type viewersCount createdAt game { name } } broadcastSettings { title language } } }',
    '{ user(login: "x") { broadcastBadges { imageURL(size: NORMAL) setID version title } } }',
    '{ badges { imageURL(size: NORMAL) setID version title } }',
    '{ user(id: "x") { channel { communityPointsSettings { automaticRewards { type cost } } } } }',
    `{ user(login: "x") { id self { isModerator } channel { activePredictionEvents { ${TWITCH_GQL_PRED_FIELDS} } lockedPredictionEvents { ${TWITCH_GQL_PRED_FIELDS} } resolvedPredictionEvents(first: 1) { edges { node { ${TWITCH_GQL_PRED_FIELDS} } } } } } currentUser { id } channel(name: "x") { communityPointsSettings { image { url url2x } name } self { communityPoints { balance } } } }`,
    // the chat-settings / colour / poll mutations the overlay sends off-twitch
    'mutation($input: UpdateChatSettingsInput!) { updateChatSettings(input: $input) { __typename } }',
    'mutation($input: UpdateChatColorInput!) { updateChatColor(input: $input) { __typename } }',
    `mutation($input: CreatePollInput!) { createPoll(input: $input) { poll { ${TWITCH_GQL_POLL_FIELDS} } error { code } } }`,
    `mutation($input: TerminatePollInput!) { terminatePoll(input: $input) { poll { ${TWITCH_GQL_POLL_FIELDS} } } }`,
  ].map(normalizeTwitchGql),
)
function twitchGqlAllowed(query) {
  return typeof query === 'string' && query.length < 4000 && TWITCH_GQL_ALLOWED.has(normalizeTwitchGql(query))
}

// The twitch cookie, read fresh each time (it rotates; a copy held for hours
// goes stale). username falls back to the heatsync-linked twitch name: the
// stored identity, not a fetchUserInfo() local, which was once a ReferenceError
// here that read as "signed out".
async function readTwitchSession() {
  const [tokenCookie, nameCookie, viewerCookie, stored] = await Promise.all([
    browser.cookies.get({ url: 'https://www.twitch.tv', name: 'auth-token' }),
    browser.cookies.get({ url: 'https://www.twitch.tv', name: 'name' }),
    browser.cookies.get({ url: 'https://www.twitch.tv', name: 'twilight-user' }),
    browser.storage.local.get('user_info'),
  ])
  const token = tokenCookie?.value || null
  const login = nameCookie?.value ? decodeURIComponent(nameCookie.value).toLowerCase() : ''
  return {
    token,
    username: login || stored?.user_info?.twitch_username || null,
    // whose twitch login this browser holds, never the heatsync-linked name: the whisper inbox is kept per login
    // '' is signed out of twitch; null is signed in with no readable name, which is not another person
    viewerId: token ? twitchCookieUserId(viewerCookie?.value) || login || null : '',
  }
}

/** the user id in twitch's `twilight-user` cookie, '' when it is missing or does not parse */
function twitchCookieUserId(value) {
  try {
    return String(JSON.parse(decodeURIComponent(value)).id || '')
  } catch (_) {
    return ''
  }
}

// Fetch user's emote inventory via HTTP
// Normalize a server added_at (ISO string / epoch ms) to epoch ms, 0 = unknown.
// Unknown fails OPEN at render (the emote draws ungated), so a bad parse can
// never blank emotes — it only loses the inventory-time freeze for that entry.
// Values without a timezone are treated as UTC (server clock); values in the
// future beyond 10min are clock-skew garbage → unknown.
function emoteAddedAtMs(v) {
  if (!v) return 0
  let t
  if (typeof v === 'number') t = v
  else {
    const s = String(v).trim().replace(' ', 'T')
    t = Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`)
  }
  if (!Number.isFinite(t) || t <= 0 || t > Date.now() + 600000) return 0
  return t
}

// A twitch room's FOLLOWER emotes: the signed-in viewer's own twitch emotes, usable in that one room
// (/api/user/emotes?room=<broadcaster id>, the server caches it). Asked per room, on first use; kept
// for the server's freshness window, a failure for a minute. Signed out: nothing, and nothing asked.
const FOLLOWER_ROOM_FRESH_MS = 5 * 60 * 1000
const FOLLOWER_ROOM_RETRY_MS = 60 * 1000
const FOLLOWER_ROOM_CAP = 200
const followerRooms = new Map() // login -> { at, ok, emotes } | { pending: Promise }

function fetchFollowerEmotes(login) {
  const held = followerRooms.get(login)
  if (held?.pending) return held.pending
  if (held && Date.now() - held.at < (held.ok ? FOLLOWER_ROOM_FRESH_MS : FOLLOWER_ROOM_RETRY_MS))
    return Promise.resolve(held.emotes)
  const prior = held?.emotes || []
  const pending = (async () => {
    /** @type {{ at: number, ok: boolean, emotes: any[] } | null} */
    let entry = { at: Date.now(), ok: false, emotes: prior }
    try {
      const authToken = await getAuthCookie()
      const room = authToken ? await lookupTwitchUserId(login) : null
      if (room && /^\d{1,20}$/.test(String(room))) {
        const response = await fetchWithTimeout(`${API_URL}/api/user/emotes?room=${room}`, {
          headers: { Authorization: `Bearer ${authToken}` },
        })
        if (response.ok) {
          const data = await response.json()
          const seen = new Set()
          const emotes = []
          for (const e of data.subscriptionEmotes || []) {
            if (e?.source !== 'follower' || !e.custom_name || !e.url || seen.has(e.custom_name)) continue
            if (e.source_id && String(e.source_id) !== String(room)) continue
            seen.add(e.custom_name)
            emotes.push({
              name: e.custom_name,
              url: absUrl(e.url),
              hash: e.hash,
              width: e.width || 28,
              height: e.height || 28,
            })
          }
          entry = { at: Date.now(), ok: true, emotes }
        } else response.body?.cancel()
      } else if (!authToken) entry = null // signed out: nothing held, a sign-in asks fresh
    } catch {
      /* the next use after the pause asks again */
    }
    if (!entry) {
      followerRooms.delete(login)
      return []
    }
    if (!followerRooms.has(login) && followerRooms.size >= FOLLOWER_ROOM_CAP)
      followerRooms.delete(followerRooms.keys().next().value)
    followerRooms.set(login, entry)
    return entry.emotes
  })()
  followerRooms.set(login, { ...(held || { at: 0, ok: false, emotes: prior }), pending })
  return pending
}

// the same list, field for field (every field the pages read rides in the row, so a changed count, slot or flag is a change)
function sameEmoteList(a, b) {
  if (a === b) return true
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return false
  return true
}

function fetchEmoteInventory() {
  // Skip if fetched within 10s (WS events already deliver fresh data)
  if (Date.now() - lastInventoryFetch < 10000) {
    log(' Inventory fetch skipped — last fetch was', `${Math.round((Date.now() - lastInventoryFetch) / 1000)}s ago`)
    return Promise.resolve()
  }
  if (inventoryFetchPromise) return inventoryFetchPromise
  inventoryFetchPromise = (async () => {
    try {
      const authToken = await getAuthCookie()
      if (!authToken) {
        authConsecutiveFails++
        inventoryFetchOK = false
        if (authConsecutiveFails < 2) {
          // (the warm cache already holds this device's rows: every change to the list broadcasts and persists the inventory)
          log(' No auth token for inventory fetch — keeping warm cache (fail 1/2)')
          return
        }
        // no login (never had one, or it lapsed): the account's copy that is held stays drawn; this device's list goes
        // on beside it (it tells the pages only when it changed, so the 60s poll stays quiet). only a sign-out you
        // chose clears the account's part (the cookie listener at the top)
        log(' No auth token for inventory fetch (consecutive) — keeping what is held')
        await elRebuild()
        return
      }

      log(' Fetching user inventory from API')
      const response = await fetchWithTimeout(withNsfwParam(`${API_URL}/api/user/emotes`), {
        headers: {
          Authorization: `Bearer ${authToken}`,
        },
      })

      if (!response.ok) {
        response.body?.cancel()
        // Only clobber on auth failure (token revoked/expired). Transient errors
        // (5xx, 429 backoff, server warm-up) must preserve the warm cache —
        // otherwise a single cold-start hiccup broadcasts an empty inventory and
        // strips every rendered emote on every open Twitch/Kick tab.
        // Only a refused token (401/403, revoked or expired) is an auth failure; it is a lapse like any other, so the
        // account's copy that is held stays drawn, after two in a row the device's list beside it. Transient errors
        // (5xx, 429 backoff, server warm-up) preserve the warm cache — otherwise a single cold-start hiccup
        // broadcasts an empty inventory and strips every rendered emote on every open Twitch/Kick tab.
        inventoryFetchOK = false
        if (response.status === 401 || response.status === 403) {
          authConsecutiveFails++
          if (authConsecutiveFails < 2) {
            log(` Inventory fetch ${response.status} — keeping warm cache (auth fail 1/2)`)
            return
          }
          await elRebuild()
        } else {
          log(` Inventory fetch ${response.status} — keeping warm cache`)
        }
        return
      }

      const data = await response.json()
      log(' API response:', data)
      log(' 🔍 API emotes array length:', data.emotes ? data.emotes.length : 'undefined')
      log(' 🔍 First emote from API:', data.emotes ? data.emotes[0] : 'none')

      // Transform the API response to match extension format
      // Backend returns 'custom_name', extension expects 'name'
      const inventoryEmotes = (data.emotes || []).map((emote) => ({
        name: emote.custom_name, // Map custom_name to name
        url: absUrl(emote.url),
        hash: emote.hash,
        width: emote.width,
        height: emote.height,
        slot: emote.slot_number,
        usage_count: emote.usage_count,
        zero_width: !!emote.zero_width, // 7TV overlay flag — drives stacking in chat
        // own uploads' smaller copies the server lists (["1x","2x","3x","4x"]); absent = url only
        variants: Array.isArray(emote.variants) ? emote.variants : undefined,
        nsfw: !!emote.nsfw, // v1.6 — cyan-dashed border + tooltip suffix
        // Inventory-time stamp (epoch ms) — own messages older than this stay
        // text at render (a collect never retro-imagifies your own history)
        addedAt: emoteAddedAtMs(emote.added_at),
        // Server CW annotation (own inventory is never filtered) — chat hides
        // own flagged emotes at render when the owner's toggles say so.
        cw_cats: Array.isArray(emote.cw_cats) && emote.cw_cats.length ? emote.cw_cats : undefined,
        // measured when the upload was made (emotes.animated): true/false is the answer, absent is
        // unknown and stays undefined, never "still" (emoteMotion then asks the pools, and the gate the file)
        animated: typeof emote.animated === 'boolean' ? emote.animated : undefined,
      }))
      log(' 🔍 Transformed inventory length:', inventoryEmotes.length)
      log(' 🔍 First transformed emote:', inventoryEmotes[0])

      // Transform subscription emotes
      const subEmotes = (data.subscriptionEmotes || []).map((emote) => ({
        name: emote.custom_name,
        url: absUrl(emote.url),
        hash: emote.hash,
        width: emote.width || 28,
        height: emote.height || 28,
        tier: emote.tier,
        broadcaster: emote.broadcaster_name,
        subscription: true,
      }))

      // Combine inventory + subscription emotes, then what this device keeps beside them (an account's word wins that word)
      const accountPart = sanitizeEmoteList([...inventoryEmotes, ...subEmotes])
      const nextInventory = sanitizeEmoteList([...accountPart, ...(await elItems(accountPart.map((e) => e.name)))])
      // what the pages hold is what was last told them: an unchanged list says nothing (no tab rebuild, no storage write), the
      // 60s poll costs one request and one compare. A held list that moved on its own (add, remove, sign-out, warm cache)
      // is not that array any more, so it still gets told. The first fetch after the worker starts always tells.
      const unchanged = emoteInventory === inventoryTold && sameEmoteList(emoteInventory, nextInventory)
      if (!unchanged) emoteInventory = nextInventory

      log(' Loaded', inventoryEmotes.length, 'inventory emotes')
      log(' Loaded', subEmotes.length, 'subscription emotes')
      if (emoteInventory.length > 0) {
        log(
          ' Sample emotes:',
          emoteInventory.slice(0, 3).map((e) => e.name),
        )
      }
      lastBroadcastWasEmpty = false // Reset - we have real emotes now
      authConsecutiveFails = 0
      lastInventoryFetch = Date.now()
      inventoryFetchOK = true
      heldEmoteVer = Number.isSafeInteger(data.ver) ? data.ver : null
      if (unchanged) return
      inventoryTold = emoteInventory
      broadcastToTabs({ type: 'inventory_update', emotes: emoteInventory })
    } catch (error) {
      // AbortError = SW reinit / ext-reload cancelled an in-flight fetch.
      // Expected, not a real failure — keep the noise out of the error log.
      const isAbort = error?.name === 'AbortError' || /aborted/i.test(error?.message || '')
      if (!isAbort) console.error('[heatsync] fetchEmoteInventory failed:', error.message || error)
      // Network/timeout — preserve warm cache. Broadcasting [] here was the
      // source of the cold-start "no emotes" symptom: a single transient
      // failure nuked the in-memory inventory AND every tab's rendered emotes.
      inventoryFetchOK = false
    } finally {
      inventoryFetchPromise = null
    }
  })()
  return inventoryFetchPromise
}

// Fetch blocked emotes
async function fetchBlockedEmotes() {
  try {
    const authToken = await getAuthCookie()
    if (!authToken) {
      // Not logged in - load local blocks only
      await loadLocalBlockedEmotes()
      return
    }

    const response = await fetchWithTimeout(`${API_URL}/api/user/emotes/blocked`, {
      headers: {
        Authorization: `Bearer ${authToken}`,
      },
    })

    if (!response.ok) {
      response.body?.cancel()
      return
    }

    const data = await response.json()
    // Server returns blocked_emotes array with hash property
    blockedEmotes = new Set((data.blocked_emotes || []).map((b) => b.hash))

    // Also load local blocks and merge them
    await loadLocalBlockedEmotes()
    const allBlocked = new Set([...blockedEmotes, ...localBlockedEmotes])

    broadcastToTabs({ type: 'blocked_update', blocked: Array.from(allBlocked) })
  } catch (error) {
    console.error('[heatsync] fetchBlockedEmotes failed:', error.message || error)
  }
}

// Load local blocked emotes from storage (for anonymous users)
async function loadLocalBlockedEmotes() {
  try {
    const stored = await browser.storage.local.get('local_blocked_emotes')
    if (stored.local_blocked_emotes && Array.isArray(stored.local_blocked_emotes)) {
      localBlockedEmotes = new Set(stored.local_blocked_emotes)
      log(' Loaded', localBlockedEmotes.size, 'local blocked emotes')
    }
  } catch (error) {
    log(' Failed to load local blocked emotes:', error.message)
  }
}

// Save local blocked emotes to storage
async function saveLocalBlockedEmotes() {
  try {
    await browser.storage.local.set({
      local_blocked_emotes: Array.from(localBlockedEmotes),
    })
    log(' Saved', localBlockedEmotes.size, 'local blocked emotes')
  } catch (error) {
    log(' Failed to save local blocked emotes:', error.message)
  }
}

// Follows made while signed out move to the account the first time a login is seen (every path to a login
// ends in fetchFollowedUsers). One run at a time; what could not move stays for the next one.
let _mergingLocalFollows = false
async function mergeLocalFollows(token) {
  if (_mergingLocalFollows) return
  _mergingLocalFollows = true
  try {
    const moved = await lfMerge(browser.storage.local, async (e) => {
      const r = await fetchWithTimeout(`${API_URL}${lfFollowPath(e)}`, {
        method: 'POST',
        credentials: 'omit', // Bearer-only → CSRF-exempt
        headers: { Authorization: `Bearer ${token}` },
      })
      r.body?.cancel()
      return r.status
    })
    if (moved) log(' Local follows moved to the account:', moved)
  } catch (error) {
    log(' mergeLocalFollows failed:', error?.message)
  } finally {
    _mergingLocalFollows = false
  }
}

// Signed out: "sync twitch follows" through the browser's own twitch login, onto the device list. The
// account's route (/api/sync-twitch-follows) holds a twitch token the server owns; here the page twitch
// itself draws the following list from is read with the cookie, the same query its web client sends
// (ChannelFollows: follows(first, after, order) { edges { node { id } } pageInfo { hasNextPage } }).
// Only people who already have a heatsync account are kept: the public /api/users/ids answers who, and
// its answer must name the SAME twitch id (a heatsync handle that equals somebody else's twitch login
// is a different person). Nobody gets a heatsync account made for them by this.
const TWITCH_FOLLOWS_QUERY =
  'query($limit: Int, $cursor: Cursor, $order: SortOrder) { currentUser { follows(first: $limit, after: $cursor, order: $order) { edges { cursor node { id login } } pageInfo { hasNextPage } } } }'
const TWITCH_FOLLOW_PAGE = 100
const TWITCH_FOLLOW_MAX_PAGES = 20 // 2000 follows looked at; the device list takes 200
const USERS_IDS_BATCH = 50 // names per call the public route takes
const TWITCH_LOGIN = /^[a-z0-9_]{1,25}$/
const TWITCH_SAID_MAX = 60

// What twitch itself said about a refusal, as one short lowercase line ('' = it said nothing): its GraphQL
// error, or the message of an http error body. Shown to the person, so bounded and never markup.
function twitchSaid(body) {
  const raw = body?.errors?.[0]?.message || body?.message || (typeof body?.error === 'string' ? body.error : '')
  return typeof raw === 'string' ? raw.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, TWITCH_SAID_MAX) : ''
}

// One page of a follow list answer, from either shape (the raw currentUser read, or twitch's own persisted
// ChannelFollows read in a twitch tab). null = no follow list in it.
function twitchFollowsFrom(body) {
  const follows = body?.data?.currentUser?.follows || body?.data?.user?.follows
  if (!follows || !Array.isArray(follows.edges)) return null
  const people = []
  for (const e of follows.edges) {
    const id = String(e?.node?.id ?? '')
    const login = String(e?.node?.login ?? '').toLowerCase()
    if (/^\d{1,20}$/.test(id) && TWITCH_LOGIN.test(login)) people.push({ id, login })
  }
  const last = follows.edges[follows.edges.length - 1]
  return { people, cursor: follows.pageInfo?.hasNextPage ? last?.cursor || null : null }
}

// One page of the follow list, newest first, asked straight from this worker with the browser's twitch login.
// { people, cursor } or { fail: what twitch said ('' = nothing), why? } or { noLogin: true } (twitch answered,
// and knows no login behind the token). why, when no answer came at all: 'slow' (the timeout cut it) or
// 'offline' (it never reached twitch).
async function twitchFollowsDirect(token, cursor) {
  try {
    const resp = await fetchWithTimeout(
      'https://gql.twitch.tv/gql',
      {
        method: 'POST',
        credentials: 'omit',
        headers: {
          'Content-Type': 'application/json',
          'Client-Id': TWITCH_WEB_CLIENT_ID,
          Authorization: `OAuth ${token}`,
        },
        body: JSON.stringify({
          query: TWITCH_FOLLOWS_QUERY,
          variables: { limit: TWITCH_FOLLOW_PAGE, cursor, order: 'DESC' },
        }),
      },
      10000,
    )
    let body = null
    try {
      body = await resp.json()
    } catch {}
    if (!resp.ok) return { fail: twitchSaid(body) || `http ${resp.status}` }
    const got = twitchFollowsFrom(body)
    if (got) return got
    if (body?.data && body.data.currentUser === null && !body.errors) return { noLogin: true }
    return { fail: twitchSaid(body) }
  } catch (e) {
    console.warn('[heatsync] twitch follows page failed:', e?.message)
    return { fail: '', why: e?.name === 'AbortError' ? 'slow' : 'offline' }
  }
}

// The same page read inside an open twitch.tv tab, by twitch's own persisted ChannelFollows query with the
// page's own session headers and integrity (what twitch's following page sends). A refusal of the worker's
// direct read does not bind a request that comes from the page itself. why, when no tab could ask: 'no_tab'
// (none open) or 'stale_tab' (every one was opened before this extension last started, so none listens yet).
async function twitchFollowsViaTab(login, cursor) {
  if (!TWITCH_LOGIN.test(login || '')) return { fail: '' }
  const r = await relayToTwitchTab('follows_page', { login, cursor })
  if (!r?.ok) {
    const why = r?.error === 'no_twitch_tab' ? 'no_tab' : r?.error === 'stale_twitch_tab' ? 'stale_tab' : undefined
    return { fail: '', why }
  }
  return twitchFollowsFrom(r.result) || { fail: twitchSaid(r.result) }
}

// One page, by the first way that answers: straight from here, then through an open twitch tab. `st` carries
// the walk's state (once the direct read was refused it is not tried again, and its refusal is what is said
// when the tab cannot help either; when twitch gave no words and the tab only needs opening or reloading, that
// step is what is said). Answers { people, cursor } or { fail, why? } or { noLogin }.
async function twitchFollowsPage(session, cursor, st) {
  if (st.via === 'direct') {
    const got = await twitchFollowsDirect(session.token, cursor)
    if (got.people || got.noLogin) return got
    st.why = got
    st.via = 'tab'
  }
  const got = await twitchFollowsViaTab(session.username, cursor)
  if (got.people || got.fail) return got
  if ((got.why === 'no_tab' || got.why === 'stale_tab') && !st.why?.fail) return got
  return st.why || got
}

// Ask a twitch.tv tab to run one relayed op (twitch-api.js, twitch_relay_exec) and answer what it answered:
// { ok, result } or { ok: false, error }. Every twitch tab is tried (after an extension reload the older ones
// have no listener until the page is refreshed).
async function relayToTwitchTab(op, args) {
  try {
    const tabs = await browser.tabs.query({ url: '*://*.twitch.tv/*' })
    if (!tabs || tabs.length === 0) return { ok: false, error: 'no_twitch_tab' }
    const candidates = [...tabs.filter((t) => t.active), ...tabs.filter((t) => !t.active)]
    for (const tab of candidates) {
      try {
        const result = await browser.tabs.sendMessage(tab.id, { type: 'twitch_relay_exec', op, args: args || {} })
        if (result) return result
      } catch (e) {
        const msg = e?.message || ''
        if (/Could not establish connection|Receiving end does not exist/i.test(msg)) continue
        return { ok: false, error: msg }
      }
    }
    return { ok: false, error: 'stale_twitch_tab' }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}

// Which of these twitch people have a heatsync account: { keep: [{ id, username }], stopped } (stopped: the
// route said no, rate limited or down, so the rest of the list was not asked about).
async function heatsyncAmong(people) {
  const keep = []
  for (let i = 0; i < people.length; i += USERS_IDS_BATCH) {
    const chunk = people.slice(i, i + USERS_IDS_BATCH)
    let ids = null
    try {
      const resp = await fetchWithTimeout(
        `${API_URL}/api/users/ids?names=${encodeURIComponent(chunk.map((p) => p.login).join(','))}`,
        { credentials: 'omit' },
        LIVE_FETCH_TIMEOUT_MS,
      )
      if (!resp.ok) {
        resp.body?.cancel()
        return { keep, stopped: true }
      }
      ids = (await resp.json())?.ids
    } catch {
      return { keep, stopped: true }
    }
    for (const p of chunk) {
      const hit = ids?.[p.login]
      if (hit && hit.uid === p.id && !hit.paintUid) keep.push({ id: p.id, username: p.login })
    }
  }
  return { keep, stopped: false }
}

/**
 * @returns {Promise<{ok: true, added: number, have: number, full: boolean, partial: boolean, watched: number, watchFull: boolean} | {ok: false, error: 'twitch_login'|'twitch_unavailable'|'storage', reason?: string, why?: string}>}
 * reason: what twitch itself said about a refusal (lowercase, short), when it said anything. why, when it said
 * nothing: 'no_tab' | 'stale_tab' | 'slow' | 'offline' (twitchFollowsDirect, twitchFollowsViaTab)
 */
async function importTwitchFollowsToDevice() {
  const session = await readTwitchSession()
  if (!session.token) return { ok: false, error: 'twitch_login' }
  const st = { via: 'direct', why: null }
  let cursor = null
  let added = 0
  let have = 0
  let full = false
  let partial = false
  let watched = 0
  let watchFull = false
  for (let page = 0; page < TWITCH_FOLLOW_MAX_PAGES && !(full && watchFull); page++) {
    const got = await twitchFollowsPage(session, cursor, st)
    if (!got.people) {
      if (page === 0) {
        if (got.noLogin) return { ok: false, error: 'twitch_login' }
        return { ok: false, error: 'twitch_unavailable', reason: got.fail || undefined, why: got.why }
      }
      partial = true
      break
    }
    const mine = await heatsyncAmong(got.people)
    const r = await lfAddMany(browser.storage.local, mine.keep)
    if (!r) return { ok: false, error: 'storage' }
    added += r.added
    have += r.have
    full = r.full
    // the rest of the page (no heatsync account, or the check was cut short) are followed by name, for their live lines
    const onDevice = new Set((await lfRead(browser.storage.local)).map((e) => e.id))
    const byName = got.people
      .filter((p) => !onDevice.has(p.id))
      .map((p) => lfWatchEntry('twitch', p.login))
      .filter(Boolean)
    const w = await lfAddMany(browser.storage.local, byName, LF_WATCH_KEY)
    if (w) {
      watched += w.added
      watchFull = watchFull || w.full
    }
    if (mine.stopped) {
      partial = true
      break
    }
    if (!got.cursor) break
    cursor = got.cursor
  }
  return { ok: true, added, have, full, partial, watched, watchFull }
}

// signed out, a follow made in any tab updates the inline-row filter at once (and a worker waking with a
// list on the device reads it, so the first live post is not dropped)
// and the live badge follows the list: a channel followed while live is not announced (quiet)
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[LF_WATCH_KEY]) return
  if (typeof pollFollowedLive === 'function') pollFollowedLive({ quiet: true }).catch(() => {})
})
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[LF_KEY] || authToken) return
  fetchFollowedUsers().catch(() => {})
  if (typeof pollFollowedLive === 'function') pollFollowedLive({ quiet: true }).catch(() => {})
})
Promise.all([lfRead(browser.storage.local), lfRead(browser.storage.local, LF_WATCH_KEY)])
  .then(([l, w]) => {
    if (!l.length && !w.length) return
    fetchFollowedUsers().catch(() => {})
    if (typeof pollFollowedLive === 'function') pollFollowedLive().catch(() => {})
  })
  .catch(() => {})

// The cockpit's "import follows" with no heatsync account: every channel the browser's twitch login follows,
// newest first (the same read as importTwitchFollowsToDevice, kept whole instead of filtered to heatsync
// accounts). { channels: [{ login }], truncated } or { error: 'twitch_login' | 'twitch_unavailable' }.
async function twitchFollowedFromSession() {
  const session = await readTwitchSession()
  if (!session.token) return { error: 'twitch_login' }
  const st = { via: 'direct', why: null }
  const channels = []
  let cursor = null
  for (let page = 0; page < TWITCH_FOLLOW_MAX_PAGES; page++) {
    const got = await twitchFollowsPage(session, cursor, st)
    if (!got.people) {
      if (page === 0) return { error: got.noLogin ? 'twitch_login' : 'twitch_unavailable' }
      return { channels, truncated: true }
    }
    for (const p of got.people) channels.push({ login: p.login })
    if (!got.cursor) return { channels, truncated: false }
    cursor = got.cursor
  }
  return { channels, truncated: true }
}

// Fetch followed users
async function fetchFollowedUsers() {
  try {
    const authToken = await getAuthCookie()
    if (!authToken) {
      // signed out the follows live on this browser: the inline [OP]/[RE] rows filter on their names
      followedUsers = (await lfRead(browser.storage.local)).map((e) => e.username).filter(Boolean)
      broadcastToTabs({ type: 'followed_users_updated', users: followedUsers })
      return
    }
    await mergeLocalFollows(authToken)

    const response = await fetchWithTimeout(`${API_URL}/api/user/following`, {
      headers: {
        Authorization: `Bearer ${authToken}`,
      },
    })

    if (!response.ok) {
      response.body?.cancel()
      // 401 means the session is gone — clear. Anything else is transient
      // (5xx, ratelimit): keep the previous list, stale beats empty.
      if (response.status === 401) followedUsers = []
      return
    }

    const data = await response.json()
    followedUsers = (data.following || []).map((f) => f.username)
    log(' Followed users loaded:', followedUsers.length)
    broadcastToTabs({ type: 'followed_users_updated', users: followedUsers })
    // Refresh live status immediately so the badge populates without waiting
    // for the next 1-min alarm tick.
    if (typeof pollFollowedLive === 'function') pollFollowedLive().catch(() => {})
  } catch (error) {
    // Transient failure (network, timeout): keep the previous list.
    console.error('[heatsync] fetchFollowedUsers failed:', error.message || error)
  }
}

// =============================================================================
// LIVE-FOLLOWED CREATOR TRACKING — cross-platform live status awareness.
// Polls every minute, fires desktop notifications on off→on transitions, drives
// the extension badge count. Works for Twitch, Kick and YouTube at once.
// =============================================================================
const LIVE_STATE_KEY = 'hs_live_status_state'
const LIVE_NOTIFY_THROTTLE_MS = 30 * 60 * 1000 // 30 min between notifications for same creator
const LIVE_FETCH_TIMEOUT_MS = 8000
let _liveFollowedCount = 0
let _liveStatusInitialized = false
// keyed per leg (`platform:name`); peers: leg -> its card's legs
let _liveStatusState = { lastSeenLive: {}, lastNotifiedAt: {}, peers: {} }
const _liveNotificationUrls = new Map() // notification id → url for click handler
let _livePollInflight = false

async function loadLiveStatusState() {
  try {
    const data = await browser.storage.local.get(LIVE_STATE_KEY)
    if (data?.[LIVE_STATE_KEY]) {
      _liveStatusState = {
        lastSeenLive: data[LIVE_STATE_KEY].lastSeenLive || {},
        lastNotifiedAt: data[LIVE_STATE_KEY].lastNotifiedAt || {},
        peers: data[LIVE_STATE_KEY].peers || {},
      }
      _liveStatusInitialized = !!data[LIVE_STATE_KEY].initialized
    }
  } catch {}
}
// Eagerly hydrate at SW boot so handleFollowStreamEvent can gate on lastSeenLive
// before the first pollFollowedLive tick. Without this the WS reconnect burst
// races the poll alarm and slips through.
loadLiveStatusState().catch(() => {})

async function saveLiveStatusState() {
  _liveStatusInitialized = true
  try {
    await browser.storage.local.set({
      [LIVE_STATE_KEY]: { ..._liveStatusState, initialized: true },
    })
  } catch {}
}

// Cached snapshot of currently-live followed streams (for badge tooltip + popup
// + future "next channel" suggestion). Refreshed on every poll cycle.
let _liveFollowedSnapshot = [] // [{username, platform, viewers, displayName, profileImageUrl, key, profile}]

const LIVE_PLATFORMS = ['twitch', 'kick', 'youtube']

// A card's live legs as `platform:name`: primary first (its biggest leg, which
// changes hands), then platformUsernames and secondaryLegs. One card = one person.
function liveLegKeys(card) {
  const keys = []
  const add = (platform, name) => {
    const p = String(platform || '').toLowerCase()
    if (!LIVE_PLATFORMS.includes(p) || typeof name !== 'string' || !name || name.length > 100) return
    const k = `${p}:${name.toLowerCase()}`
    if (!keys.includes(k) && keys.length < 8) keys.push(k)
  }
  add(card?.platform, card?.username)
  const named = card?.platformUsernames
  if (named && typeof named === 'object') for (const p of LIVE_PLATFORMS) add(p, named[p])
  if (Array.isArray(card?.secondaryLegs)) for (const l of card.secondaryLegs.slice(0, 8)) add(l?.platform, l?.username)
  return keys
}

// Keys for the same person: the same name on every platform (the server merges
// those) plus the legs of its last-polled card (a streamer whose two handles differ).
function samePersonKeys(key, peers) {
  const name = key.slice(key.indexOf(':') + 1)
  const out = new Set([key])
  for (const p of LIVE_PLATFORMS) out.add(`${p}:${name}`)
  const legs = peers?.[key]
  if (Array.isArray(legs)) for (const k of legs) if (typeof k === 'string') out.add(k)
  return [...out]
}

// One poll's go-lives, per card: news only if none of its legs was live last
// poll or announced inside the throttle (a new leg or a primary flip is not).
function liveTransitions(cards, state, now, firstPoll) {
  const transitions = []
  const seen = new Set()
  const peers = {}
  for (const s of cards) {
    const username = String(s?.username || '').toLowerCase()
    const platform = String(s?.platform || '').toLowerCase()
    const legs = liveLegKeys(s)
    if (legs[0] !== `${platform}:${username}`) continue
    const wasLive = legs.some((k) => state.lastSeenLive[k])
    const person = [...new Set(legs.flatMap((k) => samePersonKeys(k, state.peers)))]
    const recent = person.some((k) => now - (state.lastNotifiedAt[k] || 0) <= LIVE_NOTIFY_THROTTLE_MS)
    for (const k of legs) {
      seen.add(k)
      state.lastSeenLive[k] = true
      peers[k] = legs
    }
    if (firstPoll || wasLive || recent) continue
    for (const k of person) state.lastNotifiedAt[k] = now
    transitions.push({ username, platform, stream: s })
  }
  state.peers = peers
  return { transitions, seen }
}

// A pushed go-live: is its person live elsewhere already, does it notify.
function pushedGoLive(liveKey, state, now) {
  const person = samePersonKeys(liveKey, state.peers)
  const peerLive = person.some((k) => k !== liveKey && state.lastSeenLive[k])
  const recent = person.some((k) => now - (state.lastNotifiedAt[k] || 0) <= LIVE_NOTIFY_THROTTLE_MS)
  // the channel of the leg that is live already (`platform:name`): where its row is, whatever the handles
  const peer = person.find((k) => k !== liveKey && state.lastSeenLive[k]) || ''
  return { person, peerLive, peer: peer.slice(peer.indexOf(':') + 1), notify: !peerLive && !recent }
}

// The account's live follows: ONE call to /api/live/following replaces the per-user /api/profile loop.
// null = the call failed (keep what is shown); [] = nobody live (or the server said no).
async function fetchAccountLiveStreams(authToken) {
  try {
    const resp = await fetchWithTimeout(
      `${API_URL}/api/live/following`,
      { headers: { Authorization: `Bearer ${authToken}` } },
      LIVE_FETCH_TIMEOUT_MS,
    )
    if (!resp.ok) {
      resp.body?.cancel()
      return []
    }
    const body = await resp.json()
    const streams = body?.streams || body?.data?.streams || []
    return Array.isArray(streams) ? streams : []
  } catch (e) {
    console.warn('[heatsync] /api/live/following failed:', e?.message)
    return null
  }
}

// What the public live-status route takes per platform per call (server getLiveStatusBatch)
const LIVE_STATUS_BATCH = 20

// Which channel on which platform a device follow is: a twitch id is all digits and its username is the
// login; a kick_<n> id names a kick channel by its slug (the username, `_` written `-`); a youtube id has
// no public live check. null = nothing to ask about.
function deviceFollowChannel(e) {
  const name = String(e?.username || '').toLowerCase()
  // a channel followed by name only (lfWatchEntry): its id says the platform, no heatsync account behind it
  const w = /^w-(twitch|kick)-/.exec(String(e?.id))
  if (w) {
    const okName = w[1] === 'twitch' ? /^[a-z0-9_]{1,25}$/.test(name) : /^[a-z0-9_-]{1,25}$/.test(name)
    return okName && String(e.id) === `w-${w[1]}-${name}` ? { platform: w[1], name, display: name } : null
  }
  if (/^\d+$/.test(e?.id) && /^[a-z0-9_]{1,25}$/.test(name)) return { platform: 'twitch', name, display: e.username }
  const slug = name.replace(/_/g, '-')
  if (/^kick_\d+$/.test(e?.id) && /^[a-z0-9_-]{1,25}$/.test(slug))
    return { platform: 'kick', name: slug, display: e.username }
  return null
}

// Signed out: who among the follows kept on this device is live, from the public /api/platform/live-status
// (no login). Shaped like the account's cards, with only what that route knows (no viewers, no title).
// null = a call failed, so what is shown stays; the route answers [] for an upstream failure it cannot tell
// from "offline", which the 30-minute re-notify throttle absorbs.
async function fetchDeviceLiveStreams(follows) {
  const chans = follows.map(deviceFollowChannel).filter(Boolean)
  const byPlat = { twitch: new Map(), kick: new Map() }
  for (const c of chans) byPlat[c.platform].set(c.name, c.display)
  const streams = []
  const tw = [...byPlat.twitch.keys()]
  const kk = [...byPlat.kick.keys()]
  for (let i = 0; i < Math.max(tw.length, kk.length); i += LIVE_STATUS_BATCH) {
    const t = tw.slice(i, i + LIVE_STATUS_BATCH)
    const k = kk.slice(i, i + LIVE_STATUS_BATCH)
    const q = []
    if (t.length) q.push(`channels=${encodeURIComponent(t.join(','))}`)
    if (k.length) q.push(`kick_channels=${encodeURIComponent(k.join(','))}`)
    let body = null
    try {
      const resp = await fetchWithTimeout(
        `${API_URL}/api/platform/live-status?${q.join('&')}`,
        {},
        LIVE_FETCH_TIMEOUT_MS,
      )
      if (!resp.ok) {
        resp.body?.cancel()
        return null
      }
      body = await resp.json()
    } catch (e) {
      console.warn('[heatsync] /api/platform/live-status failed:', e?.message)
      return null
    }
    for (const [list, platform, games] of [
      [body?.live, 'twitch', body?.games],
      [body?.kickLive, 'kick', body?.kickGames],
    ]) {
      if (!Array.isArray(list)) continue
      for (const n of list) {
        const name = String(n || '').toLowerCase()
        // a newer server names the game each is playing; an older one names none (a missing game is never a switch)
        const game = typeof games?.[name] === 'string' ? games[name].slice(0, 200) : ''
        if (byPlat[platform].has(name))
          streams.push({ username: name, platform, displayName: byPlat[platform].get(name), game, fromDevice: true })
      }
    }
  }
  return streams
}

/** the category a live-list card names, empty when it names none (an older server tells the device list no game) */
function streamGameOf(stream) {
  return String(stream?.game || stream?.gameName || stream?.game_name || stream?.category || '')
}

// quiet: adopt who is live now without announcing anyone (the device list just changed: following a
// channel that is already live, or importing fifty, is not news)
async function pollFollowedLive({ quiet = false } = {}) {
  if (_livePollInflight) return
  _livePollInflight = true
  try {
    const authToken = await getAuthCookie()
    // signed out the follows live on this device (lib/local-follows.js); none = nothing to watch. the channels
    // followed by name only are read either way: a login never takes their lines away
    const watch = await lfRead(browser.storage.local, LF_WATCH_KEY)
    const device = authToken ? null : [...(await lfRead(browser.storage.local)), ...watch]
    if (device && !device.some(deviceFollowChannel)) {
      _liveFollowedCount = 0
      _liveFollowedSnapshot = []
      recomputeBadge()
      updateLiveBadgeTooltip()
      return
    }

    if (!_liveStatusInitialized) await loadLiveStatusState()
    const wasFirstPoll = !_liveStatusInitialized || quiet

    let streams = device ? await fetchDeviceLiveStreams(device) : await fetchAccountLiveStreams(authToken)
    if (!streams) return
    if (!device && watch.some(deviceFollowChannel)) {
      // signed in: the account's rows, and the name-only channels beside them (a channel the account has keeps its row)
      const extra = await fetchDeviceLiveStreams(watch)
      // half a list reads as channels going offline: the whole poll waits for the next
      if (!extra) return
      const have = new Set(streams.flatMap(liveLegKeys))
      streams = [...streams, ...extra.filter((s) => !have.has(`${s.platform}:${s.username}`))]
    }
    const { transitions, seen } = liveTransitions(streams, _liveStatusState, Date.now(), wasFirstPoll)
    const snapshot = []
    // the game each live follow was on at the last answer: a frame the server never sent (kick tells followers of a
    // switch only from a webhook it holds for the channel) is still heard from the list, as the terminal and the
    // desktop app hear it
    const games = new Map(_liveFollowedSnapshot.map((e) => [e.key, streamGameOf(e.stream)]))

    for (const s of streams) {
      const username = String(s?.username || '').toLowerCase()
      const platform = String(s?.platform || '').toLowerCase()
      if (!username || !platform) continue
      const key = `${platform}:${username}`
      const viewers = Number(s.viewerCount || s.viewer_count || 0) || 0
      snapshot.push({
        username,
        platform,
        viewers,
        displayName: s.heatsyncDisplayName || s.displayName || s.display_name || username,
        profileImageUrl: s.profileImageUrl || s.profile_image_url || '',
        key,
        stream: s,
      })
    }

    // Anything in lastSeenLive but not in current snapshot: stream ended or
    // the user was unfollowed. Delete the entry so the map stays bounded by
    // currently-live followed users instead of growing across all ever-followed
    // accounts. Off-transition is implicit (no longer in lastSeenLive == not live).
    for (const k of Object.keys(_liveStatusState.lastSeenLive)) {
      if (seen.has(k)) continue
      delete _liveStatusState.lastSeenLive[k]
      endGoLiveBroadcast(k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)).catch(() => {})
    }
    // Prune lastNotifiedAt entries older than throttle window so memory doesn't grow
    const cutoff = Date.now() - LIVE_NOTIFY_THROTTLE_MS
    for (const k of Object.keys(_liveStatusState.lastNotifiedAt)) {
      if ((_liveStatusState.lastNotifiedAt[k] || 0) < cutoff) {
        delete _liveStatusState.lastNotifiedAt[k]
      }
    }

    await saveLiveStatusState()

    // Dedupe live count by username (a creator on twitch+kick = 1 person live)
    const uniqueLiveUsers = new Set(snapshot.map((s) => s.username))
    _liveFollowedCount = uniqueLiveUsers.size
    _liveFollowedSnapshot = snapshot.sort((a, b) => b.viewers - a.viewers)

    recomputeBadge()
    updateLiveBadgeTooltip()
    broadcastToTabs({ type: 'live_followed_updated', snapshot: _liveFollowedSnapshot })

    // The poll is the only way a Kick or YouTube go-live is ever seen (the
    // server pushes Twitch only), so it owes the same inline "went live" line
    // the Twitch push gives — not just a desktop toast.
    for (const t of transitions) announceWentLive(t.username, t.platform, t.stream)
    // a channel live at both answers on another game is a switch; the first answer, a quiet one and a card that names
    // no game (an older server tells the device list none) never are. handleFollowStreamEvent keeps it to one row when the server's frame came too
    if (!wasFirstPoll)
      for (const e of snapshot) {
        const was = games.get(e.key)
        const game = streamGameOf(e.stream)
        if (was && game && was !== game) announceSwitched(e.username, e.platform, e.stream, was)
      }

    // the one gate at delivery: only the channels it lets through get a toast
    const toasts = []
    for (const t of transitions) if (await claimGoLiveToast(t.platform, t.username, 'online')) toasts.push(t)
    if (toasts.length >= 3) fireLiveCoalescedNotification(toasts)
    else for (const t of toasts) fireLiveNotificationFromStream(t.stream, t.username, t.platform)
  } catch (e) {
    console.warn('[heatsync] pollFollowedLive failed:', e?.message || e)
  } finally {
    _livePollInflight = false
  }
}

// A stream frame's streamer id and chat colour, bounded: the page validates the
// shape per platform (streamEventUserId), this only keeps a hostile frame from
// stashing a huge string in the cache that rides every broadcast.
function streamFrameWho(m) {
  const id = m?.userId
  const color = m?.color
  return {
    userId: (typeof id === 'string' || typeof id === 'number') && String(id).length <= 40 ? String(id) : '',
    color: typeof color === 'string' && color.length <= 32 ? color : '',
  }
}

// An inline chat line for a go-live the poll found, shaped like the Twitch
// push's follow_stream_event so the page handles both the same way. `fresh`:
// this is a vetted off->on transition (the cold-start and throttle gates ran).
function announceWentLive(username, platform, stream) {
  const who = streamFrameWho(stream)
  const game = streamGameOf(stream)
  const title = String(stream?.title || '')
  if (!cachedFollowHistory) cachedFollowHistory = []
  cachedFollowHistory.push({
    type: 'follow:stream:online',
    platform,
    channel: username,
    game,
    title,
    prevGame: '',
    prevTitle: '',
    color: who.color,
    userId: who.userId,
    time: Date.now(),
  })
  if (cachedFollowHistory.length > 200) cachedFollowHistory.splice(0, cachedFollowHistory.length - 200)
  broadcastToTabs({
    type: 'follow_stream_event',
    eventType: 'stream:online',
    platform,
    channel: username,
    game,
    title,
    prevGame: '',
    prevTitle: '',
    color: who.color,
    userId: who.userId,
    fresh: true,
  })
}

// A "switched to" row for a switch the poll found: the server's follow:stream:update frame, made here, so it takes the
// frame's own path (the 60s dedup, the history, the page's filters and its one row per game).
function announceSwitched(username, platform, stream, prevGame) {
  handleFollowStreamEvent({
    type: 'follow:stream:update',
    platform,
    channel: username,
    game: streamGameOf(stream),
    title: String(stream?.title || ''),
    prevGame,
    prevTitle: '',
    userId: stream?.userId,
    color: stream?.color,
  })
}

// Add or update one entry in the live-followed snapshot (badge count + popup
// list). Keyed by platform:username so a creator on twitch+kick keeps two
// rows, matching pollFollowedLive's semantics.
function upsertLiveSnapshotEntry(entry) {
  const key = `${entry.platform}:${entry.username}`
  const full = { ...entry, key }
  const idx = _liveFollowedSnapshot.findIndex((s) => s.key === key)
  if (idx >= 0) _liveFollowedSnapshot[idx] = { ..._liveFollowedSnapshot[idx], ...full }
  else _liveFollowedSnapshot.push(full)
  _liveFollowedSnapshot.sort((a, b) => b.viewers - a.viewers)
  _liveFollowedCount = new Set(_liveFollowedSnapshot.map((s) => s.username)).size
}

function removeLiveSnapshotEntry(platform, username) {
  const key = `${platform}:${username}`
  const before = _liveFollowedSnapshot.length
  _liveFollowedSnapshot = _liveFollowedSnapshot.filter((s) => s.key !== key)
  if (_liveFollowedSnapshot.length !== before) {
    _liveFollowedCount = new Set(_liveFollowedSnapshot.map((s) => s.username)).size
  }
}

// Handle a WS follow:stream:* event: 60s in-mem dedup + persistent lastSeenLive
// gate, then cache + broadcast. This is the FAST PATH for Twitch and Kick (the
// platforms the server pushes stream events for) — it drives the
// same badge/snapshot/notification pipeline pollFollowedLive does, so the
// 2-min poll alarm only needs to be a reconcile backstop. The in-mem dedup
// is cleared on SW eviction, so we additionally suppress online events for
// channels we already knew were live (persisted via lastSeenLive). Genuine
// off→on transitions still pass (lastSeenLive cleared on offline / poll absence).
function handleFollowStreamEvent(msg) {
  const now = Date.now()
  const dedupKey = `${msg.platform || ''}:${msg.channel}:${msg.type.replace('follow:', '')}:${msg.game || ''}`
  if (wsStreamEventDedup.has(dedupKey) && now - wsStreamEventDedup.get(dedupKey) < 60000) return
  wsStreamEventDedup.set(dedupKey, now)
  if (wsStreamEventDedup.size > 100) {
    for (const [k, t] of wsStreamEventDedup) {
      if (now - t > 60000) wsStreamEventDedup.delete(k)
    }
  }

  const who = streamFrameWho(msg)
  const platform = String(msg.platform || '').toLowerCase()
  const channel = String(msg.channel || '').toLowerCase()
  const liveKey = `${platform}:${channel}`
  // a simulcast's second leg: no notification; its page line joins the first leg's row (multichat join-row.js)
  let peerName = ''
  if (msg.type === 'follow:stream:online') {
    if (_liveStatusState.lastSeenLive?.[liveKey]) return
    if (!_liveStatusState.lastSeenLive) _liveStatusState.lastSeenLive = {}
    if (!_liveStatusState.lastNotifiedAt) _liveStatusState.lastNotifiedAt = {}
    const push = pushedGoLive(liveKey, _liveStatusState, now)
    peerName = push.peer
    _liveStatusState.lastSeenLive[liveKey] = true
    saveLiveStatusState().catch(() => {})

    upsertLiveSnapshotEntry({
      username: channel,
      platform,
      viewers: 0,
      displayName: channel,
      profileImageUrl: '',
    })
    recomputeBadge()
    updateLiveBadgeTooltip()
    broadcastToTabs({ type: 'live_followed_updated', snapshot: _liveFollowedSnapshot })

    // Same 30-min re-notify throttle pollFollowedLive uses. Skip entirely
    // before persisted state has loaded (cold SW boot) — otherwise a burst
    // of "already live" pushes on first connect would fire a notification
    // storm for everything, same guard as pollFollowedLive's wasFirstPoll.
    if (_liveStatusInitialized && push.notify) {
      for (const k of push.person) _liveStatusState.lastNotifiedAt[k] = now
      claimGoLiveToast(platform, channel, 'online')
        .then((ok) =>
          ok
            ? fireLiveNotificationFromStream({ title: msg.title || '', game: msg.game || '' }, channel, platform)
            : null,
        )
        .catch(() => {})
    }
  } else if (msg.type === 'follow:stream:offline') {
    if (_liveStatusState.lastSeenLive?.[liveKey]) {
      delete _liveStatusState.lastSeenLive[liveKey]
      saveLiveStatusState().catch(() => {})
    }
    endGoLiveBroadcast(platform, channel).catch(() => {})
    removeLiveSnapshotEntry(platform, channel)
    recomputeBadge()
    updateLiveBadgeTooltip()
    broadcastToTabs({ type: 'live_followed_updated', snapshot: _liveFollowedSnapshot })
  }

  if (!cachedFollowHistory) cachedFollowHistory = []
  cachedFollowHistory.push({
    type: msg.type,
    platform: msg.platform,
    channel: msg.channel,
    game: msg.game || '',
    title: msg.title || '',
    prevGame: msg.prevGame || '',
    prevTitle: msg.prevTitle || '',
    color: who.color,
    userId: who.userId,
    time: now,
  })
  if (cachedFollowHistory.length > 200) cachedFollowHistory.splice(0, cachedFollowHistory.length - 200)
  broadcastToTabs({
    type: 'follow_stream_event',
    eventType: msg.type.replace('follow:', ''),
    platform: msg.platform,
    channel: msg.channel,
    game: msg.game || '',
    title: msg.title || '',
    prevGame: msg.prevGame || '',
    prevTitle: msg.prevTitle || '',
    color: who.color,
    userId: who.userId,
    // An online event only gets this far when lastSeenLive did not already
    // know the channel (the early return above): a real off->on transition.
    // The page cannot work that out itself — the snapshot broadcast just above
    // already put the channel in its live set. A second platform's go-live is one too:
    // `peer` names the leg already live, so the page adds this platform's mark to that row
    fresh: msg.type === 'follow:stream:online',
    peer: peerName,
  })
}

// One-shot catch-up sent by the server right after WS authenticate: the
// cross-platform live-following state (Twitch + Kick + YouTube) that existed
// before this connection, read from the same 30s Redis cache /api/live/following
// uses. Union-merge ONLY — never removes/marks-offline anything, so a cold
// cache (server sends nothing) or a partial cache can't wrongly wipe out state
// we already knew from a previous session. Removals still flow through explicit
// follow:stream:offline pushes (Twitch) and the 2-min poll backstop (all
// platforms). Never fires notifications — this is catch-up, not a transition.
function handleFollowLiveSnapshot(msg) {
  const streams = Array.isArray(msg.streams) ? msg.streams : []
  if (streams.length === 0) return
  if (!_liveStatusState.lastSeenLive) _liveStatusState.lastSeenLive = {}
  let changed = false
  for (const s of streams) {
    const username = String(s?.username || '').toLowerCase()
    const platform = String(s?.platform || '').toLowerCase()
    if (!username || !platform) continue
    const legs = liveLegKeys(s)
    for (const key of legs) {
      if (!_liveStatusState.peers) _liveStatusState.peers = {}
      _liveStatusState.peers[key] = legs
      if (!_liveStatusState.lastSeenLive[key]) {
        _liveStatusState.lastSeenLive[key] = true
        changed = true
      }
    }
    upsertLiveSnapshotEntry({
      username,
      platform,
      viewers: Number(s.viewerCount || s.viewer_count || 0) || 0,
      displayName: s.heatsyncDisplayName || s.displayName || s.display_name || username,
      profileImageUrl: s.profileImageUrl || s.profile_image_url || '',
      stream: s,
    })
  }
  if (changed) saveLiveStatusState().catch(() => {})
  recomputeBadge()
  updateLiveBadgeTooltip()
  broadcastToTabs({ type: 'live_followed_updated', snapshot: _liveFollowedSnapshot })
}

// Set browser action title (icon hover tooltip) — top live followed names.
function updateLiveBadgeTooltip() {
  if (!badgeApi) return
  const live = _liveFollowedSnapshot || []
  if (live.length === 0) {
    badgeApi.setTitle?.({ title: 'heatsync' })?.catch?.(() => {})
    return
  }
  const top = live
    .slice(0, 5)
    .map((s) => s.displayName || s.username)
    .join(', ')
  const more = live.length > 5 ? bgT('bg_more', [live.length - 5]) : ''
  const title = bgT('bg_badge_tip', [live.length, top + more])
  try {
    badgeApi.setTitle({ title })
  } catch {}
}

async function fireLiveNotificationFromStream(stream, username, platform) {
  if (!browser.notifications?.create) return
  const display = stream.heatsyncDisplayName || stream.displayName || stream.display_name || username
  const platName =
    platform === 'twitch' ? 'Twitch' : platform === 'kick' ? 'Kick' : platform === 'youtube' ? 'YouTube' : platform
  const slug =
    platform === 'twitch'
      ? stream.twitch_username || username
      : platform === 'kick'
        ? stream.kick_username || username
        : stream.youtube_username || stream.youtube_channel_id || username
  const url = channelPageUrl(platform, slug, true)
  if (!url) return

  const id = `hs-live-${platform}-${username}-${Date.now()}`
  _liveNotificationUrls.set(id, url)
  if (_liveNotificationUrls.size > 50) {
    const oldest = _liveNotificationUrls.keys().next().value
    _liveNotificationUrls.delete(oldest)
  }
  // Streamer pfp > heatsync logo: the notification is about a specific person,
  // showing their face/avatar is the recognizable signal ("oh, shroud is up").
  // Falls back to the extension icon if no pfp resolved (rare — resolveIdentity
  // usually fills this in; coldest cold-starts may lack it).
  let pfp =
    stream.profileImageUrl ||
    stream.profile_image_url ||
    stream.heatsyncAvatar ||
    stream.avatarUrl || // youtube rows of /api/live/following carry the channel avatar here
    stream.avatar_url ||
    stream.avatar ||
    ''
  // /api/live/following may not carry a pfp — resolve it directly so the toast
  // still shows a face instead of the logo.
  if (!pfp) pfp = await resolveAvatarUrl(username, platform)
  const iconUrl = (await toNotifIconDataUrl(pfp)) || browser.runtime.getURL('icon-128.png')
  try {
    browser.notifications.create(id, {
      type: 'basic',
      iconUrl,
      title: bgT('bg_live_title', [display]),
      // no viewer count: a stream that just started always reads ~20, which says nothing
      message: platName,
      contextMessage: 'heatsync',
      priority: 1,
    })
  } catch (e) {
    console.warn('[heatsync] fireLiveNotification failed:', e?.message)
  }
}

async function fireLiveCoalescedNotification(transitions) {
  if (!browser.notifications?.create) return
  const names = transitions.map((t) => {
    const s = t.stream
    return s.heatsyncDisplayName || s.displayName || s.display_name || t.username
  })
  const uniqNames = [...new Set(names)]
  const head = uniqNames.slice(0, 3).join(', ')
  const more = uniqNames.length > 3 ? bgT('bg_more', [uniqNames.length - 3]) : ''
  const id = `hs-live-batch-${Date.now()}`
  _liveNotificationUrls.set(id, `${API_URL}/?tab=following`)
  if (_liveNotificationUrls.size > 50) {
    const oldest = _liveNotificationUrls.keys().next().value
    _liveNotificationUrls.delete(oldest)
  }
  // Lead with the top streamer's pfp (matches the first name in the list) —
  // a face reads faster than the logo. Falls back to the icon if unresolved.
  const lead = transitions[0]?.stream || {}
  let pfp =
    lead.profileImageUrl || lead.profile_image_url || lead.heatsyncAvatar || lead.avatar_url || lead.avatar || ''
  if (!pfp) pfp = await resolveAvatarUrl(transitions[0]?.username, transitions[0]?.platform)
  const iconUrl = (await toNotifIconDataUrl(pfp)) || browser.runtime.getURL('icon-128.png')
  try {
    browser.notifications.create(id, {
      type: 'basic',
      iconUrl,
      title: bgT('bg_batch_title', [uniqNames.length]),
      message: `${head}${more}`,
      contextMessage: 'heatsync',
      priority: 1,
    })
  } catch (e) {
    console.warn('[heatsync] fireLiveCoalescedNotification failed:', e?.message)
  }
}

// OS notifications outlive the SW — a click can wake a fresh SW whose
// _liveNotificationUrls map is empty. The id encodes the target
// (hs-live-${platform}-${username}-${ts}), so rebuild the URL from it.
function _liveNotificationUrlFromId(id) {
  if (id.startsWith('hs-live-batch-')) return `${API_URL}/?tab=following`
  const m = /^hs-live-(twitch|kick|youtube)-(.+)-\d+$/.exec(id)
  if (!m) return null
  return channelPageUrl(m[1], m[2], true)
}

// The streamer's own page — where their live + chat (and multichat) are.
// Slugs come off the wire, so anything that isn't a plain handle is refused.
// live=true (a went-live click) lands a youtube channel on its /live stream —
// the channel home would leave the viewer hunting for the stream.
function channelPageUrl(platform, slug, live = false) {
  const v = String(slug || '').trim()
  if (!/^[\w.-]{1,100}$/.test(v)) return null
  if (platform === 'twitch') return `https://www.twitch.tv/${v}`
  if (platform === 'kick') return `https://kick.com/${v}`
  if (platform === 'youtube')
    return `https://www.youtube.com/${v.startsWith('UC') ? `channel/${v}` : `@${v}`}${live ? '/live' : ''}`
  return null
}

// Which channel a page belongs to, so a second click finds the first tab.
// twitch popout/moderator/embed chat counts as that channel's chat.
function channelPageKey(url) {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^(www|m)\./, '')
    if (host === 'heatsync.org') return `${host}${u.pathname}${u.search}`
    const seg = u.pathname.split('/').filter(Boolean)
    if (host === 'twitch.tv' && ['popout', 'moderator', 'embed'].includes(seg[0])) seg.shift()
    if (host === 'youtube.com' && seg[0] === 'channel') seg.shift()
    if (!seg[0] || !['twitch.tv', 'kick.com', 'youtube.com'].includes(host)) return null
    return `${host}/${seg[0].toLowerCase()}`
  } catch {
    return null
  }
}

// Focus a tab already on that channel (or heatsync page), else open one.
// host_permissions let tabs.query read these urls — no "tabs" permission.
async function focusOrOpenTab(url) {
  const key = channelPageKey(url)
  if (key) {
    try {
      const tabs = await browser.tabs.query({
        url: ['https://*.twitch.tv/*', 'https://kick.com/*', 'https://www.youtube.com/*', 'https://heatsync.org/*'],
      })
      const hit = tabs.find((t) => channelPageKey(t.url) === key)
      if (hit) {
        await browser.tabs.update(hit.id, { active: true })
        await browser.windows?.update(hit.windowId, { focused: true })
        return
      }
    } catch {}
  }
  await browser.tabs.create({ url }).catch(() => {})
}

if (browser.notifications?.onClicked) {
  browser.notifications.onClicked.addListener((id) => {
    const url = _liveNotificationUrls.get(id) || _liveNotificationUrlFromId(id)
    if (url) {
      focusOrOpenTab(url)
      _liveNotificationUrls.delete(id)
      try {
        browser.notifications.clear(id)
      } catch {}
    }
  })
}
