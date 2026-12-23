// background part 8 of 11 — init, diagnostics, push.
// build.js concatenates src/background/* in BG_PARTS order into background.js (the service worker cannot import);
// one scope, so a later part may read an earlier part's constants, never the reverse.

// Initialize on startup
async function initialize() {
  log(' 🚀 Starting background script...')

  // Restore startup jitter deadline if SW was evicted mid-wait.
  try {
    const j = await (browser.storage.session?.get('startup_jitter_at') ?? Promise.resolve(null))
    const remaining = (j?.startup_jitter_at || 0) - Date.now()
    if (remaining > 0) pendingStartupJitterMs = remaining
    else if (j?.startup_jitter_at) browser.storage.session?.remove('startup_jitter_at').catch(() => {})
  } catch {}

  // Run auth load + storage batch reads + session restore in PARALLEL — all independent.
  // Saves ~60-90ms of serial waits vs. awaiting them sequentially.
  const tokenP = getAuthCookie().catch((err) => {
    log(' Could not load auth token:', err.message)
    return null
  })
  const storedP = browser.storage.local
    .get([
      'user_info',
      'channel_emotes_fetched_at',
      'channel_emotes_map',
      'seventv_emote_set_ids',
      'muted_users',
      'blocked_users',
      'global_emotes',
      'emote_inventory',
      'blocked_emotes',
      'local_blocked_emotes',
      'youtube_channel_urls',
      'yt_video_to_channel',
      'joined_extra_channels',
      'heatsync_multichat',
      'badges_fetched_at',
      'bttv_badge_map',
      'ffz_badges',
      'chatterino_badges',
      'user_cosmetics_cache',
      'twitch_id_cache',
    ])
    .catch((err) => {
      log(' Storage restore failed:', err.message)
      return {}
    })
  // Channel emote sets live in IndexedDB (bgPersistChannelEmotes), read in parallel with the batch.
  const emotesP = bgIdbAll(BG_IDB_EMOTES)
  const sessionP = (
    browser.storage.session?.get(['tab_channels', 'joined_extra_channels']) ?? Promise.resolve(null)
  ).catch((e) => {
    console.warn('session storage restore failed:', e)
    return null
  })

  // Kick off WebSocket connect AS SOON AS auth resolves — don't wait for storage to finish.
  // If no auth token, surface that to content scripts so the multichat panel can prompt
  // the user. cookies.onChanged will broadcast loggedIn:true once they sign in.
  tokenP
    .then((t) => {
      if (!t) broadcastToTabs({ type: 'auth_changed', loggedIn: false, reason: 'no_token' })
      return connectWebSocket()
    })
    .catch(() => {})

  // Batch-load all cached state from storage in ONE read
  try {
    const stored = await storedP

    if (stored.user_info?.username) {
      currentUsername = stored.user_info.username
      log(' ✓ Restored username:', currentUsername)
    }
    {
      const rows = await emotesP
      let restored = 0
      for (const [key, row] of Object.entries(rows)) {
        // a set last written over 30 days ago (2592e6 ms) is not kept: dropped here so the store cannot grow forever
        if (!(Number(row?.at) > Date.now() - 2592e6)) {
          bgIdbDelete(BG_IDB_EMOTES, key)
          continue
        }
        if (!Array.isArray(row?.emotes) || channelEmotesMap[key] !== undefined) continue
        channelEmotesMap[key] = row.emotes
        channelEmotesFetchedAt[key] = Number(row.at) || 0
        if (Array.isArray(row.stale)) channelEmotesStale[key] = outageProviders(new Set(row.stale))
        restored++
      }
      // One-time: a build before the IndexedDB move kept the whole map in
      // storage.local. Import what IndexedDB doesn't have, then drop the keys
      // (one last onChanged, then never again).
      const legacy = stored.channel_emotes_map
      if (legacy && typeof legacy === 'object') {
        const at = stored.channel_emotes_fetched_at || {}
        for (const [key, emotes] of Object.entries(legacy)) {
          if (!Array.isArray(emotes) || Array.isArray(channelEmotesMap[key])) continue
          channelEmotesMap[key] = emotes
          channelEmotesFetchedAt[key] = Number(at[key]) || 0
          bgPersistChannelEmotes(key)
          restored++
        }
      }
      if (legacy || stored.channel_emotes_fetched_at) {
        browser.storage.local.remove(['channel_emotes_map', 'channel_emotes_fetched_at']).catch(() => {})
      }
      if (restored) log(' ✓ Restored channelEmotesMap for', restored, 'channels')
    }
    if (stored.seventv_emote_set_ids && typeof stored.seventv_emote_set_ids === 'object') {
      for (const [ch, id] of Object.entries(stored.seventv_emote_set_ids)) {
        seventvEmoteSetIds.set(ch, id)
      }
      if (seventvEmoteSetIds.size > 0) {
        log(' ✓ Restored seventvEmoteSetIds for', seventvEmoteSetIds.size, 'channels')
        start7TVPolling()
        for (const setId of seventvEmoteSetIds.values()) subscribe7TVEmoteSet(setId)
      }
    }
    if (stored.bttv_room_ids && typeof stored.bttv_room_ids === 'object') {
      for (const [ch, room] of Object.entries(stored.bttv_room_ids)) {
        if (typeof room === 'string' && /^(twitch|youtube):[\w-]{1,40}$/.test(room)) bttvRoomIds.set(ch, room)
      }
      if (bttvRoomIds.size > 0) {
        log(' ✓ Restored bttvRoomIds for', bttvRoomIds.size, 'channels')
        connectBTTVSocket()
      }
    }
    if (Object.keys(channelEmotesMap).some((k) => Array.isArray(channelEmotesMap[k]))) {
      startThirdPartyPolling()
    }
    if (stored.muted_users && Array.isArray(stored.muted_users)) {
      mutedUsers = new Map()
      for (const entry of stored.muted_users) {
        if (typeof entry === 'string') mutedUsers.set(entry, null)
        else if (entry?.username) mutedUsers.set(entry.username, entry.expiresAt || null)
      }
      if (stored.muted_users.length > 0 && typeof stored.muted_users[0] === 'string') persistMutedUsers()
      pruneExpiredMutes()
      log(' ✓ Loaded', mutedUsers.size, 'muted users')
    }
    if (stored.blocked_users && Array.isArray(stored.blocked_users)) {
      blockedUsers = new Set(stored.blocked_users)
      log(' ✓ Loaded', blockedUsers.size, 'blocked users')
    }
    if (stored.twitch_id_cache && typeof stored.twitch_id_cache === 'object') {
      for (const [name, id] of Object.entries(stored.twitch_id_cache)) {
        if (typeof id === 'string' && /^\d+$/.test(id)) twitchIdCache.set(name, id)
      }
      log(' ✓ Restored twitchIdCache for', twitchIdCache.size, 'usernames')
    }
    // Warm emote arrays from storage cache (instant availability while API fetches run)
    if (Array.isArray(stored.global_emotes)) {
      globalEmotes = stored.global_emotes
      log(' ✓ Warm cache:', globalEmotes.length, 'global emotes from storage')
    }
    if (Array.isArray(stored.emote_inventory)) {
      emoteInventory = stored.emote_inventory
      log(' ✓ Warm cache:', emoteInventory.length, 'inventory emotes from storage')
    }
    // signed out on the site while this was off: the account's copy goes before anything draws or asks again
    await checkSignOutWhileOff()
    if (Array.isArray(stored.blocked_emotes)) {
      blockedEmotes = new Set(stored.blocked_emotes)
      log(' ✓ Warm cache:', blockedEmotes.size, 'blocked emotes from storage')
    }
    if (stored.local_blocked_emotes && Array.isArray(stored.local_blocked_emotes)) {
      localBlockedEmotes = new Set(stored.local_blocked_emotes)
      log(' ✓ Warm cache:', localBlockedEmotes.size, 'local blocked emotes from storage')
    }
    if (stored.youtube_channel_urls && typeof stored.youtube_channel_urls === 'object') {
      // Purge any persisted __live_yt_auto__ — it's an ephemeral per-page binding
      // and must be re-bound from the current channel's explicit YT link, never
      // resurrected from storage. Older builds wrote a guessed @<name>/live here,
      // which is why a stranger's YT chat kept reappearing across reloads.
      if (stored.youtube_channel_urls.__live_yt_auto__) {
        delete stored.youtube_channel_urls.__live_yt_auto__
        browser.storage.local.set({ youtube_channel_urls: { ...stored.youtube_channel_urls } })
      }
      Object.assign(youtubeChannelUrls, stored.youtube_channel_urls)
      delete youtubeChannelUrls.__live_yt_auto__
      log(' ✓ Restored youtubeChannelUrls for', Object.keys(youtubeChannelUrls).length, 'channels')
      // Race fix: connectWebSocket() was kicked off at the top of init() and
      // may have already opened, iterating an empty youtubeChannelUrls in its
      // onopen handler — losing every YT subscription on SW wake. Replay them
      // explicitly now (mirrors the joined_extra_channels pattern below).
      // ytAsk holds them for the socket and paces them.
      for (const [channelId, url] of Object.entries(youtubeChannelUrls)) {
        const vidMatch =
          url.match(/[?&]v=([^&]+)/) || url.match(/\/live\/([^?&/]+)/) || url.match(/youtu\.be\/([^?&]+)/)
        if (vidMatch) setYtVideoChannel(vidMatch[1], channelId)
        ytAsk(url, channelId)
      }
      // Also replay the global YT subscription if one was set
      browser.storage.local
        .get(['youtube_url'])
        .then((d) => {
          if (d.youtube_url) {
            const vidMatch =
              d.youtube_url.match(/[?&]v=([^&]+)/) ||
              d.youtube_url.match(/\/live\/([^?&/]+)/) ||
              d.youtube_url.match(/youtu\.be\/([^?&]+)/)
            if (vidMatch) setYtVideoChannel(vidMatch[1], 'global')
            ytAsk(d.youtube_url)
          }
        })
        .catch(() => {})
    }
    if (stored.yt_video_to_channel && typeof stored.yt_video_to_channel === 'object') {
      // Restore videoId→channelId routing so chat msgs from existing pollers
      // (server already broadcasting) land on the right tab even when the
      // server doesn't re-echo youtube:status connected on SW wake.
      // Skip __live_yt_auto__ targets — that binding is no longer restored, so
      // routing a video to it would orphan (or resurrect) a stale stream's chat.
      let _ytMapPoisoned = false
      for (const [vid, cids] of Object.entries(stored.yt_video_to_channel)) {
        // Accept both shapes: current array-of-channelIds and the legacy
        // single-string value written before the map went multi-valued.
        for (const cid of Array.isArray(cids) ? cids : [cids]) {
          if (cid === '__live_yt_auto__') {
            _ytMapPoisoned = true
            continue
          }
          const set = ytVideoToChannel.get(vid) || new Set()
          set.add(cid)
          ytVideoToChannel.set(vid, set)
        }
      }
      if (_ytMapPoisoned) persistYtVideoMap()
      log(' ✓ Restored ytVideoToChannel for', ytVideoToChannel.size, 'videos')
    }
    if (Array.isArray(stored.joined_extra_channels)) {
      // Restore Kick channel joins so the WS-connect handler replays them.
      // Survives extension reload (session storage didn't), so re-subscribes
      // fire automatically without waiting for a content-script re-init.
      let _ghostsDropped = false
      for (const key of stored.joined_extra_channels) {
        if (isGhostChannelKey(key)) {
          _ghostsDropped = true // persisted from the pre-blocklist era — purge
          continue
        }
        joinedExtraChannels.add(key)
      }
      if (_ghostsDropped) saveJoinedExtraChannels()
      log(' ✓ Restored', joinedExtraChannels.size, 'extra channel joins from local storage')
      // Replay joins on the WS now — connectWebSocket() was kicked off at the
      // start of init, so by the time storage restore finishes, the WS connect
      // handler may have ALREADY iterated an empty joinedExtraChannels Set.
      // wsSend queues if socket isn't open yet, sends immediately if it is —
      // either way, server gets the rejoin without waiting for content-script
      // multichat re-init.
      for (const key of joinedExtraChannels) {
        const [platform, channel] = key.split('/')
        if (platform && channel) {
          wsSend({ type: 'channel:join', platform, channel })
          // _kpChannels is a non-persisted Map — after SW eviction the kick
          // tap has forgotten every channel, and tap-only kick channels have
          // no other live source. Idempotent.
          if (platform === 'kick') kickTapJoin(channel)
        }
      }
      // Also refetch channel owner emotes for every restored channel — the
      // WS rejoin above only subscribes to live broadcasts, it doesn't
      // refresh per-channel BTTV+FFZ+7TV sets. Without this, every multichat
      // tab except the active one renders raw text until the user clicks
      // each tab (content-side join_channel only fires for the page channel).
      // Internal cache-and-TTL gating in fetchChannelOwnerEmotes makes
      // duplicate calls cheap.
      for (const key of joinedExtraChannels) {
        const [platform, channel] = key.split('/')
        if (!platform || !channel) continue
        // Stagger by 50ms each to avoid 5-10 simultaneous third-party fetches.
        const delay = [...joinedExtraChannels].indexOf(key) * 50
        setTimeout(() => fetchChannelOwnerEmotes(channel, null, platform).catch(() => {}), delay)
      }
    }
    // Also seed joinedExtraChannels from the user's multichat config — covers
    // the very first launch after install (or storage wipe) before any content
    // script has fired kickChat.join. Without this, kick subs only start
    // working AFTER the user opens a streaming tab, not at SW boot.
    if (stored.heatsync_multichat?.channels) {
      const cfg = stored.heatsync_multichat.channels
      for (const ch of cfg) {
        if (typeof ch === 'string') continue
        if (ch.kick && typeof ch.kick === 'string') {
          const key = `kick/${ch.kick.toLowerCase()}`
          if (!joinedExtraChannels.has(key)) {
            joinedExtraChannels.add(key)
            wsSend({ type: 'channel:join', platform: 'kick', channel: ch.kick.toLowerCase() })
          }
          kickTapJoin(ch.kick.toLowerCase())
        }
      }
      saveJoinedExtraChannels()
    }
    if (stored.badges_fetched_at && typeof stored.badges_fetched_at === 'number') {
      badgesFetchedAt = stored.badges_fetched_at
      log(' ✓ Restored badgesFetchedAt:', new Date(badgesFetchedAt).toISOString())
    }
    if (stored.user_cosmetics_cache && Array.isArray(stored.user_cosmetics_cache)) {
      const now = Date.now()
      let restored = 0
      for (const [key, val] of stored.user_cosmetics_cache) {
        if (!val?.fetchedAt) continue
        // Negative entries (no paint AND no badge) get the shorter TTL on
        // restore too — otherwise a stale null badge cache would suppress a
        // newly-granted 7TV badge for up to 30 min after extension reload.
        const isNegative = !val.paint && !val.badge
        const ttl = isNegative ? COSMETICS_NEGATIVE_TTL : USER_COSMETICS_TTL
        if (now - val.fetchedAt < ttl) {
          userCosmeticsCache.set(key, val)
          restored++
        }
      }
      if (restored > 0) log(' ✓ Warm cache:', restored, 'user cosmetics from storage')
    }
    // Warm-cache 3rd-party badge maps so badges render immediately on cold start
    if (stored.bttv_badge_map && typeof stored.bttv_badge_map === 'object') {
      bttvBadgeMap = new Map(Object.entries(stored.bttv_badge_map))
      log(' ✓ Warm cache:', bttvBadgeMap.size, 'BTTV badge entries from storage')
    }
    if (Array.isArray(stored.ffz_badges)) ffzBadgeList = stored.ffz_badges
    if (Array.isArray(stored.chatterino_badges)) chatterinoBadgeList = stored.chatterino_badges
    // the per-user maps these replaced (~8MB on disk, never read again)
    browser.storage.local.remove(['ffz_badge_map', 'chatterino_badge_map']).catch(() => {})
    // Push restored maps to tabs that loaded before this cold-wake restore landed.
    // Content scripts request get_bulk_badges during their own init; one of them
    // can arrive before the async restore completes and the multichat overlay,
    // which inits early, may receive an empty response with no later recovery
    // (cosmetics_update only re-broadcasts on a fresh fetch). A warm-cache push
    // here gives every already-listening surface the maps regardless of timing.
    if (ffzBadgeList.length || bttvBadgeMap.size || chatterinoBadgeList.length) {
      broadcastBadgeMaps()
    }
  } catch (err) {
    log(' Storage restore failed:', err.message)
  }

  // Restore tabChannels from session storage (survives worker restarts) — already in flight from initialize()
  try {
    const session = await sessionP
    if (session?.tab_channels) {
      // Validate restored tab IDs still exist
      const allTabs = await browser.tabs.query({
        url: ['*://*.twitch.tv/*', '*://*.kick.com/*', '*://*.youtube.com/*'],
      })
      const validIds = new Set(allTabs.map((t) => t.id))
      for (const [tabId, entry] of Object.entries(session.tab_channels)) {
        const id = Number(tabId)
        if (validIds.has(id)) tabChannels.set(id, entry)
      }
      log(' ✓ Restored', tabChannels.size, 'tab channels from session storage')
      // Replay joins on the WS now — same race as joinedExtraChannels above:
      // connectWebSocket() was kicked off at the start of init, so the connect
      // burst may have ALREADY iterated an empty tabChannels Map. wsSend
      // queues if the socket isn't open yet; server tolerates duplicate joins.
      const replayedTabJoins = new Set()
      for (const entry of tabChannels.values()) {
        if (!entry.channel || replayedTabJoins.has(entry.channel)) continue
        replayedTabJoins.add(entry.channel)
        const [platform, channel] = entry.channel.split('/')
        if (!platform || !channel) continue
        wsSend({ type: 'channel:join', platform, channel })
        if (platform === 'kick') kickTapJoin(channel)
      }
    }
    if (Array.isArray(session?.joined_extra_channels)) {
      // Migration path — old code persisted to session. Pull anything still
      // there and bake it into the local-storage-backed Set on next save.
      for (const key of session.joined_extra_channels) {
        if (!isGhostChannelKey(key)) joinedExtraChannels.add(key)
      }
    }
  } catch (e) {
    console.warn('session storage restore failed:', e)
  }

  // Broadcast warm-cached badges immediately (before fresh fetch)
  if (bttvBadgeMap.size > 0 || ffzBadgeList.length > 0 || chatterinoBadgeList.length > 0) {
    broadcastBadgeMaps()
  }

  // Start WebSocket immediately (don't wait for API fetches)
  connectWebSocket().catch(() => {})

  broadcastToTabs({ type: 'loading_status', text: bgT('bg_loading_emotes') })

  // Fetch fresh data in parallel (updates warm cache)
  Promise.all([
    fetchGlobalEmotes(),
    fetchBulkBadges(),
    fetchEmoteInventory(),
    fetchBlockedEmotes(),
    fetchFollowedUsers(),
    fetchUserInfo(),
    fetchViewerSettings(),
  ])
    .then(() => {
      log(' ✓ All fetches complete - global:', globalEmotes.length, 'personal:', emoteInventory.length)
      broadcastToTabs({ type: 'loading_status', done: true })
      // Persist fresh data — single batched write (fire-and-forget, don't await).
      // emote_inventory is gated on inventoryFetchOK: if the API call failed
      // transiently, the in-memory array is the warm cache from storage and
      // writing it back is a no-op; if the API call clobbered it to [] on a
      // 401 the logout path already cleaned storage. Either way, never let a
      // post-init persist overwrite a healthy warm cache with [].
      const persist = {
        blocked_emotes: Array.from(blockedEmotes),
      }
      // Only persist a non-empty global set. globalEmotes is [] when every provider
      // (BTTV/FFZ/7TV/twitch) failed this fetch (network/VPN blip) — like the
      // emote_inventory gate below, never overwrite a healthy warm cache with [].
      // Global sets are platform-wide and never legitimately empty, so [] == failure.
      if (globalEmotes.length > 0) {
        persist.global_emotes = globalEmotes
      }
      if (inventoryFetchOK) {
        persist.emote_inventory = emoteInventory
      }
      // user_info is no longer batched here — fetchUserInfo() persists it the
      // moment it has it, so it can't be lost when this batch never runs.
      browser.storage.local.set(persist).catch(() => {})
    })
    .catch((err) => log(' Fetch error:', err.message))

  // Re-register push after an MV3 service worker restart, but ONLY for someone who
  // turned it on (hs_push_on). A build before the switch subscribed everyone silently:
  // migratePushSwitch reads those once as "on" so nobody loses alerts, and a fresh
  // sign-in is never subscribed by anything but the switch.
  migratePushSwitch()
    .then(() => (authToken ? confirmPushIfOn(authToken) : undefined))
    .catch((err) => log(' push confirm failed:', err?.message))
  if (authToken) refreshGoLive(authToken).catch(() => {})
  if (authToken) accountPrefsRefreshIfStale(authToken).catch(() => {})

  // Inventory refresh driven by chrome.alarms 'refresh-emote-inventory' (MV3 setInterval dies with SW)

  // Global emotes refresh handled by chrome.alarms (MV3 setInterval unreliable for long durations)
}

log(' 🚀 Calling initialize()...')
initPromise = initialize().catch((err) => {
  console.error('[heatsync] Initialize failed:', err)
})

// Diag snapshot for bug reports — gathered on demand, never stored.
// Combines SW-side runtime state with the most recently active tab's page-side
// state (hs_diag_page key, written by content.js). No PII; counts and states only.
function _wsLabel(ws) {
  if (!ws) return 'null'
  const s = ws.readyState
  return s === 0 ? 'connecting' : s === 1 ? 'open' : s === 2 ? 'closing' : 'closed'
}
async function buildDiagSnapshot() {
  const now = Date.now()
  const out = { ts: now, ver: 'unknown', sw: {}, page: null }
  try {
    out.ver = browser.runtime.getManifest().version
  } catch {}
  try {
    out.sw.irc = {
      state: _wsLabel(BG_IRC?.ws),
      lastDataAgeMs: BG_IRC?.lastData ? now - BG_IRC.lastData : null,
      channels: BG_IRC?.channels?.size || 0,
      liveTabs: BG_IRC?.liveTabs?.size || 0,
      reconnectAttempts: BG_IRC?.reconnectAttempts || 0,
    }
  } catch {}
  try {
    out.sw.ws7tv = _wsLabel(seventvWebSocket)
  } catch {}
  try {
    out.sw.wsHs = _wsLabel(socket)
  } catch {}
  try {
    out.sw.relays = await relayDiagSummary()
  } catch {}
  try {
    out.sw.inventory = Array.isArray(emoteInventory) ? emoteInventory.length : 0
  } catch {}
  try {
    out.sw.blocked = blockedEmotes?.size || 0
  } catch {}
  try {
    out.sw.channelEmotes = Object.keys(channelEmotesMap || {}).length
  } catch {}
  try {
    const h = await getCachedHealth()
    const { hs_health_at } = await browser.storage.local.get('hs_health_at')
    out.sw.health = {
      kill: !!h.kill,
      ext_min: h.ext_min || '',
      disabledN: (h.disabled || []).length,
      msgPresent: !!h.msg,
      ageMs: hs_health_at ? now - hs_health_at : null,
    }
  } catch {}
  try {
    const { hs_diag_page } = await browser.storage.local.get('hs_diag_page')
    if (hs_diag_page && typeof hs_diag_page === 'object') {
      out.page = { ...hs_diag_page, ageMs: hs_diag_page.ts ? now - hs_diag_page.ts : null }
    }
  } catch {}
  return out
}

// ============================================
// WEB PUSH SUBSCRIPTION
// ============================================
// MV3: service workers support PushManager via self.registration.pushManager.
// Firefox has NO push here: MV2 background pages run in a Window (no
// self.registration), and FF doesn't support the Push API in extension
// contexts at all — subscribeToPush no-ops there by design. FF's persistent
// background page keeps the WS alive, which covers live notifications.
// Notification.permission check is skipped — extensions have implicit grant
// via the 'notifications' manifest permission.

function urlB64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = atob(base64)
  const out = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; i++) out[i] = rawData.charCodeAt(i)
  return out
}

// force: a restored session re-registers the endpoint it holds, skipping the already-confirmed shortcuts
async function subscribeToPush(token, force = false) {
  try {
    if (!self.registration?.pushManager) {
      log(' PushManager not available — skipping push subscription')
      return false
    }
    // Fast-path: storage marker means we already confirmed a subscription this
    // browser session — skip the getSubscription() call entirely. Cleared on
    // logout / unsubscribe paths. Cuts SW-wake noise across 100k clients.
    try {
      const m = await browser.storage.session?.get?.('hs_push_ok')
      if (m?.hs_push_ok && !force) return true
    } catch {}
    const existing = await self.registration.pushManager.getSubscription()
    if (existing && !force) {
      log(' Push already subscribed:', `${existing.endpoint.slice(0, 40)}...`)
      try {
        chrome.storage.session?.set?.({ hs_push_ok: 1 })
      } catch {}
      return true
    }
    const keyRes = await fetchWithTimeout(`${API_URL}/api/push/vapid-key`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!keyRes.ok) {
      log(' VAPID key fetch failed:', keyRes.status)
      return false
    }
    const keyData = await keyRes.json()
    const vapidKey = keyData.key
    if (!vapidKey) {
      log(' VAPID key missing in response')
      return false
    }
    const sub =
      existing ||
      (await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlB64ToUint8Array(vapidKey),
      }))
    const subJson = sub.toJSON()
    const subRes = await fetchWithTimeout(`${API_URL}/api/push/subscribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        endpoint: subJson.endpoint,
        keys: { p256dh: subJson.keys.p256dh, auth: subJson.keys.auth },
      }),
    })
    if (!subRes.ok) {
      log(' Push subscribe POST failed:', subRes.status)
      return false
    }
    log(' Push subscription registered')
    try {
      chrome.storage.session?.set?.({ hs_push_ok: 1 })
    } catch {}
    return true
  } catch (err) {
    log(' subscribeToPush error:', err?.message)
    return false
  }
}

async function unsubscribeFromPush(token) {
  try {
    if (!self.registration?.pushManager) return
    try {
      chrome.storage.session?.remove?.('hs_push_ok')
    } catch {}
    const sub = await self.registration.pushManager.getSubscription()
    if (!sub) return
    const endpoint = sub.endpoint
    await sub.unsubscribe()
    if (token) {
      // DELETE, not POST — the server only ever registered DELETE, so this
      // 404'd every time and the swallowed error hid it. The push_subscriptions
      // row then survived until a later send hit the dead endpoint and
      // self-pruned it, costing one guaranteed failed push per stale row.
      await fetchWithTimeout(`${API_URL}/api/push/unsubscribe`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ endpoint }),
      }).catch((err) => log(' push unsubscribe failed:', err?.message))
    }
    log(' Push subscription removed')
  } catch (err) {
    log(' unsubscribeFromPush error:', err?.message)
  }
}

// ============================================
// PUSH SWITCH + WENT-LIVE GATE
// ============================================
// Push is opt-in, the way the site's is: nothing subscribes until the person clicks the
// switch (settings › alerts, hs_push_on). Off unsubscribes here AND deletes the server row
// through the same DELETE /api/push/unsubscribe the site uses.
//
// Went-live toasts copy the site's going-live model: hs_golive_mode 'all' | 'picked' and the
// picked channels (hs_golive_picks, "platform/login"). The site keeps them on the account
// (preferences.going_live_mode + /api/push/picks), so this is one list for the site, the
// server push and these toasts; hs_* here is a cache of it. claimGoLiveToast is the ONE
// gate at delivery: the page toast and the background toast both ask it.

const GOLIVE_BROADCAST_MS = 12 * 3600 * 1000 // a missed offline can't silence a channel longer than this
const GOLIVE_TOASTED_MAX = 200

let _goLiveToasted = null // key → ms of the toast this broadcast; loaded once from session storage
let _goLiveToastedLoad = null
let _goLiveSerial = Promise.resolve() // pick edits run one at a time: each reads, changes, replaces the server's set

function goLiveKey(platform, channel) {
  return `${String(platform || 'twitch').toLowerCase()}/${String(channel || '').toLowerCase()}`
}

function goLivePasses(gate, key) {
  return gate.mode !== 'picked' || gate.picks.has(key)
}

async function readGoLiveGate() {
  let d = {}
  try {
    d = await browser.storage.local.get(['hs_golive_mode', 'hs_golive_picks'])
  } catch {}
  const picks = Array.isArray(d.hs_golive_picks) ? d.hs_golive_picks.filter((k) => typeof k === 'string') : []
  return { mode: d.hs_golive_mode === 'picked' ? 'picked' : 'all', picks: new Set(picks) }
}

async function loadGoLiveToasted() {
  if (_goLiveToasted) return _goLiveToasted
  _goLiveToastedLoad ||= (async () => {
    let saved = {}
    try {
      saved = (await browser.storage.session?.get?.('hs_golive_toasted'))?.hs_golive_toasted || {}
    } catch {}
    _goLiveToasted = new Map(Object.entries(saved).filter(([, at]) => Number.isFinite(at)))
  })()
  await _goLiveToastedLoad
  return _goLiveToasted
}

function saveGoLiveToasted() {
  try {
    browser.storage.session?.set?.({ hs_golive_toasted: Object.fromEntries(_goLiveToasted) })?.catch?.(() => {})
  } catch {}
}

// May this channel pop a went-live toast now? kind: 'online' (the go-live: once per
// broadcast) or 'update' (a game switch: only the pick applies). A channel the pick
// refuses spends nothing, so picking it later still toasts the broadcast in progress.
async function claimGoLiveToast(platform, channel, kind) {
  if (!channel) return false
  const key = goLiveKey(platform, channel)
  const gate = await readGoLiveGate()
  const toasted = await loadGoLiveToasted()
  if (!goLivePasses(gate, key)) return false
  if (kind !== 'online') return true
  const now = Date.now()
  const at = toasted.get(key)
  if (at !== undefined && now - at < GOLIVE_BROADCAST_MS) return false
  toasted.set(key, now)
  for (const [k, t] of toasted) if (now - t >= GOLIVE_BROADCAST_MS) toasted.delete(k)
  while (toasted.size > GOLIVE_TOASTED_MAX) toasted.delete(toasted.keys().next().value)
  saveGoLiveToasted()
  return true
}

// The broadcast is over: its next go-live toasts again.
async function endGoLiveBroadcast(platform, channel) {
  const toasted = await loadGoLiveToasted()
  if (toasted.delete(goLiveKey(platform, channel))) saveGoLiveToasted()
}

// Once: a build before the switch subscribed everyone on sign-in. Whoever still holds a
// subscription is kept and shown as on; everyone else starts off. Never overrides a choice.
async function migratePushSwitch() {
  const cur = (await browser.storage.local.get('hs_push_on')).hs_push_on
  if (typeof cur === 'boolean') return
  let sub = null
  try {
    sub = (await self.registration?.pushManager?.getSubscription?.()) || null
  } catch {}
  await browser.storage.local.set({ hs_push_on: !!sub })
}

// The account behind a token, from the server (the stored identity can still be the last person's).
async function pushAccountId(token) {
  const me = await goLiveApi(token, 'GET', '/api/auth/me')
  return me?.id != null ? String(me.id) : ''
}

// The wake / sign-in path: keep an ON switch's subscription alive, never create one for an OFF one.
// The switch belongs to the account that turned it on (hs_push_acct): a lapsed session that signs
// back in as the same account is restored (re-registered); another account starts off.
async function confirmPushIfOn(token) {
  if (!token) return false
  const d = await browser.storage.local.get(['hs_push_on', 'hs_push_acct'])
  if (d.hs_push_on !== true) return false
  let checked = false
  try {
    checked = !!(await browser.storage.session?.get?.('hs_push_acct_ok'))?.hs_push_acct_ok
  } catch {}
  if (checked) return subscribeToPush(token)
  let id = ''
  try {
    id = await pushAccountId(token)
  } catch {
    return false // can't tell whose it is: keep it as it is, try at the next wake
  }
  if (!id) return false
  if (d.hs_push_acct && d.hs_push_acct !== id) {
    await browser.storage.local.set({ hs_push_on: false })
    await browser.storage.local.remove('hs_push_acct')
    await unsubscribeFromPush(token)
    return false
  }
  if (d.hs_push_acct !== id) await browser.storage.local.set({ hs_push_acct: id })
  const ok = await subscribeToPush(token, true)
  if (ok) {
    try {
      browser.storage.session?.set?.({ hs_push_acct_ok: 1 })
    } catch {}
  }
  return ok
}

// A session cookie went away. An explicit sign-out (the site's logout overwrites the cookie as
// already expired; or it was removed on purpose) ends the switch and the subscription. A lapse
// (the cookie ran out, or the browser evicted it) changes nothing: the switch stays on, the
// subscription stays, and the same account signing back in carries on.
function pushSignOutIsExplicit(cause) {
  return cause === 'explicit' || cause === 'expired_overwrite'
}

async function pushSignedOut(cause, token) {
  try {
    browser.storage.session?.remove?.('hs_push_acct_ok')
  } catch {}
  if (!pushSignOutIsExplicit(cause)) return
  await browser.storage.local.set({ hs_push_on: false })
  await browser.storage.local.remove('hs_push_acct')
  await unsubscribeFromPush(token)
}

// The click. on: browser subscribe + register with the server. off: the reverse, server row included.
async function setPushSwitch(on) {
  const token = authToken || (await getAuthCookie())
  if (on) {
    if (!token) return { ok: false, error: 'auth_required' }
    const ok = await subscribeToPush(token)
    await browser.storage.local.set({ hs_push_on: ok })
    if (ok) {
      try {
        await browser.storage.local.set({ hs_push_acct: await pushAccountId(token) })
        browser.storage.session?.set?.({ hs_push_acct_ok: 1 })
      } catch {} // adopted by the next confirm
    }
    return ok ? { ok: true } : { ok: false, error: 'subscribe_failed' }
  }
  await browser.storage.local.set({ hs_push_on: false }) // first: nothing below may bring it back
  await browser.storage.local.remove('hs_push_acct')
  await unsubscribeFromPush(token)
  return { ok: true }
}

async function goLiveApi(token, method, path, body) {
  const res = await fetchWithTimeout(`${API_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  if (!res.ok) throw new Error(`${method} ${path} ${res.status}`)
  return res.json().catch(() => ({}))
}

const goLiveKeysOf = (picks) =>
  (Array.isArray(picks) ? picks : []).map((p) => goLiveKey(p?.platform, p?.channel)).filter((k) => !k.endsWith('/'))

// Copy the account's mode + picks into the cache the gate reads.
async function refreshGoLive(token) {
  if (!token) return
  const [prefs, picks] = await Promise.all([
    goLiveApi(token, 'GET', '/api/push/preferences'),
    goLiveApi(token, 'GET', '/api/push/picks'),
  ])
  const cached = {}
  for (const [key, cache] of Object.entries(PUSH_PREF_CACHE))
    if (typeof prefs?.[key] === 'boolean') cached[cache] = prefs[key]
  await browser.storage.local.set({
    ...cached,
    hs_golive_mode: prefs?.going_live_mode === 'picked' ? 'picked' : 'all',
    hs_golive_picks: goLiveKeysOf(picks?.picks),
  })
}

// what push may tell you about: the account's switches. Only these four names go up, only booleans; the cache
// (hs_push_*) is what the settings rows show and is copied back from the account by refreshGoLive.
const PUSH_PREF_CACHE = {
  mentions_enabled: 'hs_push_mentions',
  dms_enabled: 'hs_push_dms',
  going_live_enabled: 'hs_push_live',
  streamer_events_enabled: 'hs_push_streamer',
}

async function pushPrefSet(key, on) {
  const cache = Object.hasOwn(PUSH_PREF_CACHE, key) ? PUSH_PREF_CACHE[key] : null
  if (!cache) return { ok: false, error: 'bad_key' }
  const token = authToken || (await getAuthCookie())
  if (!token) return { ok: false, error: 'auth_required' }
  try {
    await goLiveApi(token, 'PUT', '/api/push/preferences', { [key]: on })
    await browser.storage.local.set({ [cache]: on })
    return { ok: true }
  } catch (err) {
    log(' push preference save failed:', err?.message)
    return { ok: false, error: 'save_failed' }
  }
}

// the account's five privacy switches (PUT / GET /api/settings, the site's own store): the same cache idea as the
// push switches. A write took only when the answer says when (ts): a server that does not know the key answers ok
// and keeps nothing.
const ACCOUNT_PREF_CACHE = {
  public_cross_platform: 'hs_public_cross_platform',
  hide_chatter_stats: 'hs_hide_chatter_stats',
  hide_chat_logs: 'hs_hide_chat_logs',
  delist_channel_logs: 'hs_delist_channel_logs',
  ownNameAlerts: 'hs_own_name_alerts',
}
// the one switch that is on until the account says off (the site's default for ownNameAlerts)
const ACCOUNT_PREF_DEFAULT_ON = new Set(['ownNameAlerts'])
// every copy of the account's values the panel keeps (the privacy switches, the push kinds, the loaded note): a
// sign-out removes them all, so the next account never sees the last one's
const accountCacheKeys = () => [
  'hs_acct_loaded',
  ...Object.values(ACCOUNT_PREF_CACHE),
  ...Object.values(PUSH_PREF_CACHE),
]

async function accountPrefSet(key, on) {
  const cache = Object.hasOwn(ACCOUNT_PREF_CACHE, key) ? ACCOUNT_PREF_CACHE[key] : null
  if (!cache) return { ok: false, error: 'bad_key' }
  const token = authToken || (await getAuthCookie())
  if (!token) return { ok: false, error: 'auth_required' }
  try {
    const r = await goLiveApi(token, 'PUT', '/api/settings', { patches: { [key]: on } })
    if (typeof r?.ts !== 'number') throw new Error('not stored')
    await browser.storage.local.set({ [cache]: on })
    return { ok: true }
  } catch (err) {
    log(' account preference save failed:', err?.message)
    return { ok: false, error: 'save_failed' }
  }
}

// Copy the account's four switches into the cache the settings rows show.
async function accountPrefsRefresh(token) {
  if (!token) return
  const s = (await goLiveApi(token, 'GET', '/api/settings'))?.settings
  if (!s || typeof s !== 'object') throw new Error('no settings in the answer') // not loaded: the rows say so
  const cached = {}
  for (const [key, cache] of Object.entries(ACCOUNT_PREF_CACHE))
    cached[cache] = ACCOUNT_PREF_DEFAULT_ON.has(key) ? s?.[key] !== false : s?.[key] === true
  cached.hs_acct_loaded = true // the rows may show these values as the account's
  await browser.storage.local.set(cached)
  try {
    await browser.storage.session?.set?.({ hs_acct_read_at: Date.now() }) // when it was read: see ...IfStale
  } catch {}
}

// The worker starts again and again (MV3 sleeps it): the whole settings answer is asked for at a sign-in and then
// at most once an hour, not at every start. The stamp is in session storage (gone when the browser closes, removed
// at sign-out); an account whose values were never read in full is read now.
const ACCOUNT_PREFS_FRESH_MS = 60 * 60 * 1000
async function accountPrefsRefreshIfStale(token) {
  if (!token) return
  let at = 0
  let loaded = false
  try {
    at = Number((await browser.storage.session?.get?.('hs_acct_read_at'))?.hs_acct_read_at) || 0
    loaded = (await browser.storage.local.get('hs_acct_loaded')).hs_acct_loaded === true
  } catch {}
  const age = Date.now() - at
  if (loaded && age >= 0 && age < ACCOUNT_PREFS_FRESH_MS) return
  await accountPrefsRefresh(token)
}

async function goLiveSetMode(mode) {
  const token = authToken || (await getAuthCookie())
  if (!token) return { ok: false, error: 'auth_required' }
  const next = mode === 'picked' ? 'picked' : 'all'
  try {
    await goLiveApi(token, 'PUT', '/api/push/preferences', { going_live_mode: next })
    await browser.storage.local.set({ hs_golive_mode: next })
    return { ok: true }
  } catch (err) {
    log(' going-live mode save failed:', err?.message)
    return { ok: false, error: 'save_failed' }
  }
}

// keys: ['twitch/shroud', …] — pick (on) or unpick (off). The server's set is replaced whole,
// so it is read first: a pick made on the site since the last refresh survives this one.
function goLivePick(keys, on) {
  const run = async () => {
    const token = authToken || (await getAuthCookie())
    if (!token) return { ok: false, error: 'auth_required' }
    try {
      const saved = goLiveKeysOf((await goLiveApi(token, 'GET', '/api/push/picks'))?.picks)
      const set = new Set(saved)
      for (const k of keys.map((x) => String(x).toLowerCase())) {
        if (on) set.add(k)
        else set.delete(k)
      }
      const list = [...set]
      await goLiveApi(token, 'PUT', '/api/push/picks', {
        picks: list.map((k) => ({ platform: k.slice(0, k.indexOf('/')), channel: k.slice(k.indexOf('/') + 1) })),
      })
      await browser.storage.local.set({ hs_golive_picks: list })
      return { ok: true }
    } catch (err) {
      log(' going-live pick save failed:', err?.message)
      return { ok: false, error: 'save_failed' }
    }
  }
  const p = _goLiveSerial.then(run, run)
  _goLiveSerial = p.catch(() => {})
  return p
}

// Receive a push message and show a notification
self.addEventListener('push', (ev) => {
  let title = 'HeatSync'
  let body = ''
  // Use runtime.getURL so the icon resolves inside the extension package
  const icon = browser.runtime.getURL('icon-48.png')
  let data = {}
  try {
    if (ev.data) {
      const payload = ev.data.json()
      title = payload.title || title
      body = payload.body || body
      // Don't accept payload.icon — would let server set arbitrary URLs
      data = payload.data || {}
    }
  } catch (_e) {
    body = ev.data?.text() || ''
  }
  ev.waitUntil(self.registration.showNotification(title, { body, icon, data }))
})

self.addEventListener('notificationclick', (ev) => {
  ev.notification.close()
  const url = ev.notification.data?.url
  // Only open URLs on our own origin — server payloads are untrusted
  if (typeof url === 'string' && url.startsWith('https://heatsync.org/')) {
    ev.waitUntil(clients.openWindow(url))
  }
})
