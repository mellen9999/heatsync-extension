// Social - feed, notifications, activity, heatsync API

// module scope resets on re-injection, so a fresh instance re-registers
// after the old one's teardown; window-scope survives takeover and leaves
// handlers dead until hard refresh
const _onceGuardsSocial = {}

let _autoYtVideoId = null // videoId for this tab's __live_yt_auto__ subscription (cross-tab filter)

// The heatsync-feed half of listenForSocialEvents' dispatch — the events the
// `feed` subsystem actually owns. Kept as a set so the gate is one lookup and
// a new feed event has one obvious place to be declared.
const _FEED_EVENTS = new Set([
  'new-message',
  'message-edited',
  'message-deleted',
  'message-updated',
  'heat-updated',
  'message_moderated',
  'reaction:added',
  'reaction:removed',
  'vote:updated',
  'vote:mine',
])

// heat:updated → every cached copy of the post. Only numbers are adopted (a
// string would reach the renderer's innerHTML-adjacent heat formatting).
function feedApplyHeat(d) {
  const heat = Number(d?.newHeat)
  if (!Number.isFinite(heat)) return false
  const copies = feedCachedCopies(d.messageId)
  for (const m of copies) {
    m.heat = heat
    const max = Number(d.newMaxHeat)
    if (Number.isFinite(max)) m.max_heat = max
  }
  return copies.length > 0
}

// heat can move many times a second on a hot post: one repaint per beat
let _feedHeatTimer = null
function feedHeatRepaintSoon() {
  if (_feedHeatTimer) return
  _feedHeatTimer = cleanup.setPageTimeout(() => {
    _feedHeatTimer = null
    if (currentTab === 'feed') renderFeed()
  }, 500)
}

// Every cached object for a post id. The open thread and the feed list hold
// separate copies of the same post, so a vote landed on one is invisible to
// the other until it refetches.
function feedCachedCopies(id) {
  if (!id) return []
  const out = []
  if (activeThread?.op?.base36_id === id) out.push(activeThread.op)
  for (const r of activeThread?.replies || []) if (r.base36_id === id) out.push(r)
  for (const m of feedMessages) if (m.base36_id === id) out.push(m)
  return out
}

// The one place a youtube stream gets subscribed. Eight call sites across four
// modules sent this message raw and only three of them checked the switch, so
// turning youtube chat off still opened a relay subscription for every saved
// channel and pulled its emote set — proven live, not read from the source.
// A gate every caller must remember is not a gate; this chokepoint also makes a saved slot (a bare handle) a url.
//
// `emoteChannel` is the bucket the channel's 7TV/BTTV youtube emotes load
// under. Omit it where the caller never fetched them.
const _ytHistoryAsked = new Set()
/** the frame handler below, once the panel listens: what a status the page worked out itself goes through */
let ytLocalFrame = null
/**
 * The browser's own read of a channel's /live page, told as the status frame the relay would send. The relay
 * asks youtube from a datacenter, behind its own pace (one ask a leg, a few at once, then one every 13s), and
 * its "not live" can come 10s late; this browser has already fetched the page. Only a first answer: a leg the
 * relay has spoken for keeps its word, and a page that may be an upcoming broadcast waits for the relay, which
 * says `upcoming`.
 * @param {string} channelId
 * @param {{ ok?: boolean, isLive?: boolean, upcoming?: boolean } | null | undefined} r the background's read
 */
function ytLocalNotLive(channelId, r) {
  if (!r?.ok || r.isLive || r.upcoming || !channelId || channelId === 'global') return
  if (ytLegStatus.has(channelId)) return
  ytLocalFrame?.({ type: 'youtube_status', channelId, status: 'not-live', videoId: '' })
}
function ytSubscribe(channelId, slot, emoteChannel) {
  const url = ytSlotUrl(slot)
  if (!url || gateAtBoot('chat-youtube') === false) return false
  const emit = (u) => {
    try {
      browser.runtime.sendMessage({ type: 'youtube_ws_subscribe', url: u, channelId }).catch(() => {})
    } catch (_) {}
  }
  emit(url)
  hsYtOriginRoom(channelId, url)
  if (emoteChannel) {
    const msg = { type: 'join_channel', platform: 'youtube', channel: emoteChannel, channelId: url }
    if (channelId !== '__live_yt_auto__' || hostPlatform !== 'yt') msg.book = false // only yt's own page books the tab
    safeSendMessage(msg)
  }
  // Asking for a stream's chat IS joining it: the tab reads "connecting…" until this settles, and a
  // youtube-only tab has no twitch/kick join to settle it.
  trackJoin(channelId === '__live_yt_auto__' ? 'live' : ytTabOf(channelId), Promise.resolve())
  // A premiere has no server feed to backfill from: its rows live in YouTube's own chat frame, which
  // may have read them before this overlay was listening. Ask it to play them again.
  try {
    const pageVid = new URLSearchParams(location.search).get('v')
    if (pageVid && String(url).includes(pageVid) && !_ytHistoryAsked.has(pageVid)) {
      _ytHistoryAsked.add(pageVid) // once per video: the watchdog re-subscribes on a timer
      safeSendMessage({ type: 'youtube_history_request' })
    }
  } catch (_) {}
  // Channel-shaped URLs (/channel/UC…/live, /@handle/live) need a live
  // videoId lookup the SERVER can no longer do: youtube serves datacenter
  // IPs a stale non-live page (observed 2026-08-23), so its resolver
  // dead-ends and the subscribe above silently no-ops. The BG fetches the
  // page from this browser's residential IP — when it finds a live video,
  // re-emit with the concrete watch URL (the server keys pollers by
  // videoId, so the unresolvable first emit is harmless). Every subscribe
  // path — boot, soft-nav rearm, silence-watchdog rejoin, override apply —
  // funnels through this chokepoint, and the watchdog's periodic
  // re-subscribe makes it self-healing: a streamer who goes live
  // mid-session is picked up on the next rejoin pass.
  if (/\/(channel\/|@|c\/|user\/)[^/]+\/live\/?$/i.test(url || '')) {
    try {
      chrome.runtime
        .sendMessage({ type: 'yt_resolve_live_video', url })
        .then((r) => {
          if (r?.ok && !r.isLive) return ytLocalNotLive(channelId, r)
          if (!r?.ok || !r.isLive || !r.videoId) return
          // Open the __live_yt_auto__ videoId gate NOW — the youtube:status
          // 'connected' echo is missed whenever the server poller already
          // exists for a busy stream (fires per-poller-start), which left
          // the gate shut and every [Y] message rejected. We resolved this
          // id ourselves; it is exactly as authoritative as the echo.
          if (channelId === '__live_yt_auto__' && !_autoYtVideoId) _autoYtVideoId = r.videoId
          emit(`https://www.youtube.com/watch?v=${r.videoId}`)
        })
        .catch(() => {})
    } catch (_) {}
  }
  return true
}

// Re-arm the __live_yt_auto__ binding for the current URL channel: drop the
// previous channel's subscription/buffer/watchdog state, then re-subscribe
// from getLivePlatformNames(). Shared by twitch/kick soft SPA nav — the yt
// host has its own path in spa-nav.js (autoYtSubscribeForPage).
function rearmLiveYtAuto() {
  // Capture videoId/url BEFORE nulling — the BG needs at least one of them
  // to send the server-side youtube:unsubscribe (channelId alone only
  // cleans local storage and leaves the old stream's poller running).
  const prevVid = _autoYtVideoId
  const prevUrl = ytSubscribedUrls.get('__live_yt_auto__')
  chrome.runtime
    .sendMessage({
      type: 'youtube_ws_unsubscribe',
      channelId: '__live_yt_auto__',
      videoId: prevVid || '',
      url: prevUrl || '',
    })
    .catch(() => {})
  clearYtPace('__live_yt_auto__')
  channelYtMessages.delete('__live_yt_auto__')
  ytChanLastSeen.delete('__live_yt_auto__')
  ytChanRejoinAttempts.delete('__live_yt_auto__')
  ytSubscribedUrls.delete('__live_yt_auto__')
  _autoYtVideoId = null
  if (gateAtBoot('chat-youtube') === false) return
  const names = getLivePlatformNames()
  autoResolveLiveIdentity()
  if (!names.youtube) return
  ytSubscribedUrls.set('__live_yt_auto__', names.youtube)
  ytChanLastSeen.set('__live_yt_auto__', Date.now())
  // Emote bucket is the bare url-channel name, so a linked channel's emotes
  // merge into one bucket (mirrors init's sibling send).
  const urlCh = getCurrentChannel()?.toLowerCase()
  ytSubscribe('__live_yt_auto__', names.youtube, urlCh || '')
}

// Zero-config cross-platform. Twitch/kick merge by same-name, but a
// simulcaster whose handles DIVERGE (one name on twitch, another on kick) is
// invisible to that guess — heatsync's identity record knows the verified
// pair, so the resolved counterpart replaces the guess (below an explicit
// override). Youtube has no safe
// name guess (a fabricated @handle resolves to whoever owns it — see the
// yt-handle-bleed rule in getLivePlatformNames), so the link has to come
// from heatsync's identity record. When no explicit override exists,
// resolve the channel's linked youtube automatically: a fresh install
// landing in a simulcaster's chat gets [Y] flowing with zero setup, same
// as [T]/[K]. Explicit overrides always win — this only runs when
// getLivePlatformNames().youtube is empty and re-checks after the async
// hop. resolveIdentity brings its own cache + inflight dedupe; the
// negative cache here stops re-asking for channels with no link on every
// soft nav.
const _autoYtNegative = new Map() // urlCh -> ts of last definitive "no link"
const AUTO_YT_NEGATIVE_TTL_MS = 10 * 60 * 1000

// Swap the same-name guess for the verified handle on the other platform:
// part the guessed channel, join the real one, keep the live tab's names in
// step (getLivePlatformNames reads liveIdentityMap). An explicit override for
// that platform always wins. Runs after an async hop, so the page channel is
// re-checked first.
function applyLiveIdentityCounterpart(urlCh, ri) {
  const next = liveIdentityCounterpart(hostPlatform, urlCh, ri)
  const prev = liveIdentityMap[urlCh] || { twitch: '', kick: '' }
  if (prev.twitch === next.twitch && prev.kick === next.kick) return
  liveIdentityMap[urlCh] = next
  if (getCurrentChannel()?.toLowerCase() !== urlCh) return
  const overrides = livePlatformMap[urlCh] || {}
  if (!overrides.kick && (next.kick || prev.kick)) {
    try {
      kickChat?.part?.(next.kick ? urlCh : prev.kick)
      kickChat?.join?.(next.kick || urlCh)
    } catch (_) {}
  }
  if (!overrides.twitch && (next.twitch || prev.twitch)) {
    try {
      irc?.part?.(next.twitch ? urlCh : prev.twitch)
      irc?.join?.(next.twitch || urlCh)
    } catch (_) {}
  }
  try {
    renderMessages(currentTab)
  } catch (_) {}
}

async function autoResolveLiveIdentity() {
  if (typeof hostPlatform !== 'undefined' && hostPlatform === 'yt') return // already on youtube
  const urlCh = getCurrentChannel()?.toLowerCase()
  if (!urlCh || typeof resolveIdentity !== 'function') return
  const neg = _autoYtNegative.get(urlCh)
  if (neg && Date.now() - neg < AUTO_YT_NEGATIVE_TTL_MS) return
  let ri = null
  try {
    ri = await resolveIdentity(urlCh, { platform: hostPlatform === 'kick' ? 'kick' : 'twitch' })
  } catch (_) {
    return
  }
  applyLiveIdentityCounterpart(urlCh, ri)
  if (gateAtBoot('chat-youtube') === false) return
  const p = ri?.ok ? ri.profile : null
  const handle = p?.youtube_username ? String(p.youtube_username).replace(/^@/, '') : ''
  // channel id first — immutable, and the /channel/<UC…>/live form can't be
  // squatted the way a handle can
  const url = p?.youtube_channel_id
    ? `https://www.youtube.com/channel/${encodeURIComponent(p.youtube_channel_id)}/live`
    : handle
      ? `https://www.youtube.com/@${encodeURIComponent(handle)}/live`
      : ''
  if (!url) {
    // only a definitive answer (profile with no link, or a 404) gets
    // negative-cached — transient failures stay retryable
    if (p || ri?.notFound) {
      _autoYtNegative.set(urlCh, Date.now())
      // heatsync has no youtube link for this channel — the browser can read
      // the streamer's published socials (twitch integrity-walls that query
      // for the server's DC IP), so report what the channel itself publishes
      if (hostPlatform === 'twitch') maybeCrowdReportSocials(urlCh)
    }
    return
  }
  // Async-hop guards: still the same channel, still no explicit override,
  // and nothing else armed the slot meanwhile.
  if (getCurrentChannel()?.toLowerCase() !== urlCh) return
  if (getLivePlatformNames().youtube) return
  if (ytSubscribedUrls.get('__live_yt_auto__')) return
  ytSubscribedUrls.set('__live_yt_auto__', url)
  ytChanLastSeen.set('__live_yt_auto__', Date.now())
  ytSubscribe('__live_yt_auto__', url, urlCh)
  try {
    renderMessages(currentTab)
  } catch (_) {}
}

// Crowd identity capture. When heatsync has no youtube link for the current
// twitch channel, read the channel's OWN published socials via GQL (browser
// IPs pass twitch's integrity check; the server's DC IP does not) and report
// any youtube link to the server, which verifies the youtube side (about-page
// backlink to twitch.tv/<login>) plus a multi-user quorum before it ever
// persists — a single report is a vote, never a fact. Requires a heatsync
// session (anonymous votes would make the quorum meaningless), and stamps a
// per-channel throttle even on "no link found" so soft-navs don't re-run the
// GQL query every visit.
const CROWD_REPORT_TTL_MS = 7 * 24 * 60 * 60 * 1000
const CROWD_REPORT_MAP_MAX = 200
async function maybeCrowdReportSocials(urlCh) {
  try {
    if (!hsAuthToken) return
    if (typeof twitchGql !== 'function') return
    const store = await api.storage.local.get('hs_crowd_reported')
    const map = store?.hs_crowd_reported || {}
    const last = map[urlCh]
    if (last && Date.now() - last < CROWD_REPORT_TTL_MS) return
    const safe = String(urlCh).toLowerCase()
    if (!/^[a-z0-9_]{2,25}$/.test(safe)) return
    let socials = null
    try {
      const data = await twitchGql(`{ user(login: "${safe}") { channel { socialMedias { name title url } } } }`)
      socials = data?.data?.user?.channel?.socialMedias
    } catch (_) {
      return // transient (bridge asleep, network) — retry on a later visit
    }
    if (!Array.isArray(socials)) return
    const ytLinks = socials.filter((s) => {
      const raw = String(s?.url || '')
      if (!raw) return false
      try {
        const h = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.replace(/^(www|m)\./, '')
        return h === 'youtube.com' || h === 'youtu.be'
      } catch (_) {
        return false
      }
    })
    // simulcasters often publish a main channel AND a dedicated live channel
    // (kaicenat: "youtube" + "Youtube Live") — the live one is the chat we
    // want, so a live-titled link beats position
    const yt = ytLinks.find((s) => /\blive\b/i.test(`${s?.title || ''} ${s?.name || ''}`)) || ytLinks[0]
    // definitive answer either way — stamp the throttle before the report so
    // a flaky POST can't turn one channel into a per-nav GQL hammer
    // the lookup took a while: fold in what other tabs stamped meanwhile
    Object.assign(map, (await api.storage.local.get('hs_crowd_reported'))?.hs_crowd_reported, { [safe]: Date.now() })
    const keys = Object.keys(map)
    if (keys.length > CROWD_REPORT_MAP_MAX) {
      keys
        .sort((a, b) => map[a] - map[b])
        .slice(0, keys.length - CROWD_REPORT_MAP_MAX)
        .forEach((k) => {
          delete map[k]
        })
    }
    await api.storage.local.set({ hs_crowd_reported: map })
    if (!yt) return
    apiFetch('/api/identity/crowd-report', {
      method: 'POST',
      body: { twitch: safe, youtube: String(yt.url).slice(0, 200) },
    })
  } catch (_) {
    // best-effort background capture — never let it surface
  }
}

// YT POLL SMOOTHING: server polls YouTube every ~5s and dispatches the whole
// batch back-to-back over WS. Without smoothing, 10 msgs land in one rAF
// frame and the chat flashes them all at once. We drip them per-channel using
// the REAL inter-message timestamp deltas (msg.time from YouTube), so two
// msgs posted 1.8s apart show up 1.8s apart visually — natural human pacing.
// Floor and cap keep things perceptible without dragging.
const YT_PACE_MIN_MS = 60 // floor — never emit faster than this
const YT_PACE_MAX_MS = 400 // cap — never delay a single msg longer than this
const YT_PACE_BURST_MAX = 1500 // total projected backlog cap; overflow flushes synchronously
const _ytPaceQueue = new Map() // channelId → ytMsg[] (in real-time order)
const _ytPaceTimer = new Map() // channelId → timer handle
// a youtube line this old is history, not a sign the channel is on air now
const YT_LIVE_ROW_FRESH_MS = 120000
/**
 * Does this youtube line say its channel is live now? Not a replayed one: the background replays its buffer (old
 * lines, `replay`) to every surface that subscribes, and that lit a youtube-only tab of a channel that ended days ago
 * until the server's next not-live answer. Not one older than YT_LIVE_ROW_FRESH_MS either. A line with no time of
 * its own is taken as now.
 */
function ytRowSaysLive(msg, now) {
  if (!msg || msg.replay) return false
  const t = Number(msg.time)
  return !t || now - t < YT_LIVE_ROW_FRESH_MS
}

const _ytPaceLastEmit = new Map() // channelId → { time: ms, msgTime: real msg.time }

// Drop all pacer state for a channel. MUST be called on every unsubscribe/
// teardown path — a pending drain timer would otherwise resurrect the deleted
// buffer and bleed the old stream's queued msgs into the re-armed channel.
function clearYtPace(channelId) {
  const t = _ytPaceTimer.get(channelId)
  if (t !== undefined) cleanup.clearTimeout(t)
  _ytPaceTimer.delete(channelId)
  _ytPaceQueue.delete(channelId)
  _ytPaceLastEmit.delete(channelId)
}

// Heat ladder — the site's VT320 ramp (client/config/colors.js): white plain →
// white bold (10+) → yellow (50+) → yellow bold (250+) → red bold (1000+) →
// outlined red + blink (5000+, the only tier that blinks). Hue steps, never
// fades; no glow, no shadow.
function heatLadder(heat) {
  if (heat >= 5000) return { color: 'var(--hs-red)', box: true, bold: true, blink: true }
  if (heat >= 1000) return { color: 'var(--hs-red)', bold: true }
  if (heat >= 250) return { color: 'var(--hs-yellow)', bold: true }
  if (heat >= 50) return { color: 'var(--hs-yellow)', bold: false }
  if (heat >= 10) return { color: 'var(--hs-fg)', bold: true }
  return { color: 'var(--hs-fg)', bold: false }
}

function formatHeat(heat) {
  if (heat >= 1000) {
    const k = heat / 1000
    const f = k.toFixed(1)
    return f.endsWith('.0') ? `${f.slice(0, -2)}k` : `${f}k`
  }
  return String(heat)
}

// inline style for a heat numeral: tier hue/weight/reverse, optional size scale
function heatLadderStyle(heat, size) {
  const t = heatLadder(heat)
  let style = `color:${t.color};font-weight:${t.bold ? 700 : 400};`
  if (t.box) style += `outline:1px solid ${t.color};outline-offset:1px;`
  if (t.blink) style += 'animation:hs-blink 1s steps(1) infinite;'
  if (size) style += `font-size:${size}px;line-height:1;`
  return style
}

function getHeatNumberStyle(heat, isReply) {
  let fontSize
  if (isReply) {
    if (heat > 500) fontSize = 20
    else if (heat > 100) fontSize = 18
    else if (heat > 50) fontSize = 16
    else if (heat > 10) fontSize = 14
    else fontSize = 12
  } else {
    if (heat > 500) fontSize = 32
    else if (heat > 100) fontSize = 26
    else if (heat > 50) fontSize = 22
    else if (heat > 10) fontSize = 18
    else fontSize = 14
  }
  return heatLadderStyle(heat, fontSize)
}

// Row border: width thickens with the tier, hue comes from the ladder.
function getHeatDisplay(heat) {
  if (!heat || heat <= 0) return null
  const t = heatLadder(heat)
  const border = t.color
  const borderWidth = heat >= 500 ? 4 : heat >= 100 ? 3 : 2
  const suffix = heat >= 10 ? '°' : ''
  return { suffix, border, borderWidth, bg: '' }
}

// Feed & notifications state
let feedMessages = []
let feedLoaded = false
let feedLoading = false
let feedPage = 1
let feedCursor = null // signed out: where the next page of the followed authors starts
// Rows on screen: a fresh feed paints one screenful, the rest of the buffer is built when
// the reader scrolls to it (a channel-less page opens on the feed and nobody asked for 30 posts)
const FEED_FIRST_PAINT = 8
const FEED_REVEAL_STEP = 12
let feedRendered = 0
let feedHasMore = true
let feedLastFetch = 0 // Timestamp of last feed fetch
// The people the follows feed is about, by lowercase name: the background's list (signed in heatsync's follows,
// signed out this browser's). The socket hands every new post on the site to every panel (feed:new, for the
// chat's [OP] rows), and a live post used to join the follows list whoever wrote it: strangers on top of a
// follows-only feed. null until the background answers: nothing live joins before then.
let feedFollowedNames = null
function setFeedFollowedNames(users) {
  feedFollowedNames = new Set(
    (Array.isArray(users) ? users : []).map((u) => String(u || '').toLowerCase()).filter(Boolean),
  )
}
/** What a live [OP] does to the follows feed: 'add' it on top, or 'skip' it (someone you don't follow). */
function feedLiveOpAction(f) {
  const name = String(f?.username || '').toLowerCase()
  return name && feedFollowedNames?.has(name) ? 'add' : 'skip'
}
const FEED_STALE_MS = 120000 // 2 minutes

// Feed scroll state — handler ref for teardown only, infinite-scroll trigger
let _feedVirtualScrollHandler = null
let _feedFillObserver = null // asks for more rows when the pane grows taller than the rows built

// Stream events injected inline into per-channel buffers (no dedicated tab)
const activityEvents = []
// Dedupe index mirroring activityEvents' `.text` values — every mutation of
// activityEvents happens through pushActivityEvent, so this never drifts.
// Was a `.some()` linear scan (up to 500 compares per event); a busy multi-
// channel session can push dozens of events per minute.
const _activityEventTexts = new Set()
const ACTIVITY_EVENTS_MAX = 500
function pushActivityEvent(evt) {
  if (_activityEventTexts.has(evt.text)) return
  activityEvents.push(evt)
  _activityEventTexts.add(evt.text)
  if (activityEvents.length > ACTIVITY_EVENTS_MAX) {
    const dropped = activityEvents.splice(0, activityEvents.length - ACTIVITY_EVENTS_MAX)
    for (const d of dropped) _activityEventTexts.delete(d.text)
  }
}
let activeThread = null // { id, op, replies[] } — when set, feed shows thread view
// Tab to return to when the thread's back button is hit. Captured at open time
// from the tab the user was on BEFORE the forced switchTab('feed') (channel tabs
// open threads via that switch). null → return to the feed. Consumed once by the
// back handler in main.js. A dedicated slot (not prevTab, which settings clobbers).
let threadReturnTab = null
let replyState = null // { msgId, user, channel } when replying to a message
let quoteState = null // { permalink, user, text, channel, platform } when quoting a live row into a new thread
let hsAuthToken = null // Heatsync auth state (loaded from storage)
let hsCurrentUsername = null // Heatsync username (loaded from storage user_info)
let hsCurrentUserId = null // Heatsync account id (same source) — tells my own live frames from others'
// Batch keys the signed-in HS account resolves as (server-computed, from
// /api/auth/me via user_info). null = unknown (old server / logged out) —
// consumers must fail open. [] = account has no resolvable platform identity.
let hsSenderKeys = null

// Load + watch heatsync username for own-post detection (edit/delete UI)
async function loadHsUsername() {
  try {
    const data = await api.storage.local.get('user_info')
    const ui = data?.user_info
    hsCurrentUsername = ui?.username?.toLowerCase() || null
    hsCurrentUserId = ui?.id ? String(ui.id) : null
    hsSenderKeys = Array.isArray(ui?.sender_keys) ? ui.sender_keys : null
    // Cross-platform mention aliases: any name across Twitch/Kick/YT counts as
    // a mention of the user, even if the chat is on a different platform.
    // ui.username (heatsync core name) is always included so bare-name mentions
    // resolve even when getCurrentUsername() returns null (e.g. logged-out Kick
    // tab) and no platform aliases are configured.
    setMentionAliases(ui)
    // Your own paint/tenure/colour jump the cosmetics queue and your picked
    // colour seeds now — otherwise your name waits behind the whole channel.
    primeSelfHsCosmetics(ui)
  } catch (_) {
    hsCurrentUsername = null
    hsCurrentUserId = null
    hsSenderKeys = null
  }
}
function isOwnFeedPost(m) {
  // a post made with no account is this browser's when it holds the post's owner ticket (post-tickets.js)
  if (hsPostTicket(m?.base36_id)) return true
  return !!(hsCurrentUsername && m?.username && m.username.toLowerCase() === hsCurrentUsername)
}

const EDIT_WINDOW_MS = 10 * 60 * 1000 // 10 min — server enforces

// Inline edit UI for own feed posts
function showFeedEditUI(div, msg) {
  if (div.querySelector('.hs-feed-edit-form')) return
  const body = div.querySelector('.hs-feed-body')
  if (!body) return
  const original = msg.content || ''
  const form = document.createElement('div')
  form.className = 'hs-feed-edit-form'
  form.style.cssText = 'display:flex;gap:4px;align-items:flex-start;margin-top:4px;'
  const ta = document.createElement('textarea')
  ta.value = original
  ta.maxLength = 500
  ta.rows = 2
  ta.style.cssText =
    'flex:1;background:var(--hs-bg);color:var(--hs-fg);border:1px solid var(--hs-fg);padding:4px;font-family:inherit;font-size:13px;resize:vertical;'
  const saveBtn = document.createElement('button')
  saveBtn.textContent = t('mc_mr_save')
  saveBtn.style.cssText =
    'background:var(--hs-fg);color:var(--hs-bg);border:none;padding:4px 8px;font-family:inherit;font-size:13px;cursor:pointer;'
  const cancelBtn = document.createElement('button')
  cancelBtn.textContent = t('mc_mr_cancel')
  cancelBtn.style.cssText =
    'background:var(--hs-bg);color:var(--hs-fg);border:1px solid var(--hs-fg);padding:4px 8px;font-family:inherit;font-size:13px;cursor:pointer;'
  const errEl = document.createElement('div')
  errEl.style.cssText = 'font-size:13px;color:var(--hs-danger);margin-top:2px;'
  form.append(ta, saveBtn, cancelBtn)
  body.style.display = 'none'
  body.parentNode.insertBefore(form, body.nextSibling)
  body.parentNode.insertBefore(errEl, form.nextSibling)
  ta.focus()
  ta.select()

  const close = () => {
    body.style.display = ''
    form.remove()
    errEl.remove()
  }
  cancelBtn.addEventListener('click', close)
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      saveBtn.click()
    }
  })
  saveBtn.addEventListener('click', async () => {
    const newContent = ta.value.trim()
    if (!newContent) {
      errEl.textContent = t('mc_social_edit_empty')
      return
    }
    if (newContent === original) {
      close()
      return
    }
    saveBtn.disabled = true
    saveBtn.textContent = t('mc_social_saving')
    errEl.textContent = ''
    // a post made with no account is edited with its owner ticket, not a login
    const ticket = hsPostTicket(msg.base36_id)
    const resp = await apiFetch(ownPostPath(msg.base36_id, ticket), {
      method: 'PATCH',
      body: { content: newContent },
      ...(ticket ? { auth: false, ownerTicket: ticket } : {}),
    })
    if (resp?.ok && resp.data?.success) {
      msg.content = resp.data.message?.content || newContent
      msg.edited_at = resp.data.message?.edited_at
      msg.edit_count = resp.data.message?.edit_count
      close()
      // Re-render entire feed to pick up sanitized content + emote refs
      renderFeed()
    } else {
      errEl.textContent =
        ticket && resp?.status === 403
          ? t('mc_post_device_key')
          : resp?.data?.error || resp?.error || t('mc_social_edit_failed')
      saveBtn.disabled = false
      saveBtn.textContent = t('mc_mr_save')
    }
  })
}

// a post's own route: the owner-ticket one for a post made with no account, else the account's
function ownPostPath(id, ticket) {
  return ticket ? `/api/anon-posts/${encodeURIComponent(id)}` : `/api/messages/${encodeURIComponent(id)}`
}

async function deleteFeedPost(msg) {
  if (!confirm(t('mc_social_confirm_delete'))) return
  const ticket = hsPostTicket(msg.base36_id)
  const resp = await apiFetch(ownPostPath(msg.base36_id, ticket), {
    method: 'DELETE',
    ...(ticket ? { auth: false, ownerTicket: ticket } : {}),
  })
  // already gone (410) or taken back: nothing left to hold the key for
  if (ticket && (resp?.ok || resp?.status === 410)) hsPostTicketDrop(msg.base36_id)
  if (resp?.ok) {
    const div = document.querySelector(`.hs-feed-msg[data-msg-id="${CSS.escape(msg.base36_id)}"]`)
    if (div) div.remove()
    const idx = feedMessages.findIndex((m) => m.base36_id === msg.base36_id)
    if (idx >= 0) feedMessages.splice(idx, 1)
    return
  }
  // Delete was the one mutation in this file with no failure branch: an expired
  // session / 403 / 500 left the post sitting there and said nothing, so the
  // user assumed the click missed and clicked again. apiFetch never throws (it
  // returns {ok:false}), so a .catch() here would be dead code — check the flag.
  showToast(
    ticket && resp?.status === 403
      ? t('mc_post_device_key')
      : resp?.data?.error || resp?.error || t('mc_feed_delete_failed'),
    'error',
  )
}

// ============================================
// SOCIAL TABS (FEED & NOTIFICATIONS)
// ============================================

// API proxy — routes through background.js to bypass CORS + attach auth
async function apiFetch(path, opts = {}) {
  // Route through safeSendMessage, NOT a bare runtime.sendMessage. An MV3 service
  // worker that has gone to sleep rejects with "Receiving end does not exist" —
  // that's RECOVERABLE (the message itself wakes it), and safeSendMessage retries
  // on a [100,500,2000]ms ladder for exactly this. The old bare call collapsed
  // every rejection into 'context invalidated', so the first user action after a
  // BG restart silently no-op'd, and callers reported a transient wake as a
  // terminal failure — that's what made /dm say "heatsync user not found" when
  // the SW was merely restarting. ~40 call sites (follow, whispers, emotes,
  // seen-state, chat-logs, profile-card) inherit the retry from here.
  // safeSendMessage never throws; it returns {ok:false,error} instead.
  const resp = await safeSendMessage({
    type: 'api_fetch',
    path,
    method: opts.method || 'GET',
    auth: opts.auth !== false,
    body: opts.body,
    ownerTicket: opts.ownerTicket,
  })
  // a feed post made with no account answers with the ticket that lets this browser edit and delete it later
  if (path === '/api/messages' && opts.method === 'POST') await hsPostTicketFromAnswer(resp)
  return resp || { ok: false, error: 'no response' }
}

// Load heatsync auth state from storage
async function loadHsAuth() {
  try {
    const data = await api.storage.local.get(['auth_token_encrypted', 'auth_token'])
    hsAuthToken = hsAuthRead(data)
    log('Heatsync auth:', hsAuthToken ? 'logged in' : 'anonymous')
  } catch (_) {
    hsAuthToken = false
  }
  hsLocalFollowsInit()
  hsPostTicketsInit()
  if (hsAuthToken) hsMergeDeviceData()
  feWarm()
  wdSync()
  if (typeof _refreshKickHostSession === 'function') _refreshKickHostSession()
  if (typeof updateInputPlaceholder === 'function') updateInputPlaceholder()
  loadHsUsername()

  // Watch for auth changes (login/logout on heatsync.org)
  if (!_onceGuardsSocial.authWatcher) {
    _onceGuardsSocial.authWatcher = true
    cleanup.addListener(api.storage.onChanged, (changes, area) => {
      if (area !== 'local') return
      if (changes.user_info) {
        const ui = changes.user_info.newValue
        hsCurrentUsername = ui?.username?.toLowerCase() || null
        hsSenderKeys = Array.isArray(ui?.sender_keys) ? ui.sender_keys : null
        setMentionAliases(ui)
        primeSelfHsCosmetics(ui)
      }
      if (changes.auth_token_encrypted || changes.auth_token) {
        const wasAuthed = hsAuthToken
        hsAuthToken = hsAuthAfter(changes)
        if (wasAuthed !== hsAuthToken) {
          log('Auth state changed:', hsAuthToken ? 'logged in' : 'logged out')
          hsAuthSideChanged() // what was held for the other side (tag follows, a group-list read owed) goes
          if (typeof _refreshKickHostSession === 'function') _refreshKickHostSession()
          if (typeof updateInputPlaceholder === 'function') updateInputPlaceholder()
          // On login, replay the whispers that failed with auth errors (no manual retry of each)
          if (!wasAuthed && hsAuthToken && typeof retryAuthFailedWhispers === 'function') {
            retryAuthFailedWhispers()
          }
          if (!wasAuthed && hsAuthToken) hsMergeDeviceData()
          feForget()
          feWarm()
          // Reset feed/discover/pinned data on auth change so the next
          // tab open re-fetches with new auth.
          feedLoaded = false
          feedMessages = []
          feedBookmarks.clear()
          discoverList.reset()
          pinnedList.reset()
          if (currentTab === 'feed') {
            renderMessages(currentTab)
          }
          // Auth-bound: re-seed seen-state from the server for the new
          // identity (or fall back to local-only on logout).
          loadSeenState()
        }
      }
    })
  }
}

// Replay (backfill) handler — ordered-insert into the buffer, coalesce
// render across the burst with a microtask debounce. A replay row has no
// `ord` (see ordOf in src/lib/utils.js), so fairMerge/mergeSortedRuns sort
// it on its real `time` — each replay msg lands at its true chronological
// position; we just need ONE final render after the burst settles. Tab
// indicator only updates if user isn't viewing this tab.
const _replayRenderPending = new Set() // tabIds awaiting coalesced render
// Sidecar dedup index. O(1) lookup vs the previous O(n) buf.some() scan over
// up to 1550 entries per replay msg — replay bursts at reconnect can be huge.
const _replayDedupKeys = new Map() // channelId -> Set<dupKey>
// Id sidecar alongside the content keys. commitPacedYtMsg no longer rewrites
// a live msg's `time` (only its display-order `ord`), so the content key a
// later replay computes from the same real timestamp now matches — but the
// id index stays as the faster, exact-match-first check, and as the backstop
// for the id-less-row edge case the content key alone can't cover reliably.
// Platform ids are stable across both sources (the server serves message_id
// since c81d5cd0).
const _replayDedupIds = new Map() // channelId -> Set<platform msg id>
// Cap distinct channels tracked. Both maps are keyed by channelId and rebuild
// lazily from the live buffer on next ingest (see the `if (!dedup)` / `if (!ids)`
// blocks below), so evicting a cold channel's sidecar is loss-free — it just
// re-derives if that channel ever replays again. Without this the two maps grow
// one permanent entry per YouTube channel ever seen in a long multistream session.
const _YT_DEDUP_CHANNEL_CAP = 64
function _trimYtDedup() {
  while (_replayDedupKeys.size > _YT_DEDUP_CHANNEL_CAP) {
    const oldest = _replayDedupKeys.keys().next().value
    _replayDedupKeys.delete(oldest)
    _replayDedupIds.delete(oldest)
  }
  while (_replayDedupIds.size > _YT_DEDUP_CHANNEL_CAP) {
    const oldest = _replayDedupIds.keys().next().value
    _replayDedupIds.delete(oldest)
    _replayDedupKeys.delete(oldest)
  }
}
function _ytDupKey(m) {
  return `${m.user}|${(m.text || '').slice(0, 50)}|${Math.floor((m.time || 0) / 1000)}`
}
function _ytDedupIds(targetChannelId, buf) {
  let ids = _replayDedupIds.get(targetChannelId)
  if (!ids) {
    ids = new Set()
    for (const m of buf) if (m.id) ids.add(String(m.id))
    _replayDedupIds.set(targetChannelId, ids)
    _trimYtDedup()
  }
  return ids
}
function ingestReplayYtMsg(targetChannelId, ytMsg) {
  if (!channelYtMessages.has(targetChannelId)) channelYtMessages.set(targetChannelId, [])
  const buf = channelYtMessages.get(targetChannelId)
  let dedup = _replayDedupKeys.get(targetChannelId)
  if (!dedup) {
    dedup = new Set()
    for (const m of buf) dedup.add(_ytDupKey(m))
    _replayDedupKeys.set(targetChannelId, dedup)
    _trimYtDedup()
  }
  const ids = _ytDedupIds(targetChannelId, buf)
  if (ytMsg.id && ids.has(String(ytMsg.id))) return
  const dupKey = _ytDupKey(ytMsg)
  if (dedup.has(dupKey)) return
  dedup.add(dupKey)
  if (ytMsg.id) ids.add(String(ytMsg.id))
  // ytMsg.ord is unset here — ordOf falls back to ytMsg.time, which IS the
  // real YouTube send timestamp for a replay/backfill row (never rewritten,
  // unlike the live pacer's commit — see commitPacedYtMsg). Ordered insert
  // (not push) because backfill can legitimately land older than the buffer
  // tail (a live msg arrived first, then its own backfill window catches up).
  sortedInsert(buf, ytMsg)
  if (ytMsg.user) {
    try {
      addUsername(ytMsg.user, ytMsg)
    } catch {}
  }
  if (buf.length > MAX_BUFFER + 50) {
    // sortedInsert (here + commitPacedYtMsg, the only two writers of this
    // buffer) keeps it sorted by ord at all times, so a plain front-trim
    // keeps the newest MAX_BUFFER entries — no re-sort needed.
    buf.splice(0, buf.length - MAX_BUFFER)
    // Rebuild dedup sets from surviving entries (splice dropped some).
    dedup.clear()
    ids.clear()
    for (const m of buf) {
      dedup.add(_ytDupKey(m))
      if (m.id) ids.add(String(m.id))
    }
  }
  const tabId = targetChannelId === '__live_yt_auto__' ? 'live' : ytTabOf(targetChannelId)
  // Count before the branch — heat is about the channel, so the tab you're
  // looking at counts too, and updateTabIndicator never fires for it.
  bumpTabActivity(tabId, currentTab === tabId)
  refreshTabCounter(tabId)
  if (currentTab !== tabId) {
    updateTabIndicator(tabId)
    return
  }
  // Coalesce many replay msgs into a single renderMessages call per tab.
  if (_replayRenderPending.has(tabId)) return
  _replayRenderPending.add(tabId)
  queueMicrotask(() => {
    _replayRenderPending.delete(tabId)
    if (currentTab === tabId) renderMessages(tabId)
  })
}

// YT special-renderer events (superchat/supersticker/membership/gift purchase, jewel gift + donation)
// → the same inline "stream-event" banner Twitch's raid/hype/sub-gift/redeem
// events use: toggleable via hermesToggles, [Y]-badged, colored left-stripe.
// Rides the existing YT buffer/pacing pipeline (channelYtMessages +
// enqueueYtForPacing/ingestReplayYtMsg) rather than Twitch's irc.channels-based
// dispatch — that's what already merges correctly with paired twitch/kick chat
// on a shared tab, and is mirrored by the background. giftredemption (fires
// once PER recipient — a 20-gift purchase would be 20 banners) and giftheader
// (no event data) are intentionally excluded; they stay on the plain
// system-row path in the youtube_chat_message handler below.
function dispatchYtStreamEvent(targetChannelId, msg) {
  let user = msg.user || ''
  const systemMsg = msg.systemMsg || ''
  let toggleKey = '',
    eventClass = '',
    text = ''

  if (msg.msgType === 'superchat') {
    toggleKey = 'ytSuperchat'
    eventClass = 'event-yt-superchat'
    const comment = (msg.text || '').trim()
    text = t('mc_social_yt_superchat', [msg.amount || '']).trim() + (comment ? `: ${comment}` : '')
  } else if (msg.msgType === 'supersticker') {
    toggleKey = 'ytSupersticker'
    eventClass = 'event-yt-supersticker'
    text = t('mc_social_yt_sticker', [msg.amount || '']).trim()
  } else if (msg.msgType === 'membership') {
    if (classifyYtMembership(systemMsg) === 'milestone') {
      toggleKey = 'ytMilestone'
      eventClass = 'event-yt-milestone'
      text = systemMsg || t('mc_social_yt_milestone')
    } else {
      toggleKey = 'ytMembership'
      eventClass = 'event-yt-membership'
      text = t('mc_social_yt_member')
    }
  } else if (msg.msgType === 'giftpurchase') {
    toggleKey = 'ytGiftMemberships'
    eventClass = 'event-yt-gift'
    const count = parseYtGiftCount(systemMsg)
    text = t(count === 1 ? 'mc_social_yt_gift_one' : 'mc_social_yt_gift_n', [String(count)])
  } else if (msg.msgType === 'gift') {
    // a jewel gift or a giving donation: the server's whole line, name first (an
    // anonymous donation names "Anonymous"). Same toggle as a gifted membership.
    const said = ytGiftNotice(user, systemMsg)
    if (!said) return
    toggleKey = 'ytGiftMemberships'
    eventClass = 'event-yt-gift'
    user = said.name
    text = said.text
  } else {
    return
  }

  if (!hermesToggles?.[toggleKey]) return
  if (!user || !text) return

  // Dedup — same 60s-window Map shape the Twitch stream-event dispatchers use
  // (keyed by channel+user+text here since YT events have no msg-id to key on).
  if (!window._hsStreamEventDedup) window._hsStreamEventDedup = new Map()
  const dedup = window._hsStreamEventDedup
  const now = Date.now()
  const dedupKey = `${targetChannelId} ${user} ${text}${msg.msgType === 'gift' && msg.id ? ` ${msg.id}` : ''}`
  if (dedup.has(dedupKey) && now - dedup.get(dedupKey) < 60000) return
  dedup.set(dedupKey, now)
  if (dedup.size > 500) {
    for (const [k, t] of dedup) {
      if (now - t > 60000) dedup.delete(k)
    }
  }

  const evt = {
    type: 'stream-event',
    eventClass,
    text,
    user,
    actor: user,
    channel: targetChannelId,
    time: msg.time || now,
    platform: 'youtube',
    // feeds sanitizeColor()/COLOR_RE downstream — must stay literal hex, no var()
    color: msg.color || '#ff0000',
    scColor: msg.scColor || undefined,
  }

  if (msg.replay) {
    ingestReplayYtMsg(targetChannelId, evt)
  } else {
    enqueueYtForPacing(targetChannelId, evt)
  }
  pushActivityEvent(evt)
}

// A youtube poll or a room mode change ("Slow mode is on", "Members-only mode is on"): youtube's own words as a
// system row, like a twitch room-mode notice (the mode glyph colour, hs-mc-notice-mode). No chatter is behind it,
// so it skips the chat paths (filter rules, mentions, stats). A poll answers the poll switch.
function dispatchYtNotice(targetChannelId, msg) {
  const text = (msg.systemMsg || '').trim()
  if (!text) return
  if (msg.msgType === 'poll' && !hermesToggles?.poll) return
  if (!window._hsStreamEventDedup) window._hsStreamEventDedup = new Map()
  const dedup = window._hsStreamEventDedup
  const now = Date.now()
  const dedupKey = `${targetChannelId} ${msg.msgType} ${msg.id || text}`
  const seenAt = dedup.get(dedupKey)
  if (seenAt !== undefined && now - seenAt < 60000) return
  dedup.set(dedupKey, now)
  const row = {
    id: msg.id || undefined,
    type: 'notice',
    noticeType: msg.msgType === 'mode' ? 'mode_change' : 'poll',
    user: '',
    text: '',
    systemMsg: text,
    channel: 'youtube',
    time: msg.time || now,
    platform: 'youtube',
  }
  if (msg.replay) ingestReplayYtMsg(targetChannelId, row)
  else enqueueYtForPacing(targetChannelId, row)
}

// Buffer-insert + visible render for ONE paced (live) YT message. Critical:
// stamp ytMsg.ord AT THE MOMENT OF EMIT (not at WS arrival) — WITHOUT
// touching ytMsg.time, which stays YouTube's true send timestamp for the
// whole life of the object (set once from the wire payload). Without a fresh
// ord, every msg in a 5-sec poll batch would share the same real timestamp
// and the chrono sort would lump them adjacent, then the next twitch msg
// slots in below — visible as a YT clump at the bottom of chat.
// With per-emit ord, each YT msg's DISPLAY position naturally interleaves
// with the live twitch arrivals that happen between pacer drains, while
// `time` stays available for anything that needs the real send time
// (dedup, analytics, a future "show real timestamps" toggle).
function commitPacedYtMsg(targetChannelId, ytMsg) {
  // The shared visual clock (visualNowOrd, src/lib/utils.js) — the same one
  // twitch and kick stamp through, so all three platforms now hand out ords
  // from ONE monotonic space instead of YT keeping a private per-channel
  // clock beside them. It carries over what the private clock guaranteed:
  // anchored to Date.now(), and +1 on collision so two msgs draining in the
  // same ms can't share (user, ord, text-prefix), produce identical
  // stable message ids, and have the render-diff throw the second display away.
  ytMsg.ord = visualNowOrd()
  if (!channelYtMessages.has(targetChannelId)) channelYtMessages.set(targetChannelId, [])
  const buf = channelYtMessages.get(targetChannelId)
  // Ordered insert on `ord` (the paced-commit clock above), not `time` — see
  // ordOf/sortedInsert in src/lib/utils.js. Practically always the tail
  // (ord is monotonic per channel), but a cross-channel or replay-splice
  // race is still handled correctly instead of silently unsorting the buffer.
  sortedInsert(buf, ytMsg)
  if (ytMsg.user) {
    try {
      addUsername(ytMsg.user, ytMsg)
    } catch {}
  }
  // Keep the replay-dedup indexes aligned with the buffer so a later replay
  // msg doesn't get re-inserted as if the live one were missing. `time` was
  // never rewritten, so the content key a future replay row computes now
  // DOES match this one — the id index below still exists as a backstop.
  const dedup = _replayDedupKeys.get(targetChannelId)
  if (dedup) dedup.add(_ytDupKey(ytMsg))
  const liveIds = _replayDedupIds.get(targetChannelId)
  if (liveIds && ytMsg.id) liveIds.add(String(ytMsg.id))
  if (buf.length > MAX_BUFFER + 50) {
    // sortedInsert keeps the buffer sorted by ord at all times, so a plain
    // front-trim keeps the newest MAX_BUFFER entries — no re-sort needed.
    buf.splice(0, buf.length - MAX_BUFFER)
    if (dedup) {
      dedup.clear()
      for (const m of buf) dedup.add(_ytDupKey(m))
    }
    if (liveIds) {
      liveIds.clear()
      for (const m of buf) if (m.id) liveIds.add(String(m.id))
    }
  }
  if (typeof chatLogsLive === 'function') chatLogsLive(ytMsg)
  const tabId = targetChannelId === '__live_yt_auto__' ? 'live' : ytTabOf(targetChannelId)
  // Count before the branch — see ingestReplayYtMsg above.
  bumpTabActivity(tabId, currentTab === tabId)
  refreshTabCounter(tabId)
  if (currentTab === tabId) {
    if (!appendMessage(ytMsg, tabId)) renderMessages(tabId)
  } else {
    updateTabIndicator(tabId)
  }
}

// Compute the visual delay until the next paced msg should emit. Uses the
// real-time delta between THIS msg and the PREVIOUS emitted msg, so two
// msgs posted 1.8s apart on YouTube show up 1.8s apart in the panel.
// Clamped to [MIN, MAX] so a 30s gap doesn't stall the panel and a same-
// millisecond burst still drips perceptibly.
function paceDelayFor(channelId, nextMsg) {
  const last = _ytPaceLastEmit.get(channelId)
  if (!last?.msgTime || !nextMsg?.time) return YT_PACE_MIN_MS
  const realDelta = nextMsg.time - last.msgTime
  if (realDelta <= 0) return YT_PACE_MIN_MS
  return Math.max(YT_PACE_MIN_MS, Math.min(YT_PACE_MAX_MS, realDelta))
}

/**
 * A youtube moderation removal: specific message ids, and/or every message by
 * an author who was banned (youtube removes their backlog too).
 *
 * Marks `cleared` rather than deleting, matching twitch and kick — the row goes
 * grey and stays readable, which is what a mod needs to see. Three places have
 * to agree or the message comes back:
 *   - the channel buffer, so re-renders and tab switches keep it cleared
 *   - the pace queue, because a message deleted before it drains would
 *     otherwise arrive on screen a moment later looking untouched
 *   - the rows already rendered, patched in place like _applyModNoticeDim does
 */
function applyYtDeletion(d) {
  const ids = new Set(d.messageIds || [])
  const authors = new Set(d.authorChannelIds || [])
  if (!ids.size && !authors.size) return
  // authorChannelId is not stored bare on a buffered message — it survives as
  // the namespaced paint uid (`yt_UC…`, social.js builds it), so read it back.
  const authorOf = (m) => (m.hsPaintUid ? String(m.hsPaintUid).replace(/^yt_/, '') : '')
  // a row does not carry the channel id, so a banned author's rows are found by
  // name; a deleted message is only itself
  const users = new Set()
  const clear = (m) => {
    const banned = authors.size > 0 && authors.has(authorOf(m))
    if (banned && m.user) users.add(String(m.user).toLowerCase())
    if (m.cleared || !(banned || (m.id && ids.has(m.id)))) return
    m.cleared = true
    m.clearedReason = 'deleted'
  }
  for (const buf of channelYtMessages.values()) for (const m of buf) clear(m)
  for (const q of _ytPaceQueue.values()) for (const m of q) clear(m)
  const msgsEl = document.getElementById('hs-mc-messages')
  // a twitch row carries no platform: the same name there is someone else
  for (const row of msgsEl?.querySelectorAll('.hs-mc-msg') || []) {
    if (row.dataset.msgPlatform !== 'youtube') continue
    if (ids.has(row.dataset.msgId) || users.has((row.dataset.msgUser || '').toLowerCase()))
      markClearedRow(row, 'deleted')
  }
  refoldSimulcastRows(msgsEl)
}

// A youtube mod action heatsync took: its gray notice in the acted-on row's own
// tab, and the mod log. YouTube's moderation never echoes through a chat
// handler (youtube_delete only greys rows), so this is the only line it gets —
// twitch and kick record theirs in their handlers (modLogStore.record(msg)).
// The tab is found from the row's own message id: yt actions are message-scoped.
// Returns false when the row is no longer buffered (nothing to attach it to).
function ingestYtModNotice(notice, msgId) {
  for (const [tabId, buf] of channelYtMessages) {
    const row = buf.find((m) => m.id === msgId)
    if (!row) continue
    notice.channel = row.channel
    modLogStore.record(notice)
    commitPacedYtMsg(tabId, notice)
    // grey what youtube just removed: the message, or everything by a banned/timed-out author
    const author = row.hsPaintUid ? String(row.hsPaintUid).replace(/^yt_/, '') : ''
    if (notice.noticeType === 'delete_message_success') applyYtDeletion({ messageIds: [msgId] })
    else if (notice.noticeType !== 'unban_success' && author) applyYtDeletion({ authorChannelIds: [author] })
    return true
  }
  return false
}

// Drain ONE message from the pace queue, schedule next based on the real
// timestamp delta to the message after that.
function drainYtPaceQueue(targetChannelId) {
  _ytPaceTimer.delete(targetChannelId)
  const q = _ytPaceQueue.get(targetChannelId)
  if (!q?.length) return
  const ytMsg = q.shift()
  // ytMsg.time is YouTube's real send timestamp — commitPacedYtMsg no longer
  // rewrites it (only ytMsg.ord, the display-order clock). Used as the
  // msgTime delta basis for the next drain so paceDelayFor sees the real
  // chat cadence between consecutive msgs, not the paced commit-time clock.
  const realPostMs = ytMsg.time
  commitPacedYtMsg(targetChannelId, ytMsg)
  _ytPaceLastEmit.set(targetChannelId, { time: Date.now(), msgTime: realPostMs })
  if (q.length > 0) {
    const due = paceDelayFor(targetChannelId, q[0])
    const handle = cleanup.setTimeout(() => drainYtPaceQueue(targetChannelId), due)
    _ytPaceTimer.set(targetChannelId, handle)
  } else {
    _ytPaceQueue.delete(targetChannelId)
  }
}

// Queue a YT message for paced delivery. Idle channel (queue empty AND
// >YT_PACE_MAX_MS since last emit) → commit immediately, no artificial delay on the
// first msg of a quiet stream. Bursts get the real-delta pacing.
// Catastrophic backlogs (>YT_PACE_BURST_MAX projected at MIN cadence) flush
// overflow synchronously so msgs never feel stale.
function enqueueYtForPacing(targetChannelId, ytMsg) {
  const now = Date.now()
  const last = _ytPaceLastEmit.get(targetChannelId)
  const idleSince = last ? now - last.time : Infinity
  const queued = _ytPaceQueue.get(targetChannelId)
  // Idle channel + cooldown elapsed → emit immediately.
  if ((!queued || queued.length === 0) && idleSince >= YT_PACE_MAX_MS) {
    const realPostMs = ytMsg.time
    commitPacedYtMsg(targetChannelId, ytMsg)
    _ytPaceLastEmit.set(targetChannelId, { time: now, msgTime: realPostMs })
    return
  }
  // Queue the msg.
  if (!queued) _ytPaceQueue.set(targetChannelId, [])
  const q = _ytPaceQueue.get(targetChannelId)
  q.push(ytMsg)
  // Synchronously flush overflow if min-cadence projection exceeds burst-max.
  const minProjected = q.length * YT_PACE_MIN_MS
  if (minProjected > YT_PACE_BURST_MAX) {
    const keep = Math.ceil(YT_PACE_BURST_MAX / YT_PACE_MIN_MS)
    while (q.length > keep) commitPacedYtMsg(targetChannelId, q.shift())
  }
  // Schedule drainer if not already scheduled.
  if (!_ytPaceTimer.has(targetChannelId)) {
    const due = Math.max(paceDelayFor(targetChannelId, q[0]) - idleSince, 0)
    const handle = cleanup.setTimeout(() => drainYtPaceQueue(targetChannelId), due)
    _ytPaceTimer.set(targetChannelId, handle)
  }
}

// Listen for social events from background (new messages, notifications)
// Single youtube chat message — shared by the per-message relay ('youtube_chat_message',
// still used by youtube-content.js's same-tab native-tap copies) and each item of a
// server-relay batch ('youtube_chat_batch'). Extracted so a 20-msg poll doesn't rebuild
// this per-message; the batch loop below calls it once per item instead.
function handleYoutubeChatMsg(msg) {
  let targetChannelId = msg.channelId
  // Same-tab native-tap copies (youtube-content.js broadcasts reach this
  // overlay directly, not just background) stamp channelId with the RAW
  // 11-char videoId — they never went through background's videoId→channel
  // map. Untreated, they land in an orphan buffer nothing renders AND
  // consume an isSentEcho credit meant for the server relay copy (the
  // yt-only own-message swallow). Retarget to the owning config channel —
  // own messages then render instantly and the later server copy dies in
  // isYtDuplicate (same bucket, same innertube id). Unowned videoIds are
  // dropped BEFORE any credit/dedup state is touched.
  // The page's own video with no tab of its own IS the watching tab — a message tagged with its bare
  // videoId (a premiere's frame relay, an own echo) belongs there.
  if (
    targetChannelId &&
    targetChannelId !== '__live_yt_auto__' &&
    hostPlatform === 'yt' &&
    !config.channels.some((c) => ytTabHoldsVideo(c, targetChannelId)) && // a tab of its own for it keeps it
    targetChannelId ===
      (location.href.match(/[?&]v=([a-zA-Z0-9_-]{11})/) || location.href.match(/\/live\/([a-zA-Z0-9_-]{11})/))?.[1]
  ) {
    targetChannelId = '__live_yt_auto__'
  }
  if (
    targetChannelId &&
    targetChannelId !== '__live_yt_auto__' &&
    /^[a-zA-Z0-9_-]{11}$/.test(targetChannelId) &&
    !config.channels.some((c) => c.id === targetChannelId)
  ) {
    let mapped = null
    try {
      if (typeof youtubeLinks !== 'undefined') {
        for (const [chId, link] of youtubeLinks) {
          if (link?.videoId === targetChannelId) {
            mapped = chId
            break
          }
        }
      }
    } catch {}
    if (!mapped) {
      const byUrl = config.channels.find((c) => typeof c.youtube === 'string' && c.youtube.includes(targetChannelId))
      if (byUrl) mapped = byUrl.id
    }
    if (!mapped) return
    targetChannelId = mapped
  }
  // Filter __live_yt_auto__ messages: only accept this stream's chat
  // (prevents cross-tab leak — e.g. a stale videoId's chat bleeding in).
  // Derive the allowed videoId straight from the page URL when we're ON a
  // youtube watch/live page — that's authoritative and always available, so
  // the gate no longer depends on a status-echo or a subscribe-time var that
  // can be missed (which left it shut and the 'live' tab empty). Falls back
  // to _autoYtVideoId off-page. The videoId-match still blocks other streams.
  if (targetChannelId === '__live_yt_auto__') {
    // The background fans a youtube stream's chat out to every open tab. Only a page that asked for
    // this stream (it subscribed its own watching tab to it) takes it in: a twitch popout of a
    // channel with no youtube link never did, and must not mix another tab's premiere into its chat.
    if (!ytSubscribedUrls.get('__live_yt_auto__')) return
    const pageVid =
      (location.href.match(/[?&]v=([a-zA-Z0-9_-]{11})/) || location.href.match(/\/live\/([a-zA-Z0-9_-]{11})/))?.[1] ||
      _autoYtVideoId
    if (!pageVid) return // not on a watch page and no confirmed sub — reject
    if (msg.videoId && msg.videoId !== pageVid) return // wrong stream
    // history replayed into this slot without a stream id could be any stream an earlier page had
    // open (a past livestream's chat on the vod opened next, panel shown as if this one were live)
    if (msg.replay && !msg.videoId) return
    if (!_autoYtVideoId) _autoYtVideoId = pageVid // heal for downstream reads
  }
  // Touch the YT watchdog clock AFTER the videoId gate but before dedup —
  // dup msgs still prove the BG-server pipe is alive, but a stale stream's
  // rejected traffic must not keep the watchdog fed (it would mask a new
  // subscription that failed and never let the 180s rescue fire).
  try {
    touchYtChannel(targetChannelId)
  } catch {}
  // Event renderers (superchat/supersticker/membership/gift purchase) skip
  // the normal chat-row path entirely and go out as toggleable stream-event
  // banners instead — see dispatchYtStreamEvent for what's excluded and why.
  if (
    msg.msgType === 'superchat' ||
    msg.msgType === 'supersticker' ||
    msg.msgType === 'membership' ||
    msg.msgType === 'giftpurchase' ||
    msg.msgType === 'gift'
  ) {
    dispatchYtStreamEvent(targetChannelId, msg)
    return
  }
  if (msg.msgType === 'poll' || msg.msgType === 'mode') {
    dispatchYtNotice(targetChannelId, msg)
    return
  }

  // Dedup against message buffer + pace queue (survives WS reconnects
  // unlike 5s hash; id-exact when the server's innertube id is present)
  if (targetChannelId && isYtDuplicate(msg.user, msg.text, targetChannelId, msg.id)) return

  // Resolve a Twitch-channel name for emote lookup. YT-relayed messages
  // belong to a streamer who likely also has Twitch/Kick channel emotes
  // (BTTV/FFZ/7TV) configured under their Twitch handle. Without this
  // hint, processEmotes only sees globals + the user's heatsync inventory,
  // missing per-channel emotes for the linked streamer.
  let ytChannelHint = null
  // Channel-emote cache key when the display hint can't double as one.
  // A yt-ONLY channel's emotes are broadcast under the CONFIG id —
  // join_channel sends { channel: id } and channel_emotes_update echoes
  // it back as channelOwner — and auto-live is keyed by the BG's
  // yt_ensure_channel_emotes derivation: videoId, else @handle from the
  // page URL (channel /live pages carry no ?v=). Neither is fit to
  // display (raw video/config id), so it rides a separate emoteChannel
  // field; the old twitch||kick||null hint left these messages on the
  // dead 'youtube' key and channel emotes never resolved. Lowercased to
  // match _buildChannelEmoteCache's key normalization.
  let ytEmoteKey = null
  // an extra youtube channel of a tab is a feed of its own (`tab~y2`): its emotes are filed under that id and its rows name it
  const ytLeg = ytLegRead(targetChannelId)
  if (ytLeg) ytEmoteKey = ytLeg.emote
  else if (targetChannelId && targetChannelId !== '__live_yt_auto__') {
    const linkedCh = config.channels.find((c) => c.id === targetChannelId)
    if (linkedCh) {
      ytChannelHint = linkedCh.twitch || linkedCh.kick || null
      if (!ytChannelHint) ytEmoteKey = String(linkedCh.id).toLowerCase()
    }
  } else if (targetChannelId === '__live_yt_auto__') {
    const vid = msg.videoId || _autoYtVideoId || ''
    const handle = location.href.match(/youtube\.com\/@([\w.-]{3,30})/)?.[1]
    ytEmoteKey = (vid || (handle ? `@${handle}` : '')).toLowerCase() || null
  }

  const ytMsg = {
    // innertube message id when the server relays one — gives yt messages
    // a REAL identity: stableMsgId stops falling back to user:time:text
    // (whose time gets rewritten per pace-commit, defeating render dedup)
    id: msg.id || undefined,
    user: msg.user,
    // the line as a person wrote it: the emote ticket comes off and rides on its own
    text: stripWireMarks(msg.text).text,
    ticket: ytRowTicket(msg),
    // feeds sanitizeColor()/COLOR_RE downstream — must stay literal hex, no var()
    color: msg.color || '#ff0000',
    channel: ytChannelHint || 'youtube',
    // Cache key for channel-emote lookup when channel itself isn't one
    // (yt-only config channels + auto-live). Render uses it over channel.
    emoteChannel: ytEmoteKey || undefined,
    ...(ytLeg?.leg ? { _leg: ytLeg.leg } : null),
    originKey: hsYtOriginKeyOf(targetChannelId),
    videoId: msg.videoId || undefined, // the logo's link (platform-logos.js)
    time: msg.time,
    platform: 'youtube',
    emotes: msg.emotes || [],
    msgType: msg.msgType || 'text',
    amount: msg.amount || '',
    scColor: msg.scColor || '',
    sticker: msg.sticker || null,
    avatar: msg.avatar || undefined,
    badges: msg.badges || undefined,
    systemMsg: msg.systemMsg || undefined,
    // Namespaced heatsync paint uid from the author's UC… id. Same contract
    // as kick's kickNamePaintUid path: NEVER via queueMcCosmeticsLookup
    // (twitch-space only) — queued directly below.
    hsPaintUid: /^UC[A-Za-z0-9_-]{22}$/.test(msg.authorChannelId || '') ? `yt_${msg.authorChannelId}` : undefined,
    // Server-enriched third-party emote refs — render sender inventory
    // emotes without a per-sender fetch. Server-fed only. See emote-enrich.ts.
    hsEmotes: msg.hsEmotes || undefined,
    _sendId: msg._sendId || undefined,
  }
  if (ytMsg.hsPaintUid && typeof queuePaintLookup === 'function') queuePaintLookup(ytMsg.hsPaintUid)

  // Echo dedup + host-platform badge attribution (matches IRC/kick
  // handlers). Without this, a triple-target send would render TWO
  // copies of the user's own message — the dedup'd twitch/kick echo
  // PLUS the unfiltered YT echo. peekSentHost ensures the badge
  // reflects where the user actually typed FROM.
  // Recorded before the dual-send drop (which only keeps one copy on screen): the server
  // still needs THIS leg's message id, or every other viewer sees it as a second line.
  // The server's own tag names the send for every viewer, however late the line lands
  if (ytMsg._sendId) {
    hsOriginNote('youtube', ytMsg.id, ytMsg._sendId)
    hsOriginRepaint()
  }
  if (!msg.replay && typeof confirmYtEcho === 'function') confirmYtEcho(ytMsg)
  if (isSelf(ytMsg, 'youtube'))
    hsWitnessOwnEcho(
      'youtube',
      ytMsg.originKey,
      ytMsg.id,
      ytMsg._sendId || peekSentId(ytMsg.text, Date.now(), ytMsg.id, ytMsg.time),
    )
  // the buffer keeps the dropped copy: a render folds it into the row on screen (twitch and kick ask the same)
  if (isSentEcho(ytMsg.text, 'youtube', ytMsg)) return scheduleMergedRender()
  claimYtSendingRow(ytMsg.text) // the real line is about to render: its optimistic twin leaves
  // Gated on peekSentHost alone — currentUsername is null on cross-origin
  // tabs (youtube.com/kick.com popout), matching the IRC/kick handlers.
  {
    const sentHost = peekSentHost(ytMsg.text, true)
    if (sentHost) {
      // the row stays a youtube row; sentHost only picks its visible tag
      stampSentHost(ytMsg, sentHost)
      // YouTube has no reply threading, so the bar can ONLY come from what
      // we remembered at send time — the @mention prepend is all that ships
      // on the wire. Same ownership proof as twitch/kick.
      if (typeof restoreOwnReplyBar === 'function') restoreOwnReplyBar(ytMsg)
    }
  }

  // Same pipeline as Twitch/Kick handlers: filter rules → mention → stats.
  // The rule VERDICT is kept, not just its .hide: a highlight rule can carry
  // a sound, and folding the call into the if-condition threw that away —
  // so a keyword alert fired on twitch and kick and was silently mute on
  // youtube.
  const _frOwnYt = isSelf(ytMsg, 'youtube')
  let _frYt = null
  if (!_frOwnYt) {
    _frYt = evaluateFilterRules(ytMsg, targetChannelId !== '__live_yt_auto__' ? targetChannelId : null)
    if (_frYt.hide) return
  }
  // A replay is history: the backfill a surface gets on subscribe (up to 200
  // buffered lines, bgYtReplayToTab) renders, and alerts nothing — no sound, no
  // mention, no desktop notice or screen-reader line, no stats, no unread. The
  // same rule twitch and kick keep by never routing history through their
  // handlers (tests/handler-parity.test.js).
  if (!msg.replay) {
    // Highlight-rule audio cue — once, on live youtube arrival.
    if (
      _frYt?.sound &&
      senderMayPing(ytMsg) &&
      !isPingMuted({ tabId: targetChannelId, platform: 'youtube', channel: ytMsg.channel }) &&
      typeof playFilterRuleSound === 'function'
    )
      playFilterRuleSound(_frYt)
    // a highlight rule's "also notify me" lands in the mentions tab too, no login needed
    const _mentReal = isMention(ytMsg)
    const _mentRule = !_mentReal && ruleAlertsMention(ytMsg, _frYt)
    const isMent = _mentReal || _mentRule
    bumpStreamStats(ytChannelHint || ytEmoteKey, ytMsg, _mentReal)
    if (isMent && mentionsAdd(ytMsg)) {
      persistMentions()
      notifyMention(ytMsg, _mentRule, targetChannelId)
      noteSeenEvent('mentions', ytMsg.time || Date.now())
      if (currentTab === 'mentions') {
        bumpSeen('mentions')
        mentionsShow(ytMsg)
      } else {
        updateTabIndicator('mentions')
      }
    }
  }

  if (targetChannelId && targetChannelId !== 'global') {
    // Instant-live signal for YT-only tabs (no Twitch handle = no helix
    // truth available, so first chat msg is our best signal). Tabs with
    // a Twitch or Kick handle defer to the live-status poll — otherwise
    // a YT replay/buffered msg would override the offline-Twitch truth.
    if (targetChannelId !== '__live_yt_auto__') {
      try {
        const ch = config.channels.find((c) => c.id === targetChannelId)
        const isYtOnly = ch && !ch.twitch && !ch.kick && ch.youtube
        if (isYtOnly) {
          const tabEl = document.querySelector(`#hs-mc-tabbar .hs-mc-tab[data-tab="${CSS.escape(targetChannelId)}"]`)
          // a waiting room has chat and no broadcast, and a replayed or old line is history: none of them is a live signal
          if (
            tabEl &&
            tabEl.dataset.live !== 'true' &&
            !youtubeLinks.get(targetChannelId)?.wait &&
            ytRowSaysLive(msg, Date.now())
          )
            tabEl.dataset.live = 'true'
        }
      } catch {}
    }
    // Backfill replay: bypass per-channel pacing entirely. Each msg has
    // its real YT timestamp, so fairMerge places it at the correct
    // chronological position scattered through the existing twitch/kick
    // history — no "all at once" flash because they're not appearing
    // at the bottom; they slot in at their real-time positions. Pacing
    // here would just delay the correct render.
    if (msg.replay) {
      ingestReplayYtMsg(targetChannelId, ytMsg)
    } else {
      enqueueYtForPacing(targetChannelId, ytMsg)
    }
  } else if (targetChannelId === 'global') {
    // Surface unresolved-routing drops so future regressions don't go silent.
    // Real cause is on background side: videoId→channelId map missed an entry.
    console.warn('[heatsync-ext] yt msg dropped — channelId=global, videoId=', msg.videoId, 'user=', msg.user)
  }
}

function listenForSocialEvents() {
  // Guard: only register once (survives SPA reinit via chrome listener persistence)
  if (_onceGuardsSocial.socialListener) return
  _onceGuardsSocial.socialListener = true
  // A fresh content script has no thread view: clear any room a previous page
  // life left registered for this tab (reload, extension update).
  safeSendMessage({ type: 'feed_thread', room: null })
  chrome.runtime
    ?.sendMessage({ type: 'get_followed_users' })
    .then((r) => {
      if (Array.isArray(r?.users)) setFeedFollowedNames(r.users)
    })
    .catch(() => {})

  const onSocialFrame = (msg) => {
    if (msg?.type === 'followed_users_updated') {
      setFeedFollowedNames(msg.users)
      return
    }
    // One listener, three subsystems — so each family checks its OWN switch
    // here instead of the whole registration hanging off one gate. Gating the
    // registration was wrong in both directions: `feed` off killed youtube
    // chat, and widening that to `feed || chat-youtube` then meant
    // `chat-youtube` off no longer turned youtube chat off. Proven live, not
    // read: with the chat subsystems off the overlay still rendered a
    // broadcast message.
    //
    // chat_origin_broadcast / seen_update / dm_new stay ungated on purpose —
    // no subsystem names them ([H] send-origin tagging, cross-client seen
    // state, DMs), and the old feed-gated registration killed all three as a
    // side effect of a switch that says "feed".
    if (_FEED_EVENTS.has(msg?.type) && gateAtBoot('feed') === false) return
    if (typeof msg?.type === 'string' && msg.type.startsWith('youtube_') && gateAtBoot('chat-youtube') === false) {
      return
    }
    if (msg.type === 'hs_notif') {
      if (msg.data) hsNotifIn(msg.data)
      return
    }
    if (msg.type === 'chat_origin_broadcast' && msg.text) {
      // Heatsync.org chat-tile sent a chat — record the origin so the
      // upcoming platform echoes fold as one send (retroFoldOwnEchoes). Same
      // 10s dedup window as locally-tracked sends; chrome.storage sync
      // fans this out to other extension tabs automatically.
      try {
        trackSentMessage(msg.text, 'heatsync')
        // Fold legs that BEAT this broadcast to the tab (kick echo relays
        // through this very extension, so it usually wins the race).
        retroFoldOwnEchoes()
      } catch (_) {}
      return
    }
    if (msg.type === 'ws_connected') return hsOriginsReseed()
    if (msg.type === 'ws_gap') return hsCatchUpPanel()
    if (msg.type === 'chat_origin' && msg.id) {
      // a line in a joined room was sent through heatsync (any sender): flip its mark
      hsOriginLive(msg)
      return
    }
    if (msg.type === 'chat_gif' && msg.messageId) {
      // a twitch gif line's picture, by id: redraw its row, or hold it for the line that has not come
      hsGifLive(msg)
      return
    }
    if (msg.type === 'seen_update') {
      // Another client (web, other browser, ext on another tab) bumped a
      // tab's seen-at. Apply locally so the red dot clears here too.
      applySeenUpdate(msg.surface, msg.at)
      return
    }
    if (msg.type === 'new-message' && msg.data) {
      // Track home/feed unread regardless of feedLoaded — the user may
      // not have opened the feed tab yet, but we still want a red dot.
      const ts = msg.data.created_at ? new Date(msg.data.created_at).getTime() : Date.now()
      if (!Number.isNaN(ts) && msg.data.username !== 'Anonymous') {
        noteSeenEvent('live', ts)
      }
      if (msg.data.username === 'Anonymous') return
      const id = msg.data.base36_id
      // Already in the feed buffer — the optimistic insert from your own post,
      // or a duplicate delivery. Never re-buffer it.
      const alreadyBuffered = !!(id && feedMessages.some((m) => m.base36_id === id))

      // Buffer maintenance genuinely needs a loaded feed. The CHAT-side row
      // below does not, and gating both on feedLoaded meant a session that
      // never opened the feed tab saw no [OP]/[RE] lines at all — the reason
      // replies never showed up in chat.
      if (feedLoaded && !alreadyBuffered) {
        // Following tab is OPs only — replies still update their thread + the
        // parent's reply_count below, but never get unshifted as a top-level row.
        // And only the people you follow: the socket sends every post on the site.
        if (isOpMsg(msg.data) && feedLiveOpAction(msg.data) === 'add') {
          feedMessages.unshift(msg.data)
          if (feedMessages.length > 150) feedMessages.pop()
        }

        // Real-time thread update: if reply to the active thread, append it
        const replyTo = msg.data.reply_to
        if (replyTo && activeThread && activeThread.id === replyTo) {
          if (!activeThread.replies.some((r) => r.base36_id === id)) {
            activeThread.replies.push(msg.data)
            if (activeThread.op) activeThread.op.reply_count = (activeThread.op.reply_count || 0) + 1
          }
        }
        // Update OP reply count in feed data
        if (replyTo) {
          const parent = feedMessages.find((m) => m.base36_id === replyTo)
          if (parent) parent.reply_count = (parent.reply_count || 0) + 1
        }
      }

      if (currentTab === 'feed') {
        if (feedLoaded && !alreadyBuffered) renderFeed()
      } else {
        updateTabIndicator('feed')
      }
      // Inline notification in chat (routed through toggle system) — whichever
      // tab is open. It used to be the else branch above, so a post that
      // arrived while the feed tab was showing never became a chat row, and
      // the chat tab read as if it had not happened until a reload rebuilt it.
      // injectInlineNotif buffers for every channel and only paints a chat tab.
      const row = buildFeedInlineNotif(msg.data)
      if (row) injectInlineNotif(row.notifType, row.msg)
    }
    if (msg.type === 'dm_new' && msg.data) {
      // a server-pushed twitch whisper joins the whisper chokepoint (whispers.js)
      if (msg.data.platform === 'twitch') handleServerWhisperPush(msg.data)
      else handleIncomingDm(msg.data)
    }
    if (msg.type === 'message_moderated' && msg.data) {
      if (feedApplyModeration(msg.data) && currentTab === 'feed') feedHeatRepaintSoon()
    }
    if (msg.type === 'dm_thread_message' && msg.data) handleDmThreadMessage(msg.data)
    if (msg.type === 'dm_thread_update') handleDmThreadUpdate(msg.data?.threadId)
    if (msg.type === 'dm_typing' && msg.data) handleDmTyping(msg.data.userId, msg.data.threadId)
    if (msg.type === 'message-edited' && msg.data) {
      const d = msg.data.message_id ? msg.data : msg.data.data
      const id = d?.message_id
      if (!id) return
      // Update feedMessages buffer
      const found = feedMessages.find((m) => m.base36_id === id)
      if (found) {
        found.content = d.content
        found.subject = d.subject
        found.edited_at = d.edited_at
        found.edit_count = d.edit_count
      }
      // Update active thread if applicable
      if (activeThread) {
        if (activeThread.op?.base36_id === id) {
          activeThread.op.content = d.content
          activeThread.op.subject = d.subject
          activeThread.op.edited_at = d.edited_at
        }
        const reply = activeThread.replies?.find((r) => r.base36_id === id)
        if (reply) {
          reply.content = d.content
          reply.edited_at = d.edited_at
        }
      }
      if (currentTab === 'feed') renderFeed()
    }
    if (msg.type === 'message-deleted' && msg.data) {
      const d = msg.data.message_id ? msg.data : msg.data.data
      const id = d?.message_id
      if (!id) return
      const idx = feedMessages.findIndex((m) => m.base36_id === id)
      if (idx >= 0) feedMessages.splice(idx, 1)
      dropInlinePost(id)
      if (activeThread) {
        if (activeThread.op?.base36_id === id) {
          activeThread = null
          feedThreadSync(null)
        } else if (activeThread.replies) {
          const ri = activeThread.replies.findIndex((r) => r.base36_id === id)
          if (ri >= 0) activeThread.replies.splice(ri, 1)
        }
      }
      if (currentTab === 'feed') renderFeed()
    }
    if (msg.type === 'youtube_delete' && msg.data) {
      applyYtDeletion(msg.data)
    }
    if (msg.type === 'youtube_chat_message') {
      handleYoutubeChatMsg(msg)
    }
    if (msg.type === 'youtube_chat_batch' && Array.isArray(msg.messages)) {
      for (const item of msg.messages) {
        handleYoutubeChatMsg({ channelId: msg.channelId, videoId: msg.videoId, replay: msg.replay, ...item })
      }
    }
    if (msg.type === 'youtube_msg_deleted') {
      // Mark all rendered messages from this user (for the matching channel)
      // as cleared so they get the same grey-but-readable treatment twitch and
      // kick moderator deletions get. DOM-tap sourced and keyed off USER only —
      // the server path (youtube_delete) is the precise one, matching specific
      // message ids and a banned author's channel id. Both exist because either
      // source can be the only one live.
      const u = (msg.user || '').toLowerCase()
      if (!u) return
      const msgsEl = document.getElementById('hs-mc-messages')
      if (msgsEl) {
        api.storage.local
          .get(['hs_dim_timeouts'])
          .then((stored) => {
            const dim = stored.hs_dim_timeouts !== undefined ? stored.hs_dim_timeouts : true
            if (!dim) return
            // data-platform lives on the inner .hs-mc-user anchor, not the outer
            // .hs-mc-msg div (YouTube is excluded from data-msg-platform), so
            // query the anchor and walk up — mirrors main.js's YT user lookup.
            msgsEl
              .querySelectorAll(
                '.hs-mc-msg .hs-mc-user:not(.hs-mc-mention)[data-platform="yt"], .hs-mc-msg .hs-mc-user:not(.hs-mc-mention)[data-platform="youtube"]',
              )
              .forEach((a) => {
                if (a.dataset.username === u) markClearedRow(a.closest('.hs-mc-msg'), 'deleted')
              })
          })
          .catch(() => {})
      }
      // Also flag in buffers so re-renders preserve the dim state
      const flagBuf = (buf) => {
        if (!Array.isArray(buf)) return
        for (let i = buf.length - 1; i >= 0; i--) {
          const m = buf[i]
          if (m.platform === 'youtube' && m.user?.toLowerCase() === u) {
            m.cleared = true
            m._renderedHtml = null // force re-render with cleared class next time
          }
        }
      }
      channelYtMessages.forEach((buf) => {
        flagBuf(buf)
      })
      flagBuf(mentionsBuffer)
      refoldSimulcastRows(msgsEl)
    }
    if (msg.type === 'youtube_status') {
      const targetChannelId = msg.channelId
      // Connected status touches the watchdog — server confirmed our sub,
      // so the channel is healthy even if no chat messages arrive yet.
      // `upcoming` (link.wait): chat is connected, the broadcast has not started. It feeds a leg
      // exactly like `connected` and differs in one thing: nothing is live yet.
      const ytUp = msg.status === 'upcoming'
      const ytFeeding = ytUp || msg.status === 'connected'
      // the box's [Y] chip is struck through while the channel is not on air: redrawn when the word changes, never per key
      if (targetChannelId && targetChannelId !== 'global') {
        const wasOff = ytLegIsOff(targetChannelId)
        if (ytLegStatus.get(targetChannelId) !== msg.status) ytNotLiveForget(targetChannelId)
        ytLegSet(targetChannelId, msg.status)
        if (wasOff !== ytLegIsOff(targetChannelId) && typeof updateSendStrip === 'function') updateSendStrip()
      }
      if (ytFeeding) {
        try {
          touchYtChannel(targetChannelId)
        } catch {}
      }
      // Stream genuinely ended → disarm the YT watchdog for this channel.
      // The watchdog never gives up on its own (after a force-reconnect it
      // resets attempts and loops forever), so without this an ended stream
      // re-subscribes every ~3min and periodically force-reconnects the shared
      // BG WS that every channel rides — the "everything dropped, refresh fixed
      // it" symptom (Bug #2). A transient 'error' may still recover, so only a
      // terminal 'ended' disarms; the next 'connected' re-arms via touchYtChannel.
      // Mirrors the removeChannel watchdog cleanup.
      if (msg.status === 'ended' && targetChannelId && targetChannelId !== 'global') {
        try {
          ytChanLastSeen.delete(targetChannelId)
          ytChanRejoinAttempts.delete(targetChannelId)
          ytSubscribedUrls.delete(targetChannelId)
        } catch {}
      }
      // Track auto-YouTube videoId for cross-tab filtering
      if (targetChannelId === '__live_yt_auto__' && ytFeeding && msg.videoId) {
        _autoYtVideoId = msg.videoId
        log('Auto YouTube videoId:', msg.videoId)
      }
      if (targetChannelId && targetChannelId !== 'global') {
        // Per-channel YouTube status
        const link = youtubeLinks.get(targetChannelId) || { url: '', videoId: '', channelName: '' }
        if (ytFeeding) {
          link.videoId = msg.videoId || ''
          link.wait = ytUp
          link.channelName = msg.channelName || ''
          youtubeLinks.set(targetChannelId, link)
          log('YouTube connected for channel', targetChannelId, ':', link.channelName)
          // Retro-label the live composer: it booted with the raw videoId as
          // its only identity ("send to #<videoId>") — now that the server
          // resolved the channel name, repaint the placeholder with it.
          if (targetChannelId === '__live_yt_auto__') {
            // Now that the channel name resolved, relabel the live tab from the
            // generic "live" to the real channel — so the auto-live tab reads as
            // a selection ("lofigirl"), not a blank tab with chat pouring in.
            // Runs regardless of the active tab (the label is always visible).
            if (typeof syncLiveTab === 'function') {
              try {
                syncLiveTab()
              } catch {}
            }
            if (currentTab === 'live') {
              try {
                updateInputPlaceholder()
              } catch {}
            }
          }
        }
        // Reflect status onto the channel tab button so YT-only channels get a
        // live dot and a human-readable label (otherwise YT-only tabs sit dark
        // forever and show the auto-generated yt-<timestamp> id). Twitch/Kick-
        // having tabs defer to the live-status poll for the dot — letting YT
        // override would falsely show a Twitch streamer as live just because
        // their YT mirror is live (or replaying buffered chat).
        if (targetChannelId !== '__live_yt_auto__') {
          const tabEl = document.querySelector(`#hs-mc-tabbar .hs-mc-tab[data-tab="${CSS.escape(targetChannelId)}"]`)
          if (tabEl) {
            const ch = config.channels.find((c) => c.id === targetChannelId)
            const isYtOnly = ch && !ch.twitch && !ch.kick && ch.youtube
            if (ytFeeding) {
              if (isYtOnly) {
                tabEl.dataset.live = !ytUp
                if (link.channelName && tabEl.textContent !== link.channelName) {
                  tabEl.textContent = link.channelName
                }
              }
            } else if (msg.status === 'ended' || msg.status === 'error' || msg.status === 'not-live') {
              if (isYtOnly) tabEl.dataset.live = 'false'
            }
          }
        }
        // Show status in channel tab if viewing it. Dedup on a stable marker so
        // repeated youtube_status events (every WS reconnect, every retry) don't
        // append a fresh notice each time — that's what made the panel flicker:
        // notice appears, real messages push it out via trimChildren cap, next
        // event re-appends, cycle repeats.
        // Show the connect/end notice on the right tab — both per-channel
        // tabs AND the live tab (when this is the auto subscription).
        const isAutoForLive = targetChannelId === '__live_yt_auto__' && currentTab === 'live'
        if (currentTab === targetChannelId || isAutoForLive) {
          const msgsEl = document.getElementById('hs-mc-messages')
          const upsertNotice = (text, color) => {
            if (!msgsEl) return
            // Remove any existing yt-status notice — there should be at most one,
            // showing the latest state. The same words again keep their first stamp: it is when the state began.
            let since = Date.now()
            for (const el of /** @type {NodeListOf<HTMLElement>} */ (
              msgsEl.querySelectorAll('.hs-mc-empty[data-hs-yt-status]')
            )) {
              if (el.dataset.hsYtText === text && Number(el.dataset.hsYtSince) > 0) since = Number(el.dataset.hsYtSince)
              el.remove()
            }
            const el = document.createElement('div')
            el.className = 'hs-mc-empty'
            el.dataset.hsYtStatus = '1'
            el.dataset.hsYtText = text
            el.dataset.hsYtSince = String(since)
            // Tag with the tab id this notice belongs to so renderMessages can
            // drop it on tab switch (otherwise the YT-offline notice from one
            // channel follows the user to other tabs and looks like a bug:
            // "stream is live, why does it say not live?").
            el.dataset.hsYtStatusTab = String(targetChannelId)
            el.innerHTML = `${noticeStampHtml(since, targetChannelId)}${escapeHtml(text)}`
            if (color) el.style.color = color
            msgsEl.appendChild(el)
            trimChildren(msgsEl, 150)
          }
          if (msg.status === 'not-live') {
            // youtube's own "not live right now", in the dim gray with no fill (the desktop app's look): said
            // once, and again only after another status cleared it. It also replaces any stale notice: an
            // offline channel must not keep saying "relay is full".
            ytNotLiveShow(msgsEl, targetChannelId)
          } else if (ytFeeding || msg.status === 'ended') {
            // Live or ended → drop any stale yt-status notice: an
            // offline channel must not keep saying "relay is full". No "stream
            // ended" pin: it's not actionable and it never auto-cleared (no
            // 'connected' arrives for an ended stream), so it lingered until a
            // tab switch — read as a bug. The live-dot going dark already
            // signals the stream ended; error notices below stay (actionable).
            if (msgsEl) {
              for (const el of msgsEl.querySelectorAll('.hs-mc-empty[data-hs-yt-status]')) el.remove()
            }
          } else if (msg.status === 'chat-off' || msg.status === 'no-slot') {
            // said in plain words, one row that 'connected' clears: a silent tab here reads as a broken one
            upsertNotice(
              t(msg.status === 'chat-off' ? 'mc_social_yt_chat_off' : 'mc_social_yt_no_slot'),
              'var(--hs-warn)',
            )
          } else if (msg.status === 'error') {
            // Drop noise: rate-limit, "not currently live / chat disabled",
            // AND "could not resolve youtube url" (the expected outcome when
            // a tab's YT URL is auto-guessed from the twitch handle but the
            // streamer doesn't have a matching YT — actionable to nobody).
            const errText = msg.error || ''
            const isNoise =
              /too many requests/i.test(errText) ||
              /not currently live/i.test(errText) ||
              /chat is disabled/i.test(errText) ||
              /could not resolve youtube url/i.test(errText) ||
              /invalid url/i.test(errText)
            if (!isNoise) {
              // Always prefix with "youtube:" — without it, error text looks
              // like it's about whatever stream the user is watching, not
              // the YouTube subscription that actually failed.
              upsertNotice(t('mc_social_yt_error', [errText || t('mc_social_yt_conn_error')]), 'var(--hs-danger)')
            }
          }
        }
      }
    }
    if (msg.type === 'profile_updated') return void pcRefreshCardFor([msg.userId])
    if (msg.type === 'mod_warned')
      return void HsNotifs.emit('mod-warning', { text: t('mc_notif_mod_warned', [msg.reason]) })
    if (msg.type === 'user-log:removed') return void chatLogsServerRemoved(msg.data)
    if (msg.type === 'user-log') {
      chatLogsServerLive(msg.data)
      return
    }
    if (/^(reaction:(added|removed)|vote:(updated|mine))$/.test(msg.type)) {
      if (msg.data) feedOnFrame(msg.data)
      return
    }
    if (msg.type === 'heat-updated' && msg.data) {
      if (feedApplyHeat(msg.data) && currentTab === 'feed') feedHeatRepaintSoon()
    }
    if (msg.type === 'dm_message_deleted' && msg.data) {
      dropDmFromTimeline(msg.data.messageId)
    }
    if (msg.type === 'message-updated' && msg.data) {
      const uid = msg.data.base36_id
      const idx = feedMessages.findIndex((m) => m.base36_id === uid)
      if (idx >= 0) Object.assign(feedMessages[idx], msg.data)
      if (activeThread?.op && activeThread.op.base36_id === uid) {
        Object.assign(activeThread.op, msg.data)
      }
    }
  }
  cleanup.addListener(chrome.runtime?.onMessage, onSocialFrame)
  ytLocalFrame = onSocialFrame
}

// ---- FEED ----

// A feed row is an OP (original post / "tweet") when it isn't a reply. The
// following tab shows OPs only — replies live inside their thread, opened via
// >>id, never as top-level rows. Mirrors buildFeedMessageDiv's isOp test.
function isOpMsg(m) {
  return m.is_op != null ? !!m.is_op : !m.reply_to || m.reply_to === ''
}

// The last feed OP surfaced as an inline row in chat — what /re replies to.
// Set from ONE place (buildFeedInlineNotif) so anything that can put an [OP]
// in front of you is automatically a valid reply target, including your own.
let lastInlineFeedOpId = null

// base36_id -> when we last built an inline row for it. Your own post reaches
// this twice — once as the local echo the instant it posts, once when the
// websocket broadcasts it back — and replies aren't covered by the
// feedMessages buffer dedup (only OPs get unshifted), so without this a reply
// you sent would render as two identical [RE] rows.
const _inlineFeedRowSeen = new Map()
const INLINE_ROW_DEDUP_MS = 120_000

/**
 * Map a feed row (websocket payload or a just-posted response) onto the
 * inline `feed-post` chat row. Both callers used to build this object
 * separately; they must stay identical or your own post renders differently
 * from everyone else's.
 *
 * @param {object} f feed message row
 * @returns {{notifType: string, msg: object}|null} null when the row carries
 *   no usable timestamp (the renderer needs one for its ts column)
 */
/**
 * What a post carries beyond its text, as the short tag the chat row shows:
 * "gif" / "img" / "vid", with a count in front for more than one. A chat row
 * is one line of text — a thumbnail would change its height under the scroll —
 * so the row says THAT there is media and the click (>>id, the whole row)
 * opens the thread where it is drawn. null when the post is text only.
 */
function inlineMediaTag(f) {
  const items =
    Array.isArray(f.media) && f.media.length ? f.media : f.media_url ? [{ url: f.media_url, type: f.media_type }] : []
  // withheld by the server (media_held): no urls to read the kind from, still media
  if (!items.length) {
    if (!(f.has_media && Array.isArray(f.media_held) && f.media_held.length)) return null
    const n = f.media_count > 1 ? `${f.media_count} ` : ''
    return f.media_type === 'video' ? `${n}vid` : `${n}${f.media_count > 1 ? 'media' : 'img'}`
  }
  const kind = (it) => {
    if (it.type === 'video') return 'vid'
    // .webp is not claimed as a gif: the url cannot say whether it moves.
    return /\.(gif|apng)(\?|$)/i.test(String(it.url || '')) ? 'gif' : 'img'
  }
  const kinds = new Set(items.map(kind))
  const label = kinds.size === 1 ? [...kinds][0] : 'media'
  return items.length > 1 ? `${items.length} ${label}` : label
}

/**
 * The picture the [img] tag shows on hover: the first item's url (a video's
 * thumbnail), absolute. null for a post still being scanned — the tag then
 * stays plain text. A flagged post keeps its url: the peek is held at hover
 * time behind the viewer's toggles (img-view.js), from the row's mediaCats.
 */
function inlineMediaPreview(f) {
  if (f.moderation_pending) return null
  const it =
    Array.isArray(f.media) && f.media.length
      ? f.media[0]
      : f.media_url
        ? { url: f.media_url, type: f.media_type }
        : null
  if (!it) return null
  const url = it.type === 'video' ? it.thumbnail_url || f.thumbnail_url : it.url
  if (typeof url !== 'string' || !url) return null
  return url.startsWith('/') ? `https://heatsync.org${url}` : /^https:\/\//i.test(url) ? url : null
}

function buildFeedInlineNotif(f) {
  if (!f) return null
  const t = new Date(f.created_at).getTime()
  if (Number.isNaN(t)) return null
  const notifType = f.is_thread_op ? 'mop' : isOpMsg(f) ? 'op' : 're'
  if ((notifType === 'op' || notifType === 'mop') && f.base36_id) {
    lastInlineFeedOpId = f.base36_id
  }
  const now = Date.now()
  if (f.base36_id) {
    const seenAt = _inlineFeedRowSeen.get(f.base36_id)
    if (seenAt && now - seenAt < INLINE_ROW_DEDUP_MS) return null
    _inlineFeedRowSeen.set(f.base36_id, now)
    // Bounded: drop the oldest half once it grows, rather than sweeping the
    // whole map on every post.
    if (_inlineFeedRowSeen.size > 400) {
      for (const k of [..._inlineFeedRowSeen.keys()].slice(0, 200)) _inlineFeedRowSeen.delete(k)
    }
  }
  return {
    notifType,
    msg: {
      type: 'feed-post',
      base36_id: f.base36_id,
      feedUser: f.username || f.display_name || 'anon',
      text: f.content || '',
      color: f.user_color || '#fff',
      time: t,
      heat: f.heat || 0,
      reply_to: f.reply_to,
      emote_refs: f.emote_refs,
      is_op: f.is_op,
      is_thread_op: f.is_thread_op,
      mediaTag: inlineMediaTag(f),
      mediaSrc: inlineMediaPreview(f),
      mediaCats: f.media_held || f.moderation_result?.flaggedCategories || null,
    },
  }
}

async function fetchFeed(append = false) {
  if (feedLoading) return
  feedLoading = true
  const page = append ? feedPage + 1 : 1
  // Snapshot ids before the await so we can keep posts that arrive via the WS
  // new-message handler (which unshifts onto feedMessages) while this fetch is
  // in flight — otherwise the full replace below silently drops them. Only on a
  // refresh (feedLoaded already true); first load can't race (handler bails
  // when !feedLoaded), and append doesn't replace.
  const preIds = feedLoaded && !append ? new Set(feedMessages.map((m) => m.base36_id)) : null
  // signed out the follows live on this device: their authors by time, paged by cursor (local-follows.js)
  const local = hsLocalFollowMode()
  const resp = local
    ? await hsLocalFeedFetch(append ? feedCursor : null)
    : await apiFetch(`/api/messages?sort=time&limit=30&page=${page}&following=true`, { auth: true })
  feedLoading = false
  if (!resp.ok) {
    // 429 means the user has multichat open in many tabs hitting /api/messages
    // simultaneously — expected, not a bug, don't spam the error log. log via
    // debug instead. true server errors (5xx, 401) still console.error.
    if (resp.status === 429) {
      log('feed fetch 429 — rate-limited, will retry on next stale check')
    } else {
      console.error('[heatsync-mc] Feed fetch failed — full resp:', JSON.stringify(resp))
    }
    if (currentTab === 'feed' && !hsPaneTaken()) {
      const msgsEl = document.getElementById('hs-mc-messages')
      if (msgsEl && feedMessages.length === 0) {
        msgsEl.innerHTML = `<div class="hs-mc-empty">${resp.status === 401 ? t('mc_social_failed_feed_auth') : t('mc_social_failed_feed')}</div>`
      }
    }
    return
  }
  // the feed is the people you follow and nobody else: an empty answer stays empty (its card links to what's hot)
  const msgs = (resp.data?.messages || []).filter((m) => m.username !== 'Anonymous' && isOpMsg(m))

  if (append) {
    // pages count from the newest post: one that arrived since shifts them, and a page repeats rows
    const held = new Set(feedMessages.map((m) => m.base36_id))
    feedMessages.push(...msgs.filter((m) => !held.has(m.base36_id)))
    feedPage = page
    feedCursor = resp.data?.pagination?.nextCursor || null
  } else {
    if (preIds) {
      // Posts unshifted during the await that aren't in the server snapshot —
      // keep them newest-first on top so a live post isn't lost to the replace.
      const seen = new Set(msgs.map((m) => m.base36_id))
      const liveDelta = feedMessages.filter((m) => !preIds.has(m.base36_id) && !seen.has(m.base36_id))
      feedMessages = liveDelta.length ? [...liveDelta, ...msgs] : msgs
    } else {
      feedMessages = msgs
    }
    feedCursor = resp.data?.pagination?.nextCursor || null
    feedPage = 1
    feedRendered = 0
  }
  // Clamp after bulk load — push-path uses .pop() cap but server can return >150 in one fetch.
  if (feedMessages.length > 150) feedMessages.length = 150
  // At the 150 cap the clamp above discards everything further fetches return,
  // so hasMore must go false with it or the scroll sentinel fetches-and-drops forever.
  feedHasMore =
    feedMessages.length >= 150 ? false : local ? !!feedCursor : (resp.data?.pagination?.hasMore ?? msgs.length >= 30)
  feedLoaded = true
  feedLastFetch = Date.now()
  // Seed latestAt.live from the newest post we just got. Without this, the
  // unread dot is event-driven only (WS new-message), so a user opening the
  // ext after sleep sees 12 unread feed posts but no red dot until the 13th
  // event arrives. Bumping latestAt here makes hasUnseen('live') agree with
  // the actual server backlog.
  if (!append && msgs.length > 0 && typeof noteSeenEvent === 'function') {
    const newestTs = msgs.reduce((mx, m) => {
      const ts = m.created_at ? new Date(m.created_at).getTime() : 0
      return ts > mx ? ts : mx
    }, 0)
    if (newestTs > 0) noteSeenEvent('live', newestTs)
  }
  feedBookmarksLoad(msgs)
  if (currentTab === 'feed') {
    if (append) renderFeedAppend(feedRendered)
    else renderFeed()
  }
}

// Onboarding card shown when feed has no posts. Replaces the bare
// "no posts yet" sentinel that produced an immediate uninstall cliff.
// The feed is follows only: the card says nobody you follow has posted and links to what's hot on the site,
// never mixing strangers in. Variants: anonymous (the login is a small note) vs authed (import-twitch).
function _renderFeedEmptyCard() {
  const card = document.createElement('div')
  card.className = 'hs-mc-empty-card'

  const title = document.createElement('div')
  title.className = 'hs-mc-empty-title'
  const sub = document.createElement('div')
  sub.className = 'hs-mc-empty-sub'
  const actions = document.createElement('div')
  actions.className = 'hs-mc-empty-actions'
  // what's hot lives on the site; the feed here stays the people you follow
  const hot = document.createElement('a')
  hot.className = 'hs-mc-empty-btn primary'
  hot.textContent = t('mc_feed_see_hot')
  hot.href = 'https://heatsync.org/feed'
  hot.target = '_blank'
  hot.rel = 'noopener noreferrer'
  actions.appendChild(hot)

  // signed out is every fresh install: say what to do here (follow, post), not "log in".
  // The account is one small line at the foot, the rest works on the device.
  // signed out with nobody followed on this device says so: this feed is the device's follows, not the account's
  const deviceEmpty = hsLocalFollowMode() && hsLocalFollows.length === 0
  title.textContent = t(deviceEmpty ? 'mc_feed_signed_out_empty' : 'mc_feed_follows_empty')
  if (!hsAuthToken) {
    sub.textContent = t(deviceEmpty ? 'mc_feed_signed_out_sub' : 'mc_social_home_sub')

    // no account: the follows can still come from the browser's twitch login, kept on this device
    if (hsLocalFollowMode()) {
      const syncBtn = document.createElement('button')
      syncBtn.className = 'hs-mc-empty-btn'
      syncBtn.textContent = t('mc_social_import_follows')
      syncBtn.addEventListener('click', async () => {
        if (syncBtn.disabled) return
        syncBtn.disabled = true
        syncBtn.textContent = t('mc_social_syncing')
        const r = await hsImportTwitchFollowsLocal()
        syncBtn.textContent = r.text.slice(0, 80)
        if (!r.ok) syncBtn.disabled = false
        // none of them post here yet: the words stay, a redraw would offer the same import again
        else if (!r.none)
          cleanup.setTimeout(() => {
            feedLoaded = false
            if (currentTab === 'feed') renderFeed()
          }, 1200)
      })
      actions.appendChild(syncBtn)
    }
  } else {
    sub.textContent = t('mc_social_no_posts_sub')
    actions.appendChild(_feedImportFollowsBtn())
  }

  const discoverBtn = document.createElement('button')
  discoverBtn.className = 'hs-mc-empty-btn'
  discoverBtn.textContent = t('mc_social_discover_people')
  discoverBtn.addEventListener('click', () => {
    // discover is hidden by default; a tab you land on must be on the bar, so
    // asking for it brings it back first.
    const hidden = getSetting('hiddenTabs')
    if (Array.isArray(hidden) && hidden.includes('discover'))
      setSetting(
        'hiddenTabs',
        hidden.filter((id) => id !== 'discover'),
      )
    if (typeof switchTab === 'function') switchTab('discover')
  })
  actions.appendChild(discoverBtn)

  const postBtn = document.createElement('button')
  postBtn.className = 'hs-mc-empty-btn'
  postBtn.textContent = t('mc_social_post_something')
  postBtn.addEventListener('click', () => {
    if (typeof showInputBar === 'function') showInputBar()
    const inp = document.getElementById('hs-mc-input')
    if (inp) inp.focus()
  })
  actions.appendChild(postBtn)

  card.appendChild(title)
  card.appendChild(sub)
  card.appendChild(actions)
  if (!hsAuthToken) {
    const note = document.createElement('div')
    note.className = 'hs-mc-empty-note'
    note.append(`${t('mc_social_home_note')} · `)
    const login = document.createElement('a')
    login.textContent = t('mc_social_home_login')
    login.href = HS_LOGIN_URL
    login.target = '_blank'
    login.rel = 'noopener noreferrer'
    note.appendChild(login)
    card.appendChild(note)
  }
  return card
}

// What a failed signed-in "sync twitch follows" says: a refused login (401) says to log in, the server's own words
// when it gave some ("no twitch token, re-login with twitch"), else a plain try again. A bare status code is
// never a sentence.
function hsSyncFailText(r, fallbackKey = 'mc_social_try_again') {
  if (r?.status === 401) return t('mc_social_home_login')
  const said = String(r?.error || r?.data?.error || '')
  return said && !/^\d+$/.test(said) ? said : t(fallbackKey)
}

// the signed-in "import follows from twitch" button of the empty feed card
function _feedImportFollowsBtn() {
  const importBtn = document.createElement('button')
  importBtn.className = 'hs-mc-empty-btn'
  importBtn.textContent = t('mc_social_import_follows')
  importBtn.addEventListener('click', async () => {
    if (importBtn.disabled) return
    importBtn.disabled = true
    importBtn.textContent = t('mc_social_syncing')
    try {
      const r = await apiFetch('/api/sync-twitch-follows', { method: 'POST', auth: true })
      if (r?.ok && r?.data?.success) {
        importBtn.textContent = t('mc_social_synced', [String(r.data.synced || 0)])
        try {
          chrome.runtime.sendMessage({ type: 'refresh_followed_users' })
        } catch {}
        cleanup.setTimeout(() => {
          feedLoaded = false
          if (currentTab === 'feed') renderFeed()
        }, 1200)
      } else {
        importBtn.disabled = false
        importBtn.textContent = hsSyncFailText(r).slice(0, 80)
      }
    } catch (_) {
      importBtn.disabled = false
      importBtn.textContent = t('mc_social_try_again')
    }
  })
  return importBtn
}

// Tear down virtual scroll state (called before re-setup or when leaving feed)
function _feedVirtualTeardown(msgsEl) {
  if (_feedVirtualScrollHandler && msgsEl) {
    msgsEl.removeEventListener('scroll', _feedVirtualScrollHandler)
  }
  _feedVirtualScrollHandler = null
  _feedFillObserver?.disconnect()
  _feedFillObserver = null
}

// The reader's place in the feed list: the first row in view and how far down the pane it sits. A
// full rebuild (a heat beat, a live post, an edit, a refresh) used to write scrollTop = 0, so a
// reader who had scrolled up from a tall embed was thrown back to the top every few seconds. At the
// top there is nothing to keep: a list that sits at the top follows it. Only taken while the pane
// still holds the list this file built (_feedListProbe), never from a thread, a chat tab or a card.
let _feedListProbe = null
function feedPlaceTake(msgsEl) {
  if (!_feedListProbe || _feedListProbe.parentNode !== msgsEl || msgsEl.scrollTop <= 2) return null
  const top = msgsEl.getBoundingClientRect().top
  for (const row of msgsEl.children) {
    if (!row.dataset?.msgId) continue
    const b = row.getBoundingClientRect()
    if (b.bottom > top) return { id: row.dataset.msgId, dy: b.top - top, top: msgsEl.scrollTop }
  }
  return null
}
function feedPlaceRestore(msgsEl, p) {
  const row = [...msgsEl.children].find((r) => r.dataset?.msgId === p.id)
  if (row) {
    const d = row.getBoundingClientRect().top - msgsEl.getBoundingClientRect().top - p.dy // layout settles here
    msgsEl.scrollTop = msgsEl.scrollTop + d
  } else msgsEl.scrollTop = p.top
}

function feedLoadingLine(msgsEl) {
  const loading = document.createElement('div')
  loading.className = 'hs-mc-empty'
  loading.textContent = t('mc_social_loading_feed')
  msgsEl.appendChild(loading)
}

function renderFeed() {
  if (currentTab !== 'feed') return // a late answer (saved edit, thread fetch) must not paint over another tab
  if (hsPaneTaken()) return // a card, a panel, a picture or a form owns the pane
  const msgsEl = document.getElementById('hs-mc-messages')
  if (!msgsEl) return

  // Wire post-link hover preview once (event delegation — survives re-renders).
  // Must run before the thread-view early-return below: >>id links live IN the
  // thread view, so wiring only on the feed-list path missed them entirely.
  setupFeedPostLinkHover()

  // Update feed tab button text
  const feedTabBtn = tabBarElement?.querySelector('[data-tab="feed"]')
  if (feedTabBtn) feedTabBtn.textContent = activeThread ? t('mc_social_back') : t('mc_tab_feed')

  // Thread view — show OP + replies, tear down virtual scroll
  if (activeThread) {
    _feedVirtualTeardown(msgsEl)
    renderThreadView(msgsEl)
    return
  }

  // Feed list view
  const isStale = feedLoaded && Date.now() - feedLastFetch > FEED_STALE_MS
  if ((!feedLoaded || isStale) && !feedLoading) {
    // a refresh of a list being read happens behind its rows: wiping them for a loading line threw the place away
    const behind = feedLoaded && _feedListProbe?.parentNode === msgsEl
    if (!behind) {
      _feedVirtualTeardown(msgsEl)
      msgsEl.textContent = ''
    }
    // a pane with no height (hidden, collapsed) is not being looked at: the first fetch waits
    // for it to open, so a channel-less page that lands here costs nothing until then
    if (!msgsEl.clientHeight && typeof ResizeObserver === 'function') {
      _feedFillObserver = new ResizeObserver(() => {
        if (msgsEl.clientHeight && currentTab === 'feed' && !mcSignal?.aborted) renderFeed()
      })
      _feedFillObserver.observe(msgsEl)
      return
    }
    if (behind) {
      fetchFeed()
      return
    }
    feedLoadingLine(msgsEl)
    fetchFeed()
    return
  }
  // the first answer is still on its way: the empty card now would say nobody you follow posted, too early
  if (!feedLoaded) {
    _feedVirtualTeardown(msgsEl)
    msgsEl.textContent = ''
    feedLoadingLine(msgsEl)
    return
  }

  if (feedMessages.length === 0) {
    _feedVirtualTeardown(msgsEl)
    msgsEl.textContent = ''
    const emptyCard = _renderFeedEmptyCard()
    // no saved tabs and no channel on the page: the temp tab is hidden, so the
    // first-run "add streams" call to action lives here
    if (typeof appendCockpitCta === 'function' && !config.channels?.length && !getLiveChannel())
      appendCockpitCta(emptyCard)
    msgsEl.appendChild(emptyCard)
    return
  }

  // Render all feed posts in natural document flow. Virtualization removed —
  // posts have wildly mixed heights (32px text vs 327px media embeds) and a
  // uniform-height virtual scroller produced massive overlap. If post counts
  // grow large enough to hurt scroll perf, re-add virtualization with proper
  // per-item height measurement (cumulative offsets, not i*h).
  _feedVirtualTeardown(msgsEl)

  const place = feedPlaceTake(msgsEl)
  const placeIdx = place ? feedMessages.findIndex((m) => m.base36_id === place.id) : -1
  // the row being read, and a screenful under it, are always built
  if (placeIdx >= 0) feedRendered = Math.max(feedRendered, placeIdx + FEED_FIRST_PAINT)
  const items = feedMessages.slice(0, Math.max(feedRendered, FEED_FIRST_PAINT))
  feedRendered = items.length
  isProgrammaticScroll = true
  msgsEl.textContent = ''
  msgsEl.style.position = ''

  const frag = document.createDocumentFragment()
  let zebraCount = 0
  for (let i = 0; i < items.length; i++) {
    const div = buildFeedMessageDiv(items[i])
    if (zebraEnabled && ++zebraCount % 2 === 0) div.classList.add('hs-mc-zebra', 'hs-zebra')
    frag.appendChild(div)
  }
  msgsEl.appendChild(frag)
  _feedListProbe = msgsEl.querySelector('.hs-feed-msg')
  msgsEl.classList.add('hs-feed-anchor')

  if (feedHasMore || feedRendered < feedMessages.length) {
    const loader = document.createElement('div')
    loader.className = 'hs-mc-empty hs-feed-loader'
    loader.textContent = t('mc_social_scroll_more')
    msgsEl.appendChild(loader)
  }

  if (place) feedPlaceRestore(msgsEl, place)
  else msgsEl.scrollTop = 0
  requestAnimationFrame(() => {
    isProgrammaticScroll = false
  })

  // Reddit (and any future server-resolved embeds): replace pending placeholders
  // with rich cards via heatsync.org/api/embed/resolve. Mirrors website.
  if (typeof resolvePendingFeedEmbeds === 'function') resolvePendingFeedEmbeds(msgsEl)

  // Infinite scroll: trigger fetch near bottom
  let _feedInfiniteTimer = null
  _feedVirtualScrollHandler = () => {
    if (mcSignal?.aborted) return
    if (currentTab !== 'feed' || feedLoading || !feedHasMore) return
    if (_feedInfiniteTimer) return
    _feedInfiniteTimer = cleanup.setTimeout(() => {
      _feedInfiniteTimer = null
      const { scrollTop, scrollHeight, clientHeight } = msgsEl
      if (scrollHeight - scrollTop - clientHeight < 100) feedMore()
    }, 200)
  }
  msgsEl.addEventListener('scroll', _feedVirtualScrollHandler, { signal: mcSignal, passive: true })
  // a tall pane can hold the first rows without a scrollbar, so nothing would scroll to ask for
  // more; a pane with no height yet (hidden, collapsed) builds nothing until it has one
  if (typeof ResizeObserver === 'function') {
    _feedFillObserver = new ResizeObserver(feedFillPane)
    _feedFillObserver.observe(msgsEl)
  }
}

/** More rows: build the next of the buffer, and only when it is all on screen ask the server. */
function feedMore() {
  if (feedRendered < feedMessages.length) {
    renderFeedAppend(feedRendered, FEED_REVEAL_STEP)
    return true
  }
  if (feedHasMore && !feedLoading) {
    fetchFeed(true)
    return true
  }
  return false
}

function feedFillPane() {
  if (mcSignal?.aborted || currentTab !== 'feed' || activeThread) return
  const el = document.getElementById('hs-mc-messages')
  if (!el?.clientHeight || !el.querySelector('.hs-feed-loader') || el.scrollHeight - el.clientHeight >= 100) return
  if (feedMore()) requestAnimationFrame(feedFillPane)
}

// Append-only render for infinite scroll. A full renderFeed() here rebuilt all
// 150 rows (tearing down and re-fetching every embed iframe) and reset
// scrollTop to 0 — yanking the reader to the top on every "load more". Only
// the newly-fetched rows get built; scroll position is never touched.
function renderFeedAppend(startIndex, step = Infinity) {
  if (typeof imgViewOpen === 'function' && imgViewOpen()) return // a full-size picture owns the pane
  if ((typeof activeProfileCard !== 'undefined' && activeProfileCard) || hsPanePanelOpen()) return
  if (activeThread) return
  const msgsEl = document.getElementById('hs-mc-messages')
  if (!msgsEl) return
  const newItems = feedMessages.slice(startIndex, startIndex + step)
  feedRendered = startIndex + newItems.length
  msgsEl.querySelector('.hs-feed-loader')?.remove()
  if (newItems.length > 0) {
    const frag = document.createDocumentFragment()
    for (let i = 0; i < newItems.length; i++) {
      const div = buildFeedMessageDiv(newItems[i])
      // Continue the full render's 1-based zebra parity from startIndex.
      if (zebraEnabled && (startIndex + i + 1) % 2 === 0) div.classList.add('hs-mc-zebra', 'hs-zebra')
      frag.appendChild(div)
    }
    msgsEl.appendChild(frag)
  }
  if (feedHasMore || feedRendered < feedMessages.length) {
    const loader = document.createElement('div')
    loader.className = 'hs-mc-empty hs-feed-loader'
    loader.textContent = t('mc_social_scroll_more')
    msgsEl.appendChild(loader)
  }
  if (typeof resolvePendingFeedEmbeds === 'function') resolvePendingFeedEmbeds(msgsEl)
}

// A feed post's author link. A twitch author whose id chat has already
// resolved gets the same paint (HeatSync first, then 7TV) their name wears in
// chat and in a quoted post — one precedence everywhere, so a name never looks
// different on his own post than when he is tagged. Anyone else, or an id not
// resolved yet, keeps the plain colour; the lookup is queued so the next render
// has it. Native (no-platform) and kick/yt authors stay plain: knownUserIds is
// twitch-space only, and a bare name could belong to a different chatter.
function feedAuthorLink(m) {
  const name = m.username || 'anon'
  const lower = name.toLowerCase()
  // user_id + platform from the post itself name the paint id; user_color is
  // already the right colour for a feed row (null = none → the shared palette).
  const p = hsNameParts({ name, userId: m.user_id, platform: m.platform, colour: m.user_color, login: lower })
  const cls = `hs-feed-user hs-mc-user${p.cls ? ` ${p.cls}` : ''}`
  // data-uid stays twitch-id-space only (ID-SPACE SAFETY, paints.js); the
  // namespaced kick_/yt_ ids ride data-hs-nuid in p.attrs
  const uidAttr = hsNameIsTwitchSpace(p.uid) ? ` data-uid="${escapeHtml(p.uid)}"` : ''
  return `<a href="https://heatsync.org/user/${encodeURIComponent(m.username)}" target="_blank" rel="noopener noreferrer" class="${cls}" data-username="${escapeHtml(lower)}" data-platform="${escapeHtml(m.platform || '')}"${uidAttr}${p.attrs} style="${escapeHtml(p.style)}">${p.inner}${bidiClosers(name)}</a>`
}

// an anonymous post's per-thread id (the site's client/utils/poster-id.js): one of the ansi colours picked
// from the id, never black
const HS_POSTER_COLORS = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'fg']
function feedPosterIdHtml(m) {
  const id = String(m.poster_id ?? '')
  if (!/^[a-z0-9]{4,8}$/.test(id)) return ''
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  const op = m.poster_op === true ? ' <b>op</b>' : ''
  return ` <span class="hs-poster-id" style="color:var(--hs-${HS_POSTER_COLORS[h % HS_POSTER_COLORS.length]})">id:${id}${op}</span>`
}

function buildFeedMessageDiv(m, opUsername) {
  const div = document.createElement('div')
  div.className = 'hs-feed-msg'
  // Feed posts never ran mention detection — a post saying your name showed
  // as a plain row while the same text in chat went mention-red. Same
  // isMention pipeline (aliases incl. heatsync name, blocked-sender gate).
  try {
    if (
      typeof isMention === 'function' &&
      !isOwnFeedPost(m) &&
      isMention({ user: m.username || '', text: String(m.content || ''), platform: 'heatsync' })
    )
      div.classList.add('mention')
  } catch (_) {}
  div.dataset.msgId = m.base36_id

  const time = formatRelativeTime(m.created_at)
  const rawAvatar = m.profile_image_url || m.twitch_profile_pic || m.kick_profile_pic || ''
  const avatarUrl = safeUrl(rawAvatar)
  // Number() coercion is the guard: a non-numeric server value (e.g. a string)
  // would slip past getHeatDisplay's NaN comparisons and reach innerHTML
  // verbatim via formatHeat. Mirrors heatSpanHtml.
  const heat = Number(m.heat) || 0
  const replies = Number(m.reply_count) || 0
  // renderFeedContent sanitizes via escapeHtml + emote ref escaping
  const content = renderFeedContent(m.content, m.emote_refs)

  // Thread link: >>id — always expands thread inline (never navigates away)
  const shortId = (m.base36_id || '').replace(/^0+/, '') || '0'
  const inThread = !!opUsername
  const linkId = escapeHtml(m.base36_id || '')
  const threadLink = inThread
    ? `<span class="hs-feed-thread-link hs-quote-insert" data-quote-id="${escapeHtml(shortId)}" data-id="${linkId}" style="color:var(--hs-mention);cursor:pointer">${escapeHtml(shortId)}</span>`
    : `<span class="hs-feed-thread-link hs-thread-toggle" data-id="${linkId}" style="cursor:pointer">&gt;&gt;${escapeHtml(shortId)}</span>`

  // Post type tag: [OP] red = original post, [OP] magenta = OP replying in own thread, [RE] = reply
  const isOp = m.is_op != null ? !!m.is_op : !m.reply_to || m.reply_to === ''
  const isThreadOp =
    m.is_thread_op != null
      ? !!m.is_thread_op
      : opUsername && m.reply_to && m.username?.toLowerCase() === opUsername.toLowerCase()
  const typeTag = isThreadOp
    ? '<span class="hs-feed-tag hs-feed-tag-mop">[OP]</span>'
    : isOp
      ? '<span class="hs-feed-tag hs-feed-tag-op">[OP]</span>'
      : '<span class="hs-feed-tag hs-feed-tag-re">[RE]</span>'

  // Anonymity is "no user", not "no platform" — native heatsync posts have a
  // user_id but no platform (only twitch/kick/youtube-origin posts carry one).
  // Gating on platform wrongly anonymized native posts. Mirrors heatsync.org's
  // message-element renderer (`!user_id || display_name === 'Anonymous'`).
  const isAnon = !m.user_id || m.username === 'Anonymous'

  // Platform badge via platformMark; native heatsync posts carry no platform, so no badge
  const feedMark = m.platform ? platformMark(m.platform) : null
  const platBadge = feedMark ? platformFeedTagHtml(feedMark) : ''

  const timeHtml = window._hsTimestampsEnabled !== false ? `<span class="hs-feed-time">${escapeHtml(time)}</span>` : ''

  // All dynamic values sanitized: avatarUrl via encodeURIComponent,
  // username/time via escapeHtml, color via sanitizeColor, content via renderFeedContent
  const hd = getHeatDisplay(heat)
  if (hd) {
    let rowStyle = `border-left:${hd.borderWidth}px solid ${hd.border};`
    if (hd.bg) rowStyle += `background:${hd.bg};`
    div.setAttribute('style', rowStyle)
  }
  const isReply = !!m.reply_to
  const heatStyle = hd ? getHeatNumberStyle(heat, isReply) : ''
  const heatDeg = hd?.suffix ? '<span class="hs-heat-deg">°</span>' : ''
  const heatSpan = hd
    ? `<span class="hs-feed-stat hs-feed-heat" style="${heatStyle}"><span class="hs-heat-n">${formatHeat(heat)}</span>${heatDeg}</span>`
    : ''
  // Not inside a thread: there the >>id is the way in, and a 💬N that
  // toggled the thread closed just dumped you back on the feed.
  const repliesSpan =
    replies > 0 && !inThread
      ? `<span class="hs-feed-stat hs-feed-replies" title="${escapeHtml(t('mc_social_replies_title'))}">↪︎${replies}</span>`
      : ''
  const stats = [heatSpan, feedUpvoteHtml(m), repliesSpan].filter(Boolean).join(' ')
  const statsHtml = stats ? ` ${stats}` : ''

  const anonAvatar = avatarsEnabled
    ? `<img class="hs-feed-avatar" src="https://heatsync.org/anon.webp" alt="" loading="lazy">`
    : ''
  const userAvatar = avatarsEnabled
    ? avatarUrl
      ? `<img class="hs-feed-avatar" src="${escapeHtml(avatarUrl)}" alt="" loading="lazy" data-fallback-anon="1">`
      : anonAvatar
    : ''
  const tripcodeHtml = m.tripcode ? `<span class="hs-tripcode">${escapeHtml(m.tripcode)}</span>` : ''
  const userHtml = isAnon
    ? `${anonAvatar}<span class="hs-feed-user" style="color:var(--hs-fg)">${t('mc_social_anonymous')}</span>${feedPosterIdHtml(m)}${tripcodeHtml}`
    : `${userAvatar}${feedAuthorLink(m)}${tripcodeHtml}`

  // Media/embeds (img, video, iframe) — values inside are pre-sanitized via escapeHtml/safeUrl/sanitizeEmbedId
  const mediaHtml = buildFeedMediaHtml(m)
  // All interpolated parts are pre-sanitized: the meta fields via escapeHtml/safeUrl/
  // sanitizeColor/sanitizeEmbedId, and `content` via renderFeedContent (which neutralizes
  // literal '<' in the server payload, closing the server-HTML-trust vector).
  div.innerHTML = `${timeHtml}${threadLink}${typeTag}${platBadge}${userHtml}${statsHtml}: <span class="hs-feed-body">${content}${bidiClosers(m.content)}</span>${mediaHtml}${feedQuotedHtml(m)}${feedReactionsHtml(m)}`
  feedEngageWire(div, m)

  // Wire host-CSP-safe fallbacks for avatar/media error handlers (no inline onerror=).
  attachFeedFallbacks(div)

  // Click >>id to expand/collapse thread inline — never leaves the stream
  // If this post is a reply, open the parent thread and highlight this post
  const threadLinkEl = div.querySelector('.hs-thread-toggle')
  if (threadLinkEl) {
    threadLinkEl.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      const threadId = m.reply_to || m.base36_id
      const highlightId = m.reply_to ? m.base36_id : null
      toggleThread(threadId, highlightId)
    })
  }
  // The reply count is a readout, not a door: >>id above is the one way in.

  // Click >>id post-links in message content
  div.querySelectorAll('.hs-post-link').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      const targetId = link.dataset.id
      if (!targetId) return
      // Find the target in feedMessages to determine its thread
      const target = feedMessages.find((f) => f.base36_id === targetId)
      const threadId = target ? target.reply_to || target.base36_id : targetId
      if (!activeThread) threadReturnTab = null // opened from the feed → back to feed
      openThread(threadId, targetId)
    })
  })

  // Stash the message object so the universal right-click handler (input.js)
  // can build the follow/block/edit/delete menu for this post.
  div._hsFeedMsg = m
  // Show edited badge if message was edited
  if (m.edited_at && !div.querySelector('.hs-feed-edited')) {
    const body = div.querySelector('.hs-feed-body')
    if (body) {
      const badge = document.createElement('span')
      badge.className = 'hs-feed-edited'
      badge.textContent = ` ${t('mc_social_edited')}`
      badge.style.cssText = 'color:var(--hs-fg);font-size:13px;margin-left:4px;'
      body.appendChild(badge)
    }
  }

  // Click post ID in thread view → insert >>id into input
  const quoteEl = div.querySelector('.hs-quote-insert')
  if (quoteEl) {
    quoteEl.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      const qid = quoteEl.dataset.quoteId
      if (!qid) return
      const input = document.getElementById('hs-mc-input')
      if (!input) return
      const quote = `>>${qid} `
      // always at the END: focus() restores the old caret (often mid-line), and
      // repeated clicks would otherwise stack quotes at that spot
      if (wysiwygEnabled) {
        input.focus()
        cursorToEnd(input)
        document.execCommand('insertText', false, quote)
      } else {
        input.value += quote
        input.focus()
        input.selectionStart = input.selectionEnd = input.value.length
      }
    })
  }

  return div
}

// Format text with markdown-style syntax (matches heatsync.org rendering)
// Must be called AFTER escapeHtml — operates on escaped HTML strings
function formatText(html) {
  // Greentext: >text< (escaped as &gt;text&lt;)
  html = html.replace(/(&gt;)([^<>&]+)(&lt;)/g, '<span class="hs-greentext">&gt;$2&lt;</span>')
  // Inline code: `text`
  html = html.replace(/`([^`]+)`/g, '<code class="hs-inline-code">$1</code>')
  // Bold: **text** or __text__
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  html = html.replace(/__(.+?)__/g, '<strong>$1</strong>')
  // Italic: *text* or _text_ (not if part of bold)
  html = html.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '<em>$1</em>')
  html = html.replace(/(?<!_)_(?!_)(.+?)(?<!_)_(?!_)/g, '<em>$1</em>')
  // Strikethrough: ~~text~~
  html = html.replace(/~~(.+?)~~/g, '<del>$1</del>')
  // Spoilers: ||text||
  html = html.replace(/\|\|(.+?)\|\|/g, '<span class="hs-spoiler">$1</span>')
  return html
}

const _feedEmoteRegexCache = new Map()
// Render one feed emote with the SAME wrapper structure chat uses, so
// right-click block/unblock works (queryEmoteWrappers matches
// .hs-mc-emote-wrapper[data-emote-name], findEmoteTarget reads data-state).
// Bare <img> rendered the emote but left it un-blockable — toast fired, image stayed.
function renderFeedEmote(name, url, source, hash, cwCat) {
  const dn = escapeHtml(name)
  // CW-hidden wins over everything else, same as chat (emotes.js
  // emote.cw / hsOwnCwHiddenCat): a filter-flagged emote must never render as
  // an <img> in feed/thread just because it slipped past the blocked check.
  // No url either way, so paint the same dashed-cyan labeled box chat uses.
  if (cwCat) {
    const cw = escapeHtml(cwCat)
    return `<span class="hs-mc-emote-wrapper hs-mc-emote-cw" data-emote-name="${dn}" data-cw="${cw}" data-state="cw" title="${dn}">${cw}</span>`
  }
  // Blocked → dashed box (transparent px), never the real image. Matches chat's
  // blocked branch so the block actually hides the emote on re-render.
  if (typeof emoteIsBlocked === 'function' ? emoteIsBlocked(name, { hash, url }) : blockedEmoteNames.has(name)) {
    return `<span class="hs-mc-emote-wrapper hs-state-blocked" data-emote-name="${dn}" data-state="blocked" data-source="heatsync"><img src="${HS_TRANSPARENT_PX}" alt="${dn}" title="${dn}" class="hs-mc-emote hs-emote-blocked" style="width:var(--hs-emote-size,32px);height:var(--hs-emote-size,32px)" data-emote-name="${dn}" data-state="blocked" data-source="heatsync"></span>`
  }
  const sanitizedUrl = escapeHtml(safeUrl(url))
  const src = escapeHtml(source || 'unknown')
  const state = typeof getEmoteState === 'function' ? getEmoteState(name, source) : 'global'
  const hashAttr = hash ? ` data-emote-hash="${escapeHtml(hash)}"` : ''
  return `<span class="hs-mc-emote-wrapper hs-state-${state}" data-emote-name="${dn}" data-emote-url="${sanitizedUrl}" data-state="${state}" data-source="${src}"${hashAttr}><img src="${sanitizedUrl}" alt="${dn}" title="${dn}" class="hs-mc-emote hs-emote-${state}" data-emote-name="${dn}" data-state="${state}" data-source="${src}" loading="lazy" decoding="async"></span>`
}

function renderFeedContent(content, emoteRefs) {
  if (!content) return ''
  // Content is ALREADY HTML-escaped by the server (sanitizeUserInput on store).
  // We do NOT full-escape again — that would double-encode `&` and break the
  // server's `&gt;&gt;id` post-link syntax. But the server is a trust boundary:
  // a MITM or a server-side sanitizer bypass could deliver raw `<img onerror=…>`
  // straight into innerHTML below. Defense in depth: neutralize any LITERAL `<`
  // (legit escaped content has none — it uses `&lt;`), which makes a raw tag
  // impossible to form while leaving entities and `>>id` untouched. No parser,
  // so no mXSS/parser-differential bypass like a DOM sanitizer can have.
  let html = String(content).replace(/</g, '&lt;')
  // Linkify URLs FIRST so text-formatting can't split them on '_' or eat path chars.
  // Single regex pass with alternation: full https:// URLs OR bare domains.
  // (?<![\/\w.]) on the bare-domain branch prevents matching inside an already-linkified URL path.
  if (linksEnabled) {
    html = html.replace(/(https?:\/\/[^\s<"]+|(?<![/\w.])[a-z0-9-]+(?:\.[a-z0-9-]+)+\/[^\s<"]*)/gi, (match) => {
      // `match` is already server-escaped (renderFeedContent runs on
      // pre-escaped content) — re-escaping turned &amp; into &amp;amp; (broken
      // href param + visible &amp;). The regex excludes <"/space so it's
      // attribute-safe verbatim. Only add the protocol for a bare domain.
      const url = /^https?:\/\//i.test(match) ? match : `https://${match}`
      return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="hs-mc-link hs-link">${match}</a>`
    })
    // Partial/defanged links ("watch?v=…", "heatsync (dot) org") — same
    // post-pass chat rows use; skips the anchors built above.
    html = linkifyPartialLinks(html)
  }
  // Text formatting (bold, italic, spoilers, etc.) — skip <a>...</a> blocks so URL underscores aren't italicized.
  {
    const parts = html.split(/(<a\s[^>]*>[^<]*<\/a>)/i)
    html = parts.map((part, i) => (i % 2 === 1 ? part : formatText(part))).join('')
  }
  // Parse >>id post-links (like website does)
  html = html.replace(/(?:&gt;&gt;|>>)(\w{1,6})/g, (_match, id) => {
    const paddedId = id.padStart(6, '0')
    const displayId = id.replace(/^0+/, '') || '0'
    return `<span class="hs-post-link" data-id="${paddedId}" style="cursor:pointer">&gt;&gt;${displayId}</span>`
  })

  // Parse @mentions — outsideTags skips whole <a>…</a> spans, not just tags: an "@name" or a "#word" inside a
  // link the pass above built (".../#executive-summary", "x.com/@name") is the address's, and an anchor
  // inside an anchor makes the browser close the outer link there, cutting it.
  // Match site's pattern: @username with 1-25 word chars
  html = outsideTags(html, /@([\w]{1,25})\b/g, (_m, name) => {
    const lower = name.toLowerCase()
    const isSelf = hsCurrentUsername === lower
    const href = `https://heatsync.org/user/${encodeURIComponent(name)}`
    // your own mention keeps its inverted plate; everyone else's name
    // wears the colour + paints they wear everywhere (looked up by name).
    if (isSelf)
      return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="hs-mention self" data-username="${escapeHtml(lower)}">@${escapeHtml(name)}</a>`
    const p = hsNameParts({ name: `@${name}`, login: lower, resolve: true })
    return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="hs-mention${p.cls ? ` ${p.cls}` : ''}" data-username="${escapeHtml(lower)}"${p.attrs} style="${escapeHtml(p.style)}">${p.inner}</a>`
  })

  // Parse #hashtags — site pattern: leading letter, 2-30 chars total. Same link rule as chat rows: a link-shaped
  // word is never tagged, so its text stays whole when the links setting is off.
  // (?<!&) — the text is already escaped; don't tag #x27 inside &#x27; etc.
  html = outsideTags(html, /(?<!&)#([a-zA-Z][a-zA-Z0-9_]{1,29})\b/g, (m, tag, at, str) => {
    if (hashtagWordIsLink(str, at)) return m
    return `<a href="https://heatsync.org/feed/tags/${encodeURIComponent(tag)}" target="_blank" rel="noopener noreferrer" class="hs-hashtag" data-tag="${escapeHtml(tag)}">#${escapeHtml(tag)}</a>`
  })

  // Render emote refs as inline images (AFTER linkification so img tags aren't corrupted)
  // emote_refs can be { name: url } or { name: { url, hash, name, provider } }
  if (emoteRefs && typeof emoteRefs === 'object') {
    for (const [name, val] of Object.entries(emoteRefs)) {
      // Server-enriched refs may carry a cw stub (`cw`, string category, no
      // url) or a `cw_cats` array (7tv's own flag as `nsfw`) gated by the
      // viewer's own viewer_show_* toggles — same two shapes background.js's
      // get_sender_emotes stub + emotes.js's hsOwnCwHiddenCat handle for chat.
      // cwCatsOf (lib/emote-cw.js) reads either spelling into hsOwnCwHiddenCat's cwCats.
      const cwCat =
        typeof val === 'object' && val
          ? (typeof val.cw === 'string' && val.cw) ||
            (typeof hsOwnCwHiddenCat === 'function' ? hsOwnCwHiddenCat({ cwCats: cwCatsOf(val) }) : '')
          : ''
      const url = safeUrl(typeof val === 'string' ? val : val?.url)
      if (!url && !cwCat) continue
      const source = typeof val === 'object' ? val?.provider || 'heatsync' : 'heatsync'
      const hash = typeof val === 'object' ? val?.hash : ''
      const escaped = escapeHtml(name)
      const cacheKey = escaped
      let re = _feedEmoteRegexCache.get(cacheKey)
      if (!re) {
        // Match the emote name as a whole WHITESPACE-DELIMITED token, not via
        // `\b`: emote names routinely contain non-word chars (`fern(sousounofrieren)`,
        // `non-web_source`), and `\b` fails around `(`/`)` so a parenthesized name
        // never matched — it rendered as plain text. `(?<!\S)…(?!\S)` binds to
        // spaces/string-ends instead, and won't imagify a name embedded inside a
        // larger token (e.g. `meme` inside `frierenstuckinamimic(meme)`).
        // Also accept an optional trailing `(source)` disambiguation qualifier so
        // a bare-name ref key still matches the alias-qualified body the site emits.
        const body = escaped.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        re = new RegExp(`(?<!\\S)${body}(?:\\([^)\\s]*\\))?(?!\\S)`, 'g')
        _feedEmoteRegexCache.set(cacheKey, re)
        if (_feedEmoteRegexCache.size > 500) _feedEmoteRegexCache.delete(_feedEmoteRegexCache.keys().next().value)
      }
      html = html.replace(re, renderFeedEmote(name, url, source, hash, cwCat))
    }
  }

  // A word the post shipped no ref for. A post has no room (emote law: no room, no room rule), so
  // it is a global or it is text: never the open chat tab's emote (the same post drew a different
  // picture per tab), never yours (your emote on their post).
  {
    const refNames = emoteRefs && typeof emoteRefs === 'object' ? new Set(Object.keys(emoteRefs)) : null
    const parts = html.split(/(<[^>]+>)/)
    html = parts
      .map((part, i) => {
        if (i % 2 === 1) return part // inside an HTML tag — skip
        return part.replace(/\S+/g, (word) => {
          if (refNames?.has(word)) return word // already rendered above
          // Site emits alias-qualified names (`fern(sousounofrieren)`) to
          // disambiguate collisions — the emote itself is the bare `fern`. Look up
          // the bare form when the qualified token misses.
          const bare = word.replace(/\([^)\s]*\)$/, '')
          if (bare !== word && refNames?.has(bare)) return word // handled by emote_refs pass
          const em = emoteCache.get(word) || (bare !== word ? emoteCache.get(bare) : null)
          // A blocked emote the caches no longer hold is still boxed (don't leak the name). One
          // they do hold is judged by its own key in renderFeedEmote, so blocking one W never
          // boxes another.
          if (
            !em &&
            typeof blockedEmoteNames !== 'undefined' &&
            (blockedEmoteNames.has(word) || blockedEmoteNames.has(bare))
          ) {
            return renderFeedEmote(word, '', 'heatsync', '')
          }
          // a global the viewer's own content toggles hide (cwCats) is boxed, as in chat
          if (em) {
            const cwCat = typeof hsOwnCwHiddenCat === 'function' ? hsOwnCwHiddenCat(em) : ''
            if (cwCat) return renderFeedEmote(word, '', em.source || 'heatsync', em.hash || '', cwCat)
          }
          if (!em?.url || !/^https:\/\//.test(em.url)) return word
          return renderFeedEmote(word, em.url, em.source, em.hash)
        })
      })
      .join('')
  }
  return html
}

function formatRelativeTime(isoDate) {
  if (!isoDate) return ''
  return formatRelativeMs(Date.now() - new Date(isoDate).getTime())
}

function formatRelativeMs(diff) {
  if (diff < 0) return 'now'
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'now'
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  return `${days}d`
}

// Every stamp the panel draws = the wall-clock time, local, in the clock the viewer picked in the clock row
// (settings › timestamps): HH:MM, or h:MMam / h:MMpm. A clock time, not a relative age. A past message's clock time
// never changes, so no periodic refresh is needed. Anything that shows a time of day goes through here, so
// the pick holds wherever a stamp is drawn (chat rows, the stream summary, search results, the profile card).
function formatTimeFromTs(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  if (getSetting('timestampFormat') === '12h') {
    let h = d.getHours() % 12
    if (h === 0) h = 12
    return `${h}:${String(d.getMinutes()).padStart(2, '0')}${d.getHours() >= 12 ? 'pm' : 'am'}`
  }
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

// Feed + thread media URLs are origin-relative (/uploads/...) — the ext renders
// cross-origin, so a relative src silently 404s against twitch.tv/kick.com AND
// safeUrl() throws on relative URLs (dropping the image). Prefix in place;
// absolute URLs pass through untouched. Called from buildFeedMediaHtml (the
// render chokepoint) so every surface — feed, thread, /search/logs — is covered.
function _absolutizeThreadMedia(m) {
  if (!m) return
  for (const k of ['media_url', 'thumbnail_url']) {
    if (typeof m[k] === 'string' && m[k].startsWith('/')) m[k] = `https://heatsync.org${m[k]}`
  }
  if (Array.isArray(m.media)) {
    for (const med of m.media) {
      if (!med) continue
      for (const k of ['url', 'thumbnail_url']) {
        if (typeof med[k] === 'string' && med[k].startsWith('/')) med[k] = `https://heatsync.org${med[k]}`
      }
    }
  }
}

// Open thread view — replaces feed with OP + replies + reply input
async function openThread(msgId, highlightId) {
  // Instant paint from the feed cache when the OP is in it; the /api/thread
  // fetch below replaces it with the authoritative copy either way. The cache
  // only holds the newest ~150 OPs, so a >>ref clicked from chat routinely
  // misses — the thread MUST render from the fetch alone, never the cache.
  const op = feedMessages.find((m) => m.base36_id === msgId)
  const thread = { id: msgId, op: op || null, replies: [], loading: true, highlightId: highlightId || null }
  activeThread = thread
  feedThreadSync(msgId)
  renderFeed()
  _renderFeedReplyChip(thread)
  if (typeof showInputBar === 'function') showInputBar()
  // Land ready to type — entering a thread is an intent to read AND reply.
  document.getElementById('hs-mc-input')?.focus()

  const resp = await apiFetch(`/api/thread/${encodeURIComponent(msgId)}`)
  // Bail if the user closed this thread or opened another during the fetch —
  // otherwise the unconditional writes below throw on null (closeThread /
  // remote-delete) or paint thread A's replies under thread B's header.
  if (activeThread !== thread) return
  if (resp.ok && resp.data?.original) {
    const original = resp.data.original
    // Clicked a >>ref that points at a reply: reroot to its thread so the OP
    // and siblings show, with the clicked post highlighted. One hop only —
    // roots carry no reply_to, so this can't loop.
    if (original.reply_to && original.reply_to !== msgId) {
      openThread(original.reply_to, highlightId || msgId)
      return
    }
    _absolutizeThreadMedia(original)
    thread.op = original
    feedHeatClick(original) // once per open: a reroot above returned before this
    // /api/thread pages newest-first; the view reads top-down chronological.
    thread.replies = (resp.data.replies || []).slice().reverse()
    for (const r of thread.replies) _absolutizeThreadMedia(r)
  } else if (!thread.op) {
    // No cached OP and the fetch failed/404'd — without this flag the view
    // renders as a bare "no replies yet" with no post at all.
    thread.error = true
  }
  thread.loading = false

  if (thread.op) feedBookmarksLoad([thread.op, ...thread.replies])
  renderFeed()
  // Re-render the chip: the fetched OP corrects [OP]/[RE] state for threads
  // that weren't in the feed cache when the chip first painted.
  _renderFeedReplyChip(thread)

  // Scroll to and highlight the target post
  if (highlightId) {
    const msgsEl = document.getElementById('hs-mc-messages')
    const target = msgsEl?.querySelector(`[data-msg-id="${highlightId}"]`)
    if (target) {
      target.scrollIntoView({ behavior: 'instant', block: 'center' })
      target.classList.add('hs-post-highlight')
      cleanup.setTimeout(() => target.classList.remove('hs-post-highlight'), 1000)
    }
  }
}

function closeThread() {
  activeThread = null
  feedThreadSync(null)
  _clearFeedReplyChip()
  renderFeed()
}

// Reply-state chip shown above input bar when in thread view.
// [OP] magenta if you are the thread OP, [RE] cyan otherwise.
// Mirrors the [OP]/[RE] tag system from feed posts so click-to-reply
// has the same visual language as the rendered output.
function _renderFeedReplyChip(thread) {
  document.getElementById('hs-mc-feed-reply-chip')?.remove()
  if (!thread?.id) return
  const bar = document.getElementById('hs-mc-inputbar')
  if (!bar) return

  const chip = document.createElement('div')
  chip.id = 'hs-mc-feed-reply-chip'
  chip.className = 'hs-mc-feed-reply-chip'

  const opUser = thread.op?.username?.toLowerCase() || ''
  const isOwnOp = !!(hsCurrentUsername && opUser && hsCurrentUsername.toLowerCase() === opUser)

  const tag = document.createElement('span')
  tag.className = isOwnOp ? 'hs-feed-tag hs-feed-tag-mop' : 'hs-feed-tag hs-feed-tag-re'
  tag.textContent = isOwnOp ? '[OP]' : '[RE]'
  chip.appendChild(tag)

  const ref = document.createElement('span')
  ref.className = 'hs-mc-feed-reply-ref'
  const rawId = thread.op?.base36_id || thread.id || ''
  const displayId = String(rawId).replace(/^0+/, '') || '0'
  ref.textContent = ` ${t('mc_social_replying_to', [displayId])}`
  chip.appendChild(ref)

  const cancel = hsXButton('hs-mc-feed-reply-cancel hs-x-inline', t('mc_social_leave_thread'), (e) => {
    e.preventDefault()
    closeThread()
  })
  cancel.title = t('mc_social_leave_thread')
  chip.appendChild(cancel)

  bar.insertBefore(chip, bar.firstChild)
}

function _clearFeedReplyChip() {
  document.getElementById('hs-mc-feed-reply-chip')?.remove()
}

function toggleThread(msgId, highlightId) {
  if (activeThread && activeThread.id === msgId && !highlightId) {
    closeThread()
  } else {
    if (!activeThread) threadReturnTab = null // opened from a feed row → back to feed
    openThread(msgId, highlightId)
  }
}

// Render the thread view (OP + replies + back button)
function renderThreadView(msgsEl) {
  const at = activeThread
  isProgrammaticScroll = true
  msgsEl.textContent = ''
  const frag = document.createDocumentFragment()
  let zebraCount = 0

  if (at.op) {
    const opDiv = buildFeedMessageDiv(at.op, at.op?.username)
    opDiv.classList.add('hs-thread-op')
    if (zebraEnabled && ++zebraCount % 2 === 0) opDiv.classList.add('hs-mc-zebra', 'hs-zebra')
    frag.appendChild(opDiv)
  }

  const container = document.createElement('div')
  container.className = 'hs-thread-container'
  container.dataset.thread = at.id

  if (at.loading) {
    const loading = document.createElement('div')
    loading.className = 'hs-mc-empty'
    loading.textContent = t('common_loading')
    loading.style.fontSize = '13px'
    container.appendChild(loading)
  } else if (at.error) {
    const err = document.createElement('div')
    err.className = 'hs-mc-empty'
    err.textContent = t('mc_social_thread_unavailable')
    err.style.fontSize = '13px'
    container.appendChild(err)
  } else if (at.replies.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'hs-mc-empty'
    empty.textContent = t('mc_social_no_replies')
    empty.style.fontSize = '13px'
    container.appendChild(empty)
  } else {
    for (const r of at.replies) {
      const replyDiv = buildFeedMessageDiv(r, at.op?.username)
      replyDiv.classList.add('hs-thread-reply')
      if (r.is_thread_op) replyDiv.classList.add('is-thread-op')
      if (zebraEnabled && ++zebraCount % 2 === 0) replyDiv.classList.add('hs-mc-zebra', 'hs-zebra')
      container.appendChild(replyDiv)
    }
  }
  frag.appendChild(container)
  msgsEl.appendChild(frag)

  isProgrammaticScroll = true
  msgsEl.scrollTop = 0
  requestAnimationFrame(() => {
    isProgrammaticScroll = false
  })

  if (typeof resolvePendingFeedEmbeds === 'function') resolvePendingFeedEmbeds(msgsEl)
}

// Plain-text dump of the current thread view (OP + all replies). Used by the
// universal right-click menu's "copy thread" item. Walks rendered DOM so
// emote <img alt> + already-escaped content come out as a user would read them.
function getActiveThreadCopyText() {
  const opDiv = document.querySelector('.hs-thread-op')
  if (!opDiv) return null
  const container = document.querySelector('.hs-thread-container')
  const rows = [opDiv, ...(container ? container.querySelectorAll(':scope > .hs-thread-reply') : [])]
  const lines = []
  for (const div of rows) {
    const tag = div.querySelector('.hs-feed-tag')?.textContent?.trim() || ''
    const userEl = div.querySelector('.hs-feed-user')
    const user = userEl?.textContent?.trim() || 'anonymous'
    const id = div.dataset?.msgId ? ` >>${div.dataset.msgId.replace(/^0+/, '') || '0'}` : ''
    const body = _extractFeedBodyText(div.querySelector('.hs-feed-body'))
    lines.push(`${tag ? `${tag} ` : ''}${user}${id}: ${body}`)
  }
  return lines.join('\n')
}

function _extractFeedBodyText(root) {
  if (!root) return ''
  const parts = []
  const walk = (node) => {
    if (node.nodeType === 3) {
      parts.push(node.textContent)
      return
    }
    if (node.nodeType !== 1) return
    if (node.classList?.contains('hs-feed-edited')) return
    if (node.tagName === 'BR') {
      parts.push('\n')
      return
    }
    if (node.tagName === 'IMG' && node.alt) {
      parts.push(node.alt)
      return
    }
    for (const c of node.childNodes) walk(c)
  }
  for (const c of root.childNodes) walk(c)
  return parts
    .join('')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .trim()
}

// ── feed emote vouching ──
// A feed post is read by people who do not own the sender's emotes, and the
// server stores only what the body says. Without emote_refs every 7TV/FFZ/BTTV
// word in a post (an FFZ pick from the composer's search, say) rendered as
// plain text for everyone but the sender. buildEmoteRefs is the site's own
// builder (src/lib/emote-refs.js, byte copy), so a post from here vouches the
// same way a post from heatsync.org does.
//
// Sources, in the law's order for a line with no room: a pick made in this very
// message (the box's own draft; url-only ref, no hash yet), then yours, then globals. A
// known emote with a real inventory hash goes through emotesMap so it keeps the
// hash; anything else is registered as a url-only catalog ref. The server drops
// a ref it dislikes, never the post, and the sanitizer re-checks every url.
const FEED_REF_HASH_RE = /^[a-f0-9]{8,64}$/i
function buildFeedEmoteRefs(text, from, quoted) {
  if (!text) return null
  const owned = new Map()
  const names = new Set()
  const box = {} // this post's own: a name registered for an earlier post can never vouch this one
  const reg = (e) => registerRemoteEmoteRef(e, box)
  for (const word of String(text).split(/\s+/)) {
    if (!word) continue
    names.add(word)
    if (word.length > 1 && word.endsWith('0')) names.add(word.slice(0, -1))
  }
  for (const name of names) {
    // a pick made in THIS message, in the box it was written in; a post built from elsewhere has none
    const held = from ? heldPick(name, from) : null
    const pick = held && (held[0] || held[1])
    if (pick?.url && /^https:/i.test(pick.url)) {
      reg({ name, url: pick.url, provider: pick.provider, zeroWidth: !!pick.zeroWidth })
      continue
    }
    // a post has no room (yours, then globals); a quoted chat line is its room's words, never yours
    const e = quoted ? lookupPublicEmote(name) : viewerPersonalEmotes.get(name) || emoteCache.get(name)
    if (!e?.url || !/^https:/i.test(e.url)) continue
    const provider = e.source || e.provider
    if (typeof e.hash === 'string' && FEED_REF_HASH_RE.test(e.hash)) {
      owned.set(name, { ...e, name, provider })
    } else {
      reg({ name, url: e.url, provider, zeroWidth: !!e.zeroWidth, width: e.width, height: e.height })
    }
  }
  const refs = buildEmoteRefs(text, owned, undefined, box)
  return Object.keys(refs).length ? refs : null
}

// "45s", "3m": the wait a refused post with no account was given
function hsWaitWords(seconds) {
  const s = Math.max(1, Math.ceil(Number(seconds) || 0))
  return s < 90 ? `${s}s` : `${Math.ceil(s / 60)}m`
}

/**
 * Why a feed post was refused, in the reader's words. A post with no account that came too fast
 * (server lib/anon-post-pace.ts: code anon_slow_down) says how long to wait. A reply to a thread an admin
 * has locked is a 403 with code thread_locked.
 */
function feedPostFailText(resp, fallbackKey) {
  if (resp?.status === 429 && resp.code === 'anon_slow_down') return t('mc_anon_slow_down', [hsWaitWords(resp.resetIn)])
  if (resp?.status === 429) return t('mc_social_slow_down')
  if (resp?.status === 409) return t('mc_social_duplicate')
  // an admin locked the thread: no more replies (server lib/thread-lock.ts)
  if (resp?.status === 403 && resp.code === 'thread_locked') return t('mc_thread_locked')
  return t(fallbackKey)
}

async function postFeedMessage(text, { topLevel = false, replyTo = null } = {}) {
  const input = document.getElementById('hs-mc-input')
  if (!input) return false

  // No account is fine: the post goes out as Anonymous (the server's pace, not a login, is the wall).
  // Extract pasted/uploaded media URL from content. The chat-tile flow
  // inserts /uploads/<file> as text into the input; the home-feed renderer
  // expects media_url as a separate field. Pull the first match out so it
  // renders as inline media on heatsync.org.
  let mediaUrl = null
  let mediaType = null
  const mediaMatch = text.match(
    /(?:https?:\/\/[^\s]*)?\/uploads\/([\w.-]+\.(jpg|jpeg|png|gif|webp|avif|mp4|webm|mov))(?:\?[^\s]*)?/i,
  )
  if (mediaMatch) {
    mediaUrl = mediaMatch[0].startsWith('/') ? mediaMatch[0] : new URL(mediaMatch[0]).pathname
    const ext = mediaMatch[2].toLowerCase()
    mediaType = /^(mp4|webm|mov)$/.test(ext) ? 'video' : 'image'
    text = text.replace(mediaMatch[0], '').replace(/\s+/g, ' ').trim()
  }

  const body = { content: text }
  const emoteRefs = buildFeedEmoteRefs(text, lawBox())
  if (emoteRefs) body.emote_refs = emoteRefs
  if (mediaUrl) {
    body.media_url = mediaUrl
    body.media_type = mediaType
  }
  // An explicit target wins over view state — /re replies to the last [OP]
  // you saw in chat, which is usually NOT the thread you happen to have open.
  if (replyTo) {
    body.reply_to = replyTo
  } else if (activeThread && !topLevel) {
    // In thread view, global input posts as a reply to the active thread —
    // unless the caller explicitly forced a top-level post (topLevel: /op's
    // whole purpose; it silently became a thread reply before this gate).
    body.reply_to = activeThread.id
  }

  const resp = await apiFetch('/api/messages', { method: 'POST', auth: true, body })
  if (resp.ok) {
    if (wysiwygEnabled) {
      input.innerHTML = ''
    } else {
      input.value = ''
    }
    pendingMessage = ''
    updateCharCount()
    hideInputBar()
    // Insert own post immediately from response (fetchFeed unreliable — service worker gets killed)
    const posted = resp.data?.message
    if (posted) {
      // OPs only in the following timeline — a reply posted from thread view
      // still lands in its thread (below), but must not leak into the feed.
      if (isOpMsg(posted) && !feedMessages.some((f) => f.base36_id === posted.base36_id)) {
        feedMessages.unshift(posted)
        if (feedMessages.length > 150) feedMessages.pop()
      }
      // If in thread view, append reply to the thread
      if (activeThread && activeThread.id === posted.reply_to) {
        if (!activeThread.replies.some((r) => r.base36_id === posted.base36_id)) {
          activeThread.replies.push(posted)
        }
        // Update OP reply count
        if (activeThread.op) activeThread.op.reply_count = (activeThread.op.reply_count || 0) + 1
        const parent = feedMessages.find((m) => m.base36_id === activeThread.id)
        if (parent) parent.reply_count = (parent.reply_count || 0) + 1
      }
    }
    if (currentTab === 'feed') renderFeed()
    // Echo your own post into chat, exactly as someone else's would appear.
    // The websocket new-message echo CANNOT do this: the optimistic unshift
    // above already put this id in feedMessages, so the ws handler's dedup
    // returns before it ever reaches injectInlineNotif (and it bails outright
    // when the feed tab was never opened). That's why /op looked like it did
    // nothing — the post landed, chat just never said so. force: your own
    // action's receipt isn't a notification about someone else, so the
    // per-type inline-notif toggle doesn't gate it.
    if (posted) {
      // created_at defended: the row is unusable without a timestamp, and a
      // post the server hasn't stamped yet must still show up.
      const row = buildFeedInlineNotif({
        ...posted,
        created_at: posted.created_at || new Date().toISOString(),
      })
      if (row) injectInlineNotif(row.notifType, row.msg, { force: true })
    }
    return posted || true
  } else {
    if (hsNeedsAccount(resp)) return false
    input.style.borderColor = 'var(--hs-danger)'
    showToast(feedPostFailText(resp, 'mc_social_failed_post'), 'error')
    cleanup.setTimeout(() => {
      input.style.borderColor = ''
    }, 1500)
    log('Post failed:', resp.status || resp.error)
    return false
  }
}

// ============================================
// DISCOVER TAB (trending tags + profiles)
// ============================================

let discoverTags = []
let discoverProfiles = []
let discoverPosts = []
let discoverPlatformFilter = 'all' // 'all' | 't' | 'k' | 'yt'

// Fills the three lists; a failed answer leaves the ones on screen as they were (polled-tab.js)
async function fetchDiscover() {
  const [tagsResp, profilesResp, postsResp] = await Promise.all([
    apiFetch('/api/tags/trending'),
    apiFetch('/api/profiles/trending'),
    apiFetch('/api/messages?sort=time&limit=40').catch(() => null),
  ])
  if (!tagsResp.ok && !profilesResp.ok) return false

  // Server shape: { tags: [...] } and { profiles: [...] }.
  // api_fetch proxy wraps as { ok: true, data: {...} }, so unwrap one more level.
  const tagsData = tagsResp.ok ? tagsResp.data || tagsResp : {}
  const profilesData = profilesResp.ok ? profilesResp.data || profilesResp : {}
  discoverTags = Array.isArray(tagsData) ? tagsData : tagsData.tags || []
  discoverProfiles = Array.isArray(profilesData) ? profilesData : profilesData.profiles || []

  // Posts: rank by heat, but never render the section empty while real posts exist.
  // Heat only accrues from a logged-in, non-self actor and halves every 12h, so at
  // current traffic it is 0 on every row — this gate emptied Discover completely
  // while 40 real posts sat in the response. Same rule as the server's
  // lib/cold-start.ts: rank first, fall back to newest rather than show nothing.
  // rawPosts arrives newest-first (sort=time), so the fallback keeps recency order.
  const rawPosts = postsResp?.ok ? postsResp.data?.messages || [] : []
  const eligiblePosts = rawPosts.filter((m) => m?.username && m.username !== 'Anonymous')
  const hotPosts = eligiblePosts.filter((m) => (m.heat || 0) > 0).sort((a, b) => (b.heat || 0) - (a.heat || 0))
  discoverPosts = (hotPosts.length ? hotPosts : eligiblePosts).slice(0, 8)
  return true
}
const discoverList = hsPolledTab({
  tab: 'discover',
  fetch: fetchDiscover,
  render: () => renderDiscoverTab(),
  clear() {
    discoverTags = []
    discoverProfiles = []
    discoverPosts = []
  },
})

// Compact number: 12345 -> "12.3k", 1200000 -> "1.2m"
function formatDiscoverCount(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}m`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}k`
  return String(n)
}

// Compact heat numeral for discover rows — same ladder, fixed (small) size so
// the rows stay dense.
function discoverHeatStyle(heat) {
  return `${heatLadderStyle(heat)}font-variant-numeric:tabular-nums;`
}

// Apply canonical row-level heat effects (border, bg tint, breathe class)
function applyDiscoverHeatRowEffects(row, heat) {
  const hd = getHeatDisplay(heat)
  if (!hd) return
  row.style.borderLeftColor = hd.border
  row.style.borderLeftWidth = `${hd.borderWidth}px`
  if (hd.bg) row.style.background = hd.bg
}

function heatSpanHtml(heat) {
  const h = Number(heat) || 0
  if (h <= 0) return ''
  const style = discoverHeatStyle(h)
  const suffix = h >= 10 ? '<span class="hs-heat-deg">°</span>' : ''
  return `<span class="hs-heat-num" style="${style}"><span class="hs-heat-n">${formatHeat(h)}</span>${suffix}</span>`
}

function renderDiscoverProfileRow(profile, username, rank, maxHeat, showRank = true) {
  const row = document.createElement('a')
  row.className = 'hs-discover-profile-row'
  row.href = `https://heatsync.org/user/${encodeURIComponent(username)}`
  row.target = '_blank'
  row.rel = 'noopener noreferrer'

  const isLive = discoverIsLive(profile)
  if (isLive) row.classList.add('hs-discover-row-live')

  if (showRank) {
    const rankEl = document.createElement('span')
    rankEl.className = 'hs-discover-rank'
    rankEl.textContent = String(rank).padStart(2, '0')
    row.appendChild(rankEl)
  }

  const dot = document.createElement('span')
  dot.className = isLive ? 'hs-discover-live-dot' : 'hs-discover-live-spacer'
  if (isLive) {
    const v = discoverViewers(profile)
    dot.title =
      v > 0
        ? t(v === 1 ? 'mc_social_live_viewer' : 'mc_social_live_viewers', [v.toLocaleString()])
        : t('mc_social_live')
  }
  row.appendChild(dot)

  const avatarUrl = safeUrl(
    profile.avatarUrl || profile.avatar_url || profile.twitch_profile_pic || profile.kick_profile_pic || '',
  )
  if (avatarUrl) {
    const img = document.createElement('img')
    img.className = 'hs-discover-avatar'
    img.src = avatarUrl
    img.alt = ''
    img.loading = 'lazy'
    img.decoding = 'async'
    img.onerror = function () {
      this.style.visibility = 'hidden'
    }
    row.appendChild(img)
  } else {
    const ph = document.createElement('span')
    ph.className = 'hs-discover-avatar hs-discover-avatar-empty'
    row.appendChild(ph)
  }

  const nameEl = document.createElement('span')
  nameEl.className = 'hs-discover-profile-name'
  // users.id from the profile row is already in the paint id space (kick_/yt_
  // prefixed for those platforms); hsNameUid keeps a namespaced id as is.
  hsNameApply(nameEl, {
    name: profile.displayName || profile.display_name || username,
    userId: profile.id ?? profile.user_id,
    platform: profile.platform,
    colour: profile.userColor || profile.user_color,
    login: String(username || '').toLowerCase(),
  })
  row.appendChild(nameEl)

  const plats = document.createElement('span')
  plats.className = 'hs-discover-platforms'
  if (profile.twitch_username) {
    const tw = document.createElement('a')
    tw.className = 'hs-plat hs-plat-t'
    tw.textContent = 'T'
    tw.href = `https://www.twitch.tv/${encodeURIComponent(profile.twitch_username)}`
    tw.target = '_blank'
    tw.rel = 'noopener noreferrer'
    const twBase = t('mc_social_plat_at', ['twitch', profile.twitch_username])
    tw.title = profile.twitch_is_live ? t('mc_social_plat_live', [twBase]) : twBase
    if (profile.twitch_is_live) tw.classList.add('hs-plat-live')
    tw.addEventListener('click', (e) => e.stopPropagation())
    plats.appendChild(tw)
  }
  if (profile.kick_username) {
    const k = document.createElement('a')
    k.className = 'hs-plat hs-plat-k'
    k.textContent = 'K'
    k.href = `https://kick.com/${encodeURIComponent(profile.kick_username)}`
    k.target = '_blank'
    k.rel = 'noopener noreferrer'
    const kBase = t('mc_social_plat_at', ['kick', profile.kick_username])
    k.title = profile.kick_is_live ? t('mc_social_plat_live', [kBase]) : kBase
    if (profile.kick_is_live) k.classList.add('hs-plat-live')
    k.addEventListener('click', (e) => e.stopPropagation())
    plats.appendChild(k)
  }
  if (profile.youtube_username || profile.youtube_channel_id) {
    const y = document.createElement('a')
    y.className = 'hs-plat hs-plat-yt'
    y.textContent = 'Y'
    const ytHandle = profile.youtube_username ? String(profile.youtube_username).replace(/^@/, '') : ''
    // channel id first — immutable, can't be squatted like a handle
    y.href = profile.youtube_channel_id
      ? `https://www.youtube.com/channel/${encodeURIComponent(profile.youtube_channel_id)}`
      : `https://www.youtube.com/@${encodeURIComponent(ytHandle)}`
    y.target = '_blank'
    y.rel = 'noopener noreferrer'
    const yBase = ytHandle ? t('mc_social_plat_at', ['youtube', ytHandle]) : 'youtube'
    y.title = profile.youtube_is_live ? t('mc_social_plat_live', [yBase]) : yBase
    if (profile.youtube_is_live) y.classList.add('hs-plat-live')
    y.addEventListener('click', (e) => e.stopPropagation())
    plats.appendChild(y)
  }
  if (plats.childNodes.length) row.appendChild(plats)

  const heat = Number(profile.stats?.total_heat ?? profile.heat ?? 0)
  const bar = document.createElement('span')
  bar.className = 'hs-discover-bar'
  const fill = document.createElement('i')
  const pct = maxHeat > 0 ? Math.max(2, Math.round((heat / maxHeat) * 100)) : 2
  fill.style.width = `${pct}%`
  bar.appendChild(fill)
  row.appendChild(bar)

  const heatEl = document.createElement('span')
  heatEl.className = 'hs-discover-heat'
  heatEl.title = t('mc_social_heat_title', [heat.toLocaleString()])
  heatEl.setAttribute('style', discoverHeatStyle(heat))
  const numSpan = document.createElement('span')
  numSpan.className = 'hs-heat-n'
  numSpan.textContent = formatHeat(heat)
  heatEl.appendChild(numSpan)
  if (heat >= 10) {
    const deg = document.createElement('span')
    deg.className = 'hs-heat-deg'
    deg.textContent = '°'
    heatEl.appendChild(deg)
  }
  row.appendChild(heatEl)

  // Apply row-level heat tier effects ONLY when not live (live row has red border)
  if (!isLive) applyDiscoverHeatRowEffects(row, heat)

  if (isLive) {
    const v = (profile.twitch_viewer_count || 0) + (profile.kick_viewer_count || 0)
    if (v > 0) {
      const vEl = document.createElement('span')
      vEl.className = 'hs-discover-viewers'
      vEl.textContent = formatDiscoverCount(v)
      vEl.title = t('mc_social_viewers_title', [v.toLocaleString()])
      row.appendChild(vEl)
    }
  }

  return row
}

// Platform filter bar — click rerenders
function renderDiscoverChipsBar() {
  const bar = document.createElement('div')
  bar.className = 'hs-discover-chips-bar'

  function makeChip(label, value, currentValue, setter, extraClass) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = `hs-discover-chip-btn${extraClass ? ` ${extraClass}` : ''}`
    if (value === currentValue) btn.classList.add('hs-active')
    btn.textContent = label
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      setter(value)
      renderDiscoverTab()
    })
    return btn
  }

  function makeLabel(text) {
    const l = document.createElement('span')
    l.className = 'hs-discover-chips-label'
    l.textContent = text
    return l
  }

  bar.appendChild(makeLabel(t('mc_social_platform')))
  bar.appendChild(
    makeChip(t('mc_social_all'), 'all', discoverPlatformFilter, (v) => {
      discoverPlatformFilter = v
    }),
  )
  bar.appendChild(
    makeChip(
      't',
      't',
      discoverPlatformFilter,
      (v) => {
        discoverPlatformFilter = v
      },
      'hs-chip-plat-t',
    ),
  )
  bar.appendChild(
    makeChip(
      'k',
      'k',
      discoverPlatformFilter,
      (v) => {
        discoverPlatformFilter = v
      },
      'hs-chip-plat-k',
    ),
  )
  bar.appendChild(
    makeChip(
      'yt',
      'yt',
      discoverPlatformFilter,
      (v) => {
        discoverPlatformFilter = v
      },
      'hs-chip-plat-yt',
    ),
  )
  return bar
}

// live on any linked platform / viewers summed across them — youtube counts like the other two
function discoverIsLive(p) {
  return !!(p.twitch_is_live || p.kick_is_live || p.youtube_is_live)
}
function discoverViewers(p) {
  return (p.twitch_viewer_count || 0) + (p.kick_viewer_count || 0) + (p.youtube_viewer_count || 0)
}

function profileMatchesPlatformFilter(p) {
  if (discoverPlatformFilter === 'all') return true
  if (discoverPlatformFilter === 't') return !!p.twitch_username
  if (discoverPlatformFilter === 'k') return !!p.kick_username
  if (discoverPlatformFilter === 'yt') return !!(p.youtube_username || p.youtube_channel_id)
  return true
}

function postMatchesPlatformFilter(m) {
  if (discoverPlatformFilter === 'all') return true
  if (discoverPlatformFilter === 't') return m.platform === 'twitch'
  if (discoverPlatformFilter === 'k') return m.platform === 'kick'
  if (discoverPlatformFilter === 'yt') return m.platform === 'youtube'
  return true
}

function sortProfilesByHeat(a, b) {
  return (b.stats?.total_heat || 0) - (a.stats?.total_heat || 0)
}

function renderDiscoverPostRow(m) {
  const row = document.createElement('a')
  row.className = 'hs-discover-post-row'
  row.href = buildPostPermalink(m.base36_id) || '#'
  row.target = '_blank'
  row.rel = 'noopener noreferrer'

  // Meta line: time · plat · user · spacer · heat · replies
  const meta = document.createElement('div')
  meta.className = 'hs-discover-post-meta'

  const time = document.createElement('span')
  time.className = 'hs-discover-post-time'
  time.textContent = formatRelativeTime(m.created_at)
  time.title = new Date(m.created_at).toLocaleString()
  meta.appendChild(time)

  if (m.platform) {
    const plat = document.createElement('span')
    const pm = platformMark(m.platform)
    const code = { twitch: 't', kick: 'k', yt: 'yt', heatsync: 'h' }[pm.cls] || pm.cls
    plat.className = `hs-plat hs-plat-${code} hs-discover-post-plat`
    if (platformTagInto(plat, pm)) meta.appendChild(plat)
  }

  const user = document.createElement('span')
  user.className = 'hs-discover-post-user'
  hsNameApply(user, {
    name: m.username || '',
    userId: m.user_id,
    platform: m.platform,
    colour: m.user_color,
    login: String(m.username || '').toLowerCase(),
  })
  meta.appendChild(user)

  const spacer = document.createElement('span')
  spacer.className = 'hs-discover-post-spacer'
  meta.appendChild(spacer)

  const heat = Number(m.heat || 0)
  const heatEl = document.createElement('span')
  heatEl.className = 'hs-discover-heat hs-discover-post-heat'
  heatEl.title = t('mc_social_heat_title', [heat.toLocaleString()])
  heatEl.setAttribute('style', discoverHeatStyle(heat))
  const numSpan = document.createElement('span')
  numSpan.className = 'hs-heat-n'
  numSpan.textContent = formatHeat(heat)
  heatEl.appendChild(numSpan)
  if (heat >= 10) {
    const deg = document.createElement('span')
    deg.className = 'hs-heat-deg'
    deg.textContent = '°'
    heatEl.appendChild(deg)
  }
  meta.appendChild(heatEl)

  if ((m.reply_count || 0) > 0) {
    const rep = document.createElement('span')
    rep.className = 'hs-discover-post-replies'
    rep.title = t(m.reply_count === 1 ? 'mc_social_reply_one' : 'mc_social_replies_n', [String(m.reply_count)])
    rep.textContent = `${m.reply_count}r`
    meta.appendChild(rep)
  }

  row.appendChild(meta)

  // Content line: post body, full width, max 2 lines via line-clamp
  const txt = document.createElement('div')
  txt.className = 'hs-discover-post-text'
  const snippet = String(m.content || '')
    .replace(/\s+/g, ' ')
    .trim()
  txt.textContent = snippet || t('mc_social_no_text')
  row.appendChild(txt)

  // Canonical row-level heat tier effects (border tier, bg, breathe at 500+)
  applyDiscoverHeatRowEffects(row, heat)

  return row
}

function makeDiscoverSection(titleText, subtitleText, metaText, extraClass) {
  const section = document.createElement('section')
  section.className = `hs-discover-section${extraClass ? ` ${extraClass}` : ''}`
  const heading = document.createElement('div')
  heading.className = 'hs-discover-heading'

  const titleWrap = document.createElement('span')
  titleWrap.className = 'hs-discover-heading-title'
  titleWrap.textContent = titleText
  heading.appendChild(titleWrap)

  if (metaText) {
    const meta = document.createElement('span')
    meta.className = 'hs-discover-meta'
    meta.textContent = metaText
    heading.appendChild(meta)
  }
  section.appendChild(heading)

  if (subtitleText) {
    const sub = document.createElement('div')
    sub.className = 'hs-discover-subtitle'
    sub.textContent = subtitleText
    section.appendChild(sub)
  }

  const body = document.createElement('div')
  body.className = 'hs-discover-section-body'
  section.appendChild(body)
  return { section, body }
}

function renderDiscoverTab() {
  if (currentTab !== 'discover') return // nor the redraw 1.5s after a follow sync
  if (hsPaneTaken()) return
  const msgsEl = document.getElementById('hs-mc-messages')
  if (!msgsEl) return

  discoverList.poll()
  const waitD = discoverList.placeholder()
  if (waitD) return hsPolledNote(msgsEl, waitD)

  msgsEl.textContent = ''

  // Container query root — gives us responsive layout based on panel width, not viewport
  const root = document.createElement('div')
  root.className = 'hs-discover-root'

  const filteredProfiles = discoverProfiles.filter(profileMatchesPlatformFilter)
  const filteredPosts = discoverPosts.filter(postMatchesPlatformFilter)

  const liveProfiles = filteredProfiles.filter(discoverIsLive).sort((a, b) => {
    const av = discoverViewers(a)
    const bv = discoverViewers(b)
    if (av !== bv) return bv - av
    return (b.stats?.total_heat || 0) - (a.stats?.total_heat || 0)
  })
  const restProfiles = filteredProfiles.filter((p) => !discoverIsLive(p)).sort(sortProfilesByHeat)
  const maxHeat = Math.max(...filteredProfiles.map((p) => p.stats?.total_heat ?? p.heat ?? 0), 1)

  // Filter chips
  root.appendChild(renderDiscoverChipsBar())

  // Top row — LIVE NOW + HOT POSTS side by side when wide
  const topRow = document.createElement('div')
  topRow.className = 'hs-discover-row1'

  // ● LIVE NOW
  {
    const { section, body } = makeDiscoverSection(
      t('mc_social_live_now'),
      null,
      liveProfiles.length > 0 ? `${liveProfiles.length}` : '0',
      'hs-discover-section-live',
    )
    if (liveProfiles.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'hs-discover-section-empty'
      empty.textContent = t('mc_social_no_streams')
      body.appendChild(empty)
      // Contextual nudge — if the user follows few/no people on heatsync, the
      // section will always look empty. Surface twitch import right at the
      // point of pain. safeSendMessage→get_followed_users to gate the prompt.
      try {
        chrome.runtime
          .sendMessage({ type: 'get_followed_users' })
          .then((resp) => {
            if ((resp?.users?.length || 0) >= 5) return
            if (!body.isConnected) return
            const nudge = document.createElement('div')
            nudge.className = 'hs-discover-section-empty hs-discover-import-nudge'
            const a = document.createElement('a')
            a.href = '#'
            a.textContent = t('mc_social_import_follows')
            a.style.color = 'var(--hs-fg)'
            a.style.textDecoration = 'none'
            a.addEventListener('click', async (e) => {
              e.preventDefault()
              a.textContent = t('mc_social_syncing')
              if (hsLocalFollowMode()) {
                const local = await hsImportTwitchFollowsLocal()
                a.textContent = local.text.slice(0, 80)
                if (local.ok && !local.none) cleanup.setTimeout(() => renderDiscoverTab(), 1500)
                return
              }
              try {
                const r = await apiFetch('/api/sync-twitch-follows', { method: 'POST', auth: true })
                if (r?.ok && r?.data?.success) {
                  a.textContent = t('mc_social_synced', [String(r.data.synced)])
                  try {
                    chrome.runtime.sendMessage({ type: 'refresh_followed_users' })
                  } catch {}
                  cleanup.setTimeout(() => renderDiscoverTab(), 1500)
                } else {
                  a.textContent = hsSyncFailText(r, 'mc_social_failed').slice(0, 80)
                }
              } catch (_) {
                a.textContent = t('mc_social_failed')
              }
            })
            nudge.appendChild(a)
            body.appendChild(nudge)
          })
          .catch(() => {})
      } catch {}
    } else {
      for (const profile of liveProfiles) {
        const username = profile.username || profile.name || ''
        if (!username) continue
        const row = renderDiscoverProfileRow(profile, username, 0, maxHeat, false)
        if (row) body.appendChild(row)
      }
    }
    topRow.appendChild(section)
  }

  // HOT POSTS
  {
    const { section, body } = makeDiscoverSection(t('mc_social_hot_posts'), null, null, 'hs-discover-section-posts')
    if (filteredPosts.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'hs-discover-section-empty'
      empty.textContent = t('mc_social_no_posts_filter')
      body.appendChild(empty)
    } else {
      for (const m of filteredPosts) {
        const row = renderDiscoverPostRow(m)
        if (row) body.appendChild(row)
      }
    }
    topRow.appendChild(section)
  }

  root.appendChild(topRow)

  // TAGS — always render, above the long leaderboard
  {
    const { section, body } = makeDiscoverSection(t('mc_social_tags'), null, null, 'hs-discover-section-tags')
    if (discoverTags.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'hs-discover-section-empty'
      empty.textContent = t('mc_social_none_now')
      body.appendChild(empty)
    } else {
      const chips = document.createElement('div')
      chips.className = 'hs-discover-chips'
      for (const tag of discoverTags) {
        const name = typeof tag === 'string' ? tag : tag.name || tag.tag || ''
        if (!name) continue
        const chip = document.createElement('a')
        chip.className = 'hs-discover-chip'
        chip.href = `https://heatsync.org/feed/tags/${encodeURIComponent(name)}`
        chip.target = '_blank'
        chip.rel = 'noopener noreferrer'
        chip.textContent = name
        const count = typeof tag === 'object' ? tag.count || tag.usage || 0 : 0
        if (count > 0) {
          const c = document.createElement('span')
          c.className = 'hs-discover-chip-count'
          c.textContent = formatDiscoverCount(count)
          chip.appendChild(c)
        }
        chips.appendChild(hsTagChip(chip, name))
      }
      body.appendChild(chips)
    }
    root.appendChild(section)
  }

  // LEADERBOARD — non-live profiles, multi-column when wide
  {
    const { section, body } = makeDiscoverSection(
      t('mc_social_leaderboard'),
      null,
      null,
      'hs-discover-section-trending',
    )
    body.classList.add('hs-discover-leaderboard-body')
    if (restProfiles.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'hs-discover-section-empty'
      empty.textContent = t('mc_social_no_profiles_filter')
      body.appendChild(empty)
    } else {
      let rank = 1
      for (const profile of restProfiles) {
        const username = profile.username || profile.name || ''
        if (!username) continue
        const row = renderDiscoverProfileRow(profile, username, rank++, maxHeat)
        if (row) body.appendChild(row)
      }
    }
    root.appendChild(section)
  }

  msgsEl.appendChild(root)
}

// Pinned messages tab
let pinnedMessages = []

async function fetchPinned() {
  const resp = await apiFetch('/api/messages/pinned')
  if (!resp.ok) return false
  // Server returns { messages: [...] }; api_fetch proxy wraps as { ok, data: { messages } }
  const data = resp.data || resp
  pinnedMessages = Array.isArray(data) ? data : data.messages || []
  return true
}
const pinnedList = hsPolledTab({
  tab: 'pinned',
  fetch: fetchPinned,
  render: () => renderPinnedTab(),
  clear() {
    pinnedMessages = []
  },
})

function renderPinnedTab() {
  if (currentTab !== 'pinned') return // same rule as the feed: only the tab on screen draws
  if (hsPaneTaken()) return
  const msgsEl = document.getElementById('hs-mc-messages')
  if (!msgsEl) return

  // Auto-refresh while viewing — no manual refresh button.
  pinnedList.poll()
  const waitP = pinnedList.placeholder()
  if (waitP) return hsPolledNote(msgsEl, waitP)

  msgsEl.textContent = ''
  const frag = document.createDocumentFragment()

  if (pinnedMessages.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'hs-mc-empty'
    empty.textContent = t('mc_social_no_pinned')
    frag.appendChild(empty)
    msgsEl.appendChild(frag)
    return
  }

  for (const m of pinnedMessages) {
    const id = m.base36_id || m.id || ''
    const channel = escapeHtml(m.channel || '')
    const user = escapeHtml(m.user || m.username || m.display_name || '')
    const content = escapeHtml(m.content || m.text || '')
    const ts = m.ts || m.created_at || m.timestamp || ''
    const timeStr = ts ? escapeHtml(new Date(ts).toLocaleString()) : ''

    const row = document.createElement('a')
    row.className = 'hs-pinned-row'
    if (id) {
      const url = safeUrl(buildPostPermalink(id))
      if (url) {
        row.href = url
        row.target = '_blank'
        row.rel = 'noopener noreferrer'
      }
    }

    const meta = document.createElement('div')
    meta.className = 'hs-pinned-meta'
    if (channel) {
      const channelSpan = document.createElement('span')
      channelSpan.className = 'hs-pinned-channel'
      channelSpan.textContent = channel
      meta.appendChild(channelSpan)
    }
    if (user) {
      const userSpan = document.createElement('span')
      userSpan.className = 'hs-pinned-user'
      const rawUser = String(m.user || m.username || m.display_name || '')
      hsNameApply(userSpan, {
        name: rawUser,
        userId: m.user_id,
        platform: m.platform,
        colour: m.user_color,
        login: String(m.username || m.user || '').toLowerCase(),
      })
      meta.appendChild(userSpan)
    }
    if (timeStr) {
      const timeSpan = document.createElement('span')
      timeSpan.className = 'hs-pinned-time'
      timeSpan.textContent = timeStr
      meta.appendChild(timeSpan)
    }
    row.appendChild(meta)

    const body = document.createElement('div')
    body.className = 'hs-pinned-body'
    appendTextWithHashtags(body, content)
    row.appendChild(body)

    frag.appendChild(row)
  }

  msgsEl.appendChild(frag)
}

// ============================================
// FEED POST-LINK HOVER PREVIEW
// ============================================

// Lookup a feed message from in-memory stores, then fall back to API.
// Returns the message object or null. Fetches are deduped by id within
// the lifetime of a single hover (callers pass a generation counter).
const _feedMsgFetchCache = new Map() // id -> Promise<msg|null>

function _feedMsgLookupMemory(id) {
  if (!id) return null
  const fromFeed = feedMessages.find((m) => m.base36_id === id)
  if (fromFeed) return fromFeed
  if (activeThread) {
    if (activeThread.op?.base36_id === id) return activeThread.op
    const fromThread = activeThread.replies?.find((r) => r.base36_id === id)
    if (fromThread) return fromThread
  }
  return null
}

async function _feedMsgFetch(id) {
  if (!id) return null
  const mem = _feedMsgLookupMemory(id)
  if (mem) return mem
  if (_feedMsgFetchCache.has(id)) return _feedMsgFetchCache.get(id)
  const p = apiFetch(`/api/messages/${encodeURIComponent(id)}`)
    .then((r) => {
      // API returns the message directly in resp.data (not resp.data.message)
      if (!r.ok) return null
      const msg = r.data || null
      return msg?.base36_id ? msg : null
    })
    .catch(() => null)
  _feedMsgFetchCache.set(id, p)
  // Evict after 60s so stale data doesn't accumulate across sessions
  cleanup.setTimeout(() => _feedMsgFetchCache.delete(id), 60000)
  return p
}

async function _feedMsgFetchReplies(id) {
  if (!id) return []
  // Check activeThread first
  if (activeThread && activeThread.id === id && activeThread.replies?.length) {
    return activeThread.replies
  }
  const r = await apiFetch(`/api/messages/${encodeURIComponent(id)}/replies`)
  return r.ok ? r.data?.replies || [] : []
}

// Called once from feed init. Uses event delegation on document.body so it
// works for dynamically-rendered rows without re-wiring on each renderFeed().
function setupFeedPostLinkHover() {
  if (_onceGuardsSocial.feedPostLinkHoverSetup) return
  _onceGuardsSocial.feedPostLinkHoverSetup = true

  let _linkGen = 0
  let _currentLink = null
  const MAX_DEPTH = 50
  // Both inline >>id refs AND the leading thread-link (left of the OP) get the
  // same hover preview — a >>id is hoverable wherever it appears. The bare id
  // inside a thread (no >>) is a quote-insert button, not a reference: no hover.
  const LINK_SEL = '.hs-post-link, .hs-feed-thread-link:not(.hs-quote-insert)'
  let _hlRow = null
  const _clearHl = () => {
    _hlRow?.classList.remove('hs-feed-link-hl')
    _hlRow = null
  }
  // The referenced post, when it is already visible in the list (its own row
  // included — the leading >>id): outline it in place instead of opening a copy.
  const _onScreenTarget = (_link, id) => {
    const msgsEl = document.getElementById('hs-mc-messages')
    const row = msgsEl?.querySelector(`.hs-feed-msg[data-msg-id="${CSS.escape(id)}"]`)
    if (!row) return null
    const r = row.getBoundingClientRect()
    const v = msgsEl.getBoundingClientRect()
    return r.bottom > v.top && r.top < v.bottom ? row : null
  }

  const getOverlay = () => {
    let el = document.getElementById('hs-feed-postlink-preview')
    if (el) return el
    el = document.createElement('div')
    el.id = 'hs-feed-postlink-preview'
    document.body.appendChild(cleanup.trackNode(el))
    // Dismiss when cursor leaves the overlay itself
    el.addEventListener('mouseleave', (ev) => {
      // Only dismiss if not moving back into a post-link
      const to = ev.relatedTarget
      if (to?.closest?.(LINK_SEL)) return
      _hideOverlay()
    })
    return el
  }

  const _hideOverlay = () => {
    _currentLink = null
    _clearHl()
    const el = document.getElementById('hs-feed-postlink-preview')
    if (el) {
      el.style.display = 'none'
      el.replaceChildren()
    }
    _linkGen++
  }

  // Dismiss when #hs-mc-messages scrolls (capture phase catches it before msgsEl)
  document.addEventListener(
    'scroll',
    (ev) => {
      if (ev.target && ev.target.id === 'hs-mc-messages') _hideOverlay()
    },
    { passive: true, capture: true, signal: mcSignal },
  )

  document.body.addEventListener(
    'mouseover',
    (ev) => {
      const link = ev.target.closest?.(LINK_SEL)
      if (!link) return
      // Must be inside the feed panel
      if (!link.closest('#hs-mc-messages')) return
      if (link === _currentLink) return
      _currentLink = link

      const linkedId = link.dataset.id
      if (!linkedId) return

      const gen = ++_linkGen

      // already on screen → light that row up in place, no second copy
      const onScreen = _onScreenTarget(link, linkedId)
      if (onScreen) {
        _clearHl()
        _hlRow = onScreen
        onScreen.classList.add('hs-feed-link-hl')
        return
      }

      ;(async () => {
        // Fetch the linked message
        const msg = await _feedMsgFetch(linkedId)
        if (_linkGen !== gen) return
        if (!msg) return

        // Walk ancestor chain (parents, above)
        const chain = [] // will be [oldest, ..., immediate-parent] after unshifts
        const seenUp = new Set([msg.base36_id || linkedId])
        let cur = msg
        while (chain.length < MAX_DEPTH && cur && cur.reply_to) {
          if (seenUp.has(cur.reply_to)) break
          seenUp.add(cur.reply_to)
          const parent = await _feedMsgFetch(cur.reply_to)
          if (_linkGen !== gen) return
          if (!parent) break
          chain.unshift(parent)
          cur = parent
        }

        // Walk first-child descendant chain (below)
        const descChain = []
        const seenDown = new Set([msg.base36_id || linkedId])
        let dCur = msg
        while (descChain.length < MAX_DEPTH) {
          if (_linkGen !== gen) return
          const parentId = dCur.base36_id
          if (!parentId) break
          // Check memory first (feedMessages + activeThread)
          let child = feedMessages.find((m) => m.reply_to === parentId) || null
          if (!child && activeThread?.replies) {
            child = activeThread.replies.find((r) => r.reply_to === parentId) || null
          }
          // Fall back to API replies
          if (!child) {
            const replies = await _feedMsgFetchReplies(parentId)
            if (_linkGen !== gen) return
            child = replies.length ? replies[0] : null
          }
          if (!child) break
          const childId = child.base36_id
          if (!childId || seenDown.has(childId)) break
          seenDown.add(childId)
          descChain.push(child)
          dCur = child
        }

        if (_linkGen !== gen) return

        // Build overlay
        const overlay = getOverlay()
        overlay.replaceChildren()
        overlay.style.display = 'block'

        // Render one row using buildFeedMessageDiv (handles sanitization + emotes)
        const renderRow = (m) => {
          const row = buildFeedMessageDiv(m)
          row.classList.add('hs-feed-postlink-preview-row')
          // Highlight the linked post itself
          if (m.base36_id === linkedId) row.classList.add('hs-feed-postlink-preview-linked')
          overlay.appendChild(row)
        }

        for (const ancestor of chain) renderRow(ancestor)
        renderRow(msg)
        for (const desc of descChain) renderRow(desc)

        // Position: bottom edge snug against link top, always-above, clamp to viewport
        const positionOverlay = () => {
          if (!overlay.parentNode) return
          const linkRect = link.getBoundingClientRect()
          const layoutH = document.documentElement.clientHeight
          const layoutW = document.documentElement.clientWidth

          // Bottom of overlay aligns to top of link
          const bottomFromBase = layoutH - linkRect.top
          overlay.style.bottom = `${bottomFromBase}px`
          overlay.style.top = ''

          // Max height: everything above the link (minus a small margin)
          const availableAbove = Math.max(0, linkRect.top - 4)
          overlay.style.maxHeight = `${availableAbove}px`

          // Horizontal: align left to link, clamp to viewport
          const overlayW = overlay.getBoundingClientRect().width
          let left = linkRect.left
          if (left + overlayW > layoutW - 4) left = layoutW - overlayW - 4
          if (left < 4) left = 4
          overlay.style.left = `${left}px`
        }

        // Wait for images before final positioning (emotes, avatars)
        const images = overlay.querySelectorAll('img')
        if (images.length > 0) {
          let pending = images.length
          const onLoad = () => {
            if (--pending <= 0) requestAnimationFrame(positionOverlay)
          }
          images.forEach((img) => {
            if (img.complete) {
              onLoad()
            } else {
              img.addEventListener('load', onLoad, { once: true })
              img.addEventListener('error', onLoad, { once: true })
            }
          })
          // Fallback: position after 120ms regardless
          cleanup.setTimeout(positionOverlay, 120)
        } else {
          requestAnimationFrame(() => requestAnimationFrame(positionOverlay))
        }
      })()
    },
    { signal: mcSignal },
  )

  document.body.addEventListener(
    'mouseout',
    (ev) => {
      const link = ev.target.closest?.(LINK_SEL)
      if (!link) return
      if (!link.closest('#hs-mc-messages')) return
      const to = ev.relatedTarget
      // Don't hide if moving into the overlay or another post-link
      const overlay = document.getElementById('hs-feed-postlink-preview')
      if (overlay?.contains(to)) return
      if (to?.closest?.(LINK_SEL)) return
      _hideOverlay()
    },
    { signal: mcSignal },
  )
}
