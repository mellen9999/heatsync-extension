// YouTube Live Chat content script — message extraction, emote overlay, autocomplete, send relay
// Runs in the live_chat iframe. Lib-bundled at build time (CONFIG, cleanup, utils, browser-api available).
;(() => {
  const DEBUG = false
  const log = DEBUG ? console.log.bind(console, '[hs-youtube]') : () => {}

  const ac = new AbortController()
  const signal = ac.signal

  // Skip chat replays (VODs) — only process live chat
  if (window.location.pathname.includes('live_chat_replay')) return

  // Extract videoId from URL (?v= param or /live_chat?v=)
  const videoId = new URLSearchParams(window.location.search).get('v') || ''

  // Context validity tracking
  let extensionContextValid = true
  async function safeSendMessage(message) {
    if (!extensionContextValid) return null
    try {
      return await browser.runtime.sendMessage(message)
    } catch (err) {
      if (err.message?.includes('context invalidated')) extensionContextValid = false
      return null
    }
  }

  // ─── Emote display size ──────────────────────────────────────────────────────
  // Mirrors content.js: the `hs_emote_size` setting ("native chat emote scale",
  // 1x/2x/4x) drives `--hs-emote-height`, which .heatsync-emote-yt reads. content.js
  // only runs on twitch/kick, so YT must set the var itself or emotes would ignore
  // the user's size choice and stay locked at 28px.
  const HS_EMOTE_BASE_PX = 28
  function applyEmoteSize(size) {
    const n = parseFloat(size) || 1
    document.documentElement.style.setProperty('--hs-emote-height', `${HS_EMOTE_BASE_PX * n}px`)
  }

  // ─── Emote Inventory ─────────────────────────────────────────────────────────

  let emoteMap = new Map() // name → { name, url, hash, ... } — everything you can type (autocomplete, composer)
  // What other people's words draw as: channel + globals only. Your inventory is yours (rule 4) — a
  // yt row carries no sender emote data, so a bare word never becomes YOUR emote on someone's line.
  let renderMap = new Map()
  let renderBlockedByName = new Map()
  let blockedEmotes = new Set()
  let inventoryLoaded = false

  let channelEmotesByOwner = {} // { ownerName: emote[] } — populated from background broadcasts
  // The one owner key THIS chat belongs to (the background answers yt_ensure_channel_emotes with it).
  // Broadcasts and the stored map carry every channel the browser has open — twitch ones too — so
  // only this owner's set may reach the map, or another streamer's emotes land in this chat.
  let myOwnerKey = ''
  const normOwner = (k) =>
    String(k || '')
      .replace(/^@/, '')
      .toLowerCase()
  const ownedByMe = (owner) => !!myOwnerKey && normOwner(owner) === normOwner(myOwnerKey)

  let lastInventory = []
  let lastGlobals = []

  // The key a right-click toggles: the ONE emote under the cursor (rule 9). Blocking 7tv W leaves
  // the bttv W and a friend's W alone — the next version of the name simply shows. `was` = the
  // click is an unblock, which only has a key to flip if that emote is actually blocked.
  function ytBlockKeys(emote, was) {
    const key = emote?.hash || emote?.name
    return key && blockedEmotes.has(key) === was ? [key] : []
  }

  function rebuildEmoteMap(inventory, globals) {
    lastInventory = inventory || []
    lastGlobals = globals || []
    // Every source's version of a name, best first: channel > own > global, so the map keeps the CHANNEL
    // image for a name you also own (a channel emote beats own/global on a closer name match too).
    // The same emote carries a different hash per source, so a block is judged and applied name-wide:
    // the name is blocked when every version is, and it leaves the map (no autocomplete, no strip) but
    // chat keeps a placeholder for it.
    const versions = new Map()
    const take = (list, tier) => {
      for (const e of list || []) {
        if (!e?.name) continue
        e._ytTier = tier
        const all = versions.get(e.name)
        if (all) all.push(e)
        else versions.set(e.name, [e])
      }
    }
    for (const [owner, ownerEmotes] of Object.entries(channelEmotesByOwner)) {
      if (ownedByMe(owner) && Array.isArray(ownerEmotes)) take(rankEmotePool(ownerEmotes, 'channel'), 0)
    }
    take(inventory, 1)
    take(rankEmotePool(globals, 'global'), 2)
    const map = new Map()
    for (const [name, all] of versions) {
      const shown = all.find((e) => !blockedEmotes.has(e.hash || e.name))
      if (shown) map.set(name, shown)
    }
    const rMap = new Map()
    const rHidden = new Map()
    for (const [name, all] of versions) {
      const pub = all.filter((e) => e._ytTier !== 1)
      if (!pub.length) continue
      const shown = pub.find((e) => !blockedEmotes.has(e.hash || e.name))
      if (shown) rMap.set(name, shown)
      else rHidden.set(name, pub[0])
    }
    renderMap = rMap
    renderBlockedByName = rHidden
    emoteMap = map
    log('emote map rebuilt:', map.size, 'emotes')
    syncRows()
  }

  // Rows that went by before the emote data arrived (a reload, a slow storage read) get their emotes now,
  // and every placeholder follows the block list — a block from another tab lands here too.
  function syncRows() {
    for (const el of document.querySelectorAll('yt-live-chat-text-message-renderer #message'))
      replaceEmotesInElement(el)
    for (const img of document.querySelectorAll('img.heatsync-emote-yt')) {
      img.toggleAttribute('data-hs-blocked', renderBlockedByName.has(img.alt) && !renderMap.has(img.alt))
    }
  }

  async function loadEmoteInventory() {
    try {
      // Fast path: storage
      const stored = await browser.storage.local.get([
        'emote_inventory',
        'global_emotes',
        'blocked_emotes',
        'local_blocked_emotes',
      ])
      // server blocks + the ones filed while logged out (background persists them apart)
      if (stored.blocked_emotes || stored.local_blocked_emotes)
        blockedEmotes = new Set([...(stored.blocked_emotes || []), ...(stored.local_blocked_emotes || [])])
      // channel sets live in the background's IndexedDB; broadcasts that already landed win
      const resp = await safeSendMessage({ type: 'get_channel_emotes_map' }).catch(() => null)
      if (resp?.map && typeof resp.map === 'object') channelEmotesByOwner = { ...resp.map, ...channelEmotesByOwner }
      if (stored.emote_inventory || stored.global_emotes) {
        rebuildEmoteMap(stored.emote_inventory || [], stored.global_emotes || [])
        inventoryLoaded = true
      }
      // Background fallback
      if (!inventoryLoaded) {
        const resp = await safeSendMessage({ type: 'get_inventory' })
        if (resp?.emotes) {
          rebuildEmoteMap(resp.emotes, stored.global_emotes || [])
          inventoryLoaded = true
        }
      }
    } catch (e) {
      log('emote load failed:', e.message)
    }
  }

  // Listen for inventory updates from background
  const ytInventoryListener = (msg, _sender, sendResponse) => {
    if (msg.type === 'inventory_update' && msg.emotes) {
      chrome.storage.local
        .get(['global_emotes'])
        .then((stored) => {
          rebuildEmoteMap(msg.emotes, stored.global_emotes || [])
        })
        .catch((e) => log('storage read failed (inventory_update):', e?.message))
    } else if (msg.type === 'global_emotes_update' && msg.emotes) {
      chrome.storage.local
        .get(['emote_inventory'])
        .then((stored) => {
          rebuildEmoteMap(stored.emote_inventory || [], msg.emotes)
        })
        .catch((e) => log('storage read failed (global_emotes_update):', e?.message))
    } else if (msg.type === 'blocked_update' && Array.isArray(msg.blocked)) {
      blockedEmotes = new Set(msg.blocked)
      chrome.storage.local
        .get(['emote_inventory', 'global_emotes'])
        .then((stored) => {
          rebuildEmoteMap(stored.emote_inventory || [], stored.global_emotes || [])
        })
        .catch((e) => log('storage read failed (blocked_update):', e?.message))
    } else if (msg.type === 'channel_emotes_update' && Array.isArray(msg.emotes) && msg.channelOwner) {
      channelEmotesByOwner[msg.channelOwner] = msg.emotes
      // Cap to most-recent 20 owners — long sessions with many channel switches
      // would otherwise grow this object forever.
      const keys = Object.keys(channelEmotesByOwner).filter((k) => !ownedByMe(k))
      if (keys.length > 20) {
        for (let i = 0; i < keys.length - 20; i++) delete channelEmotesByOwner[keys[i]]
      }
      chrome.storage.local
        .get(['emote_inventory', 'global_emotes'])
        .then((stored) => {
          rebuildEmoteMap(stored.emote_inventory || [], stored.global_emotes || [])
        })
        .catch((e) => log('storage read failed (channel_emotes_update):', e?.message))
    } else if (msg.type === 'youtube_history_request') {
      // Replay the list as it stands, oldest first. The overlay drops ids it already holds, so a row
      // it did get live is not doubled.
      for (const n of document.querySelectorAll('yt-live-chat-item-list-renderer #items > *')) {
        const payload = _ytPayloadByNode.get(n)
        if (payload) safeSendMessage(payload)
      }
    } else if (msg.type === 'youtube_send_relay') {
      // When awaitConfirm is set (server-relay path), wait for the message to
      // appear in the chat list before acking. Either way, forward the real
      // relay result — never report a dropped/failed send as "sent".
      if (msg.awaitConfirm) {
        handleSendRelay(msg).then((result) => {
          try {
            sendResponse(result || { ok: false, error: 'no_result' })
          } catch {}
        })
        return true
      }
      handleSendRelay(msg)
        .then((result) => {
          try {
            sendResponse(result || { ok: false, error: 'no_result' })
          } catch {}
        })
        .catch((e) => {
          try {
            sendResponse({ ok: false, error: e?.message || 'send_failed' })
          } catch {}
        })
      return true
    } else if (msg.type === 'youtube_insert_emote') {
      handleInsertEmote(msg.emoteName)
      sendResponse({ ok: true })
      return true
    } else if (msg.type === 'youtube_mod_relay') {
      handleYtModAction(msg)
        .then((result) => {
          try {
            sendResponse(result || { ok: false, error: 'no_result' })
          } catch {}
        })
        .catch((e) => {
          try {
            sendResponse({ ok: false, error: e?.message || 'yt_mod_failed' })
          } catch {}
        })
      return true
    } else if (msg.type === 'youtube_bridge_ping') {
      // Background polls this on an auto-opened live_chat bridge tab to learn
      // when it's actually ready to send: chat input present AND not disabled.
      // A logged-out / members-only / slow-mode box is present-but-disabled, so
      // we report both flags and never claim "ready" until the send would land.
      try {
        const inputRenderer = document.querySelector('yt-live-chat-text-input-field-renderer')
        const input = inputRenderer?.querySelector('div#input[contenteditable]')
        const disabled = input ? input.getAttribute('aria-disabled') === 'true' : false
        // Restricted participation (subscribers-only / members-only) removes
        // the input entirely — report the reason so background can fail fast
        // with it instead of polling into a 12s bridge_timeout.
        const restrictedMsg = input
          ? null
          : document
              .querySelector('yt-live-chat-restricted-participation-renderer')
              ?.querySelector('#message, yt-formatted-string')
              ?.textContent?.trim() || null
        sendResponse({ ok: true, hasInput: !!input, disabled, restrictedMsg })
      } catch (e) {
        try {
          sendResponse({ ok: false, error: e?.message || 'ping_failed' })
        } catch {}
      }
      return true
    }
  }
  chrome.runtime.onMessage.addListener(ytInventoryListener)
  // Live-apply the emote-size choice (hs_emote_size, local) from the picker / options.
  const ytStorageListener = (changes, area) => {
    if (area === 'local' && changes.hs_emote_size) applyEmoteSize(changes.hs_emote_size.newValue)
  }
  chrome.storage.onChanged.addListener(ytStorageListener)
  window.addEventListener(
    'pagehide',
    () => {
      try {
        chrome.runtime.onMessage.removeListener(ytInventoryListener)
      } catch {}
      try {
        chrome.storage.onChanged.removeListener(ytStorageListener)
      } catch {}
    },
    { once: true },
  )

  // ─── Emote Replacement ────────────────────────────────────────────────────────

  function isZeroWidth(emote) {
    if (!emote) return false
    if (emote.zeroWidth === true) return true
    if (typeof emote.flags === 'number' && emote.flags & 257) return true
    return false
  }

  function replaceEmotesInElement(messageEl) {
    if (!messageEl || (renderMap.size === 0 && renderBlockedByName.size === 0)) return

    const walker = document.createTreeWalker(messageEl, NodeFilter.SHOW_TEXT)
    const textNodes = []
    while (walker.nextNode()) textNodes.push(walker.currentNode)

    for (const textNode of textNodes) {
      const text = textNode.textContent
      if (!text?.trim()) continue

      const words = text.split(/(\s+)/)
      let hasEmote = false
      for (const w of words) {
        if (renderMap.has(w) || renderBlockedByName.has(w)) {
          hasEmote = true
          break
        }
      }
      if (!hasEmote) continue

      const frag = document.createDocumentFragment()
      let currentStack = null // active <span class="heatsync-emote-stack"> or null
      let lastImg = null // the emote a modifier word (w! h! ffzX c!#hex …) attaches to
      let gap = '' // whitespace since the last emote: kept between words, absorbed into a stack or modifier

      const flushGap = () => {
        if (gap) frag.appendChild(document.createTextNode(gap))
        gap = ''
      }

      for (const word of words) {
        if (!word.trim()) {
          gap += word
          continue
        }
        // a modifier word rides on the emote just before it, the way twitch and kick read it. It wins over
        // an emote of the same name: BTTV lists `w!` and friends as emotes, which are these modifiers
        const mod = lastImg ? hsModClassify(word) : null
        if (mod?.kind === 'modifier') {
          hsModApplyToImg(lastImg, mod.mods, mod.hue, mod.words)
          gap = ''
          continue
        }
        const emote = renderMap.get(word) || renderBlockedByName.get(word)
        if (emote) {
          const img = document.createElement('img')
          img.src = hsNativeRowUrl(emote)
          img.addEventListener('error', () => hsOwnCopyFallback(img))
          img.alt = emote.name
          if (!renderMap.has(word)) img.dataset.hsBlocked = '1'
          if (emote.hash) img.dataset.emoteHash = emote.hash
          img.className = 'heatsync-emote-yt'
          img.loading = 'lazy'
          lastImg = img

          if (isZeroWidth(emote) && currentStack) {
            // Stack onto the previous non-zero-width emote; the space between them is absorbed
            gap = ''
            currentStack.appendChild(img)
          } else {
            // Non-zero-width emote: start a new potential stack anchor
            flushGap()
            currentStack = document.createElement('span')
            currentStack.className = 'heatsync-emote-stack'
            currentStack.appendChild(img)
            frag.appendChild(currentStack)
          }
          continue
        }
        // Any other word breaks the stacking chain
        flushGap()
        currentStack = null
        lastImg = null
        frag.appendChild(document.createTextNode(word))
      }
      flushGap()
      textNode.parentNode.replaceChild(frag, textNode)
    }
  }

  // ─── 7TV Cosmetics (via heatsync profile linkage) ────────────────────────────

  const YT_COSMETICS_TTL = 30 * 60 * 1000 // 30 minutes
  const YT_COSMETICS_MAX = 500
  const YT_COSMETICS_PENDING_MAX = 8

  // username → { paint, badge, fetchedAt } | null (null = no profile/no cosmetics
  // via twitch AND no cosmetics via the yt-google fallback)
  const ytCosmeticsCache = new Map()
  // username → channelId (UC id, or null if not yet seen) — carried from queue
  // time to flush time so the google-id fallback has something to look up.
  const ytCosmeticsPending = new Map()
  let ytCosmeticsBatchTimer = null

  function get7TVBadgeUrl(badge) {
    if (!badge?.host) return ''
    const files = badge.host.files || []
    const file =
      files.find((f) => f.name?.endsWith('.webp')) || files.find((f) => f.name?.endsWith('.avif')) || files[0]
    if (!file) return ''
    const base = badge.host.url || ''
    const fullBase = base.startsWith('//') ? `https:${base}` : base
    return (fullBase.endsWith('/') ? fullBase : `${fullBase}/`) + file.name
  }

  function applyPaintToElement(el, paint) {
    if (!paint) return
    // 7TV paints stand down for a saved heatsync paint — inline style outranks
    // the hsp-<hash> class rule, so without this a 7TV batch resolving second
    // erases a paid paint. Same guard as src/content/content.js.
    if (el?.classList) {
      for (const c of el.classList) if (c.startsWith('hsp-')) return
    }
    const fn = (paint.function || '').toLowerCase()
    if (fn === 'url' && paint.image_url) {
      if (!/^https:\/\//.test(paint.image_url)) return
      const safeCssUrl = paint.image_url.replace(/[()'"\\]/g, encodeURIComponent)
      el.style.backgroundImage = `url(${safeCssUrl})`
      el.style.backgroundSize = 'cover'
    } else if ((fn === 'linear-gradient' || fn === 'radial-gradient') && paint.stops?.length) {
      const stops = paint.stops
        .map((s) => {
          const r = (s.color >>> 24) & 0xff
          const g = (s.color >>> 16) & 0xff
          const b = (s.color >>> 8) & 0xff
          const a = (s.color & 0xff) / 255
          return `rgba(${r},${g},${b},${a.toFixed(2)}) ${Math.round(s.at * 100)}%`
        })
        .join(', ')
      const safeAngle = Number.isFinite(Number(paint.angle)) ? Number(paint.angle) : 0
      const safeShape = /^(circle|ellipse)$/.test(paint.shape) ? paint.shape : 'circle'
      if (fn === 'linear-gradient') {
        el.style.backgroundImage = `linear-gradient(${safeAngle}deg, ${stops})` // doctrine: paint art
      } else {
        el.style.backgroundImage = `radial-gradient(${safeShape}, ${stops})` // doctrine: paint art
      }
    } else if (paint.color) {
      const r = (paint.color >>> 24) & 0xff
      const g = (paint.color >>> 16) & 0xff
      const b = (paint.color >>> 8) & 0xff
      const a = (paint.color & 0xff) / 255
      el.style.color = `rgba(${r},${g},${b},${a.toFixed(2)})`
      return
    } else {
      return
    }
    el.style.webkitBackgroundClip = 'text'
    el.style.webkitTextFillColor = 'transparent'
    el.style.backgroundClip = 'text'
    if (paint.shadows?.length) {
      el.style.filter = paint.shadows
        .map((s) => {
          const r = (s.color >>> 24) & 0xff
          const g = (s.color >>> 16) & 0xff
          const b = (s.color >>> 8) & 0xff
          const a = (s.color & 0xff) / 255
          return `drop-shadow(${Number(s.x_offset) || 0}px ${Number(s.y_offset) || 0}px ${Number(s.radius) || 0}px rgba(${r},${g},${b},${a.toFixed(2)}))`
        })
        .join(' ')
    }
    el.dataset.hsPaintApplied = '1'
  }

  function applyYtCosmeticsToMessage(node, username) {
    // Guard: this is called after async cosmetics fetch (~1-2s); the message
    // node may have been recycled by YouTube's chat virtualizer or the page
    // may have torn down. Avoid mutating detached DOM.
    if (!node?.isConnected) return
    const cosmetic = ytCosmeticsCache.get(username)
    if (!cosmetic) return

    const nameEl = node.querySelector('#author-name')
    if (!nameEl) return

    // Badge — insert before author name element
    if (cosmetic.badge && !node.dataset.hs7tvYtBadgeDone) {
      const url = get7TVBadgeUrl(cosmetic.badge)
      if (url && /^https:\/\//.test(url)) {
        const img = document.createElement('img')
        img.className = 'hs-7tv-badge hs-yt-cosmetic-badge'
        img.src = url
        const title = cosmetic.badge.tooltip || cosmetic.badge.name || '7TV'
        img.title = title
        img.alt = title
        nameEl.parentNode.insertBefore(img, nameEl)
        node.dataset.hs7tvYtBadgeDone = '1'
      }
    }

    // Paint — gradient/color on author name text
    if (cosmetic.paint && !nameEl.dataset.hsPaintApplied) {
      applyPaintToElement(nameEl, cosmetic.paint)
    }
  }

  function queueYtCosmeticsLookup(username, channelId) {
    if (!username) return
    const cached = ytCosmeticsCache.get(username)
    if (cached !== undefined && Date.now() - (cached?.fetchedAt ?? 0) < YT_COSMETICS_TTL) return
    if (ytCosmeticsPending.has(username)) return
    ytCosmeticsPending.set(username, channelId || null)
    if (ytCosmeticsPending.size >= YT_COSMETICS_PENDING_MAX) {
      if (ytCosmeticsBatchTimer) {
        clearTimeout(ytCosmeticsBatchTimer)
        ytCosmeticsBatchTimer = null
      }
      flushYtCosmeticsBatch()
      return
    }
    if (!ytCosmeticsBatchTimer) {
      if (signal.aborted) return
      ytCosmeticsBatchTimer = cleanup.setTimeout(() => {
        ytCosmeticsBatchTimer = null
        if (signal.aborted) return
        flushYtCosmeticsBatch()
      }, 600)
    }
  }
  signal.addEventListener(
    'abort',
    () => {
      if (ytCosmeticsBatchTimer) {
        cleanup.clearTimeout(ytCosmeticsBatchTimer)
        ytCosmeticsBatchTimer = null
      }
      // Clear cosmetics caches so cross-video bleed can't happen on next mount
      ytCosmeticsCache.clear()
      ytCosmeticsPending.clear()
      // HS spec-paint state too (sheet node is cleanup-tracked separately)
      if (ytHsPaintTimer) {
        cleanup.clearTimeout(ytHsPaintTimer)
        ytHsPaintTimer = null
      }
      ytHsPaintCache.clear()
      ytHsColorCache.clear()
      ytHsPaintPending.clear()
      ytHsPaintHashes.clear()
      ytHsPaintSheet = null
    },
    { once: true },
  )

  async function flushYtCosmeticsBatch() {
    if (ytCosmeticsPending.size === 0) return
    const entries = [...ytCosmeticsPending].slice(0, YT_COSMETICS_PENDING_MAX)
    entries.forEach(([u]) => ytCosmeticsPending.delete(u))

    const now = Date.now()

    await Promise.all(
      entries.map(async ([username, channelId]) => {
        try {
          // Step 1: resolve heatsync profile → twitch_id
          const profileResp = await safeSendMessage({
            type: 'api_fetch',
            path: `/api/profile/${encodeURIComponent(username)}`,
            method: 'GET',
          })
          const twitchId = profileResp?.data?.twitch_id || profileResp?.twitch_id || null
          if (twitchId) {
            // Step 2a: fetch 7TV cosmetics via the twitch-id path
            const cosmeticResp = await safeSendMessage({
              type: 'get_user_cosmetics',
              twitchIds: [twitchId],
            })
            const cosmetic = cosmeticResp?.cosmetics?.[twitchId] || null
            evictYtCache()
            ytCosmeticsCache.set(username, {
              paint: cosmetic?.paint || null,
              badge: cosmetic?.badge || null,
              fetchedAt: now,
            })
            return
          }

          // No linked Twitch account — fall back to 7TV's YouTube/"google" id
          // space so yt-only chatters still get their paint/badge. A missing
          // twitch_id must never get cached as a bare negative here; it has
          // to fall through to this lookup every time before landing on a
          // real result (positive or genuine double-negative).
          if (channelId) {
            const googleResp = await safeSendMessage({
              type: 'get_youtube_user_cosmetics',
              channelIds: [channelId],
            })
            const cosmetic = googleResp?.cosmetics?.[channelId] || null
            evictYtCache()
            ytCosmeticsCache.set(username, {
              paint: cosmetic?.paint || null,
              badge: cosmetic?.badge || null,
              fetchedAt: now,
            })
            return
          }

          // Neither twitch_id nor a resolvable channel id — genuinely nothing
          // to look up. Cache null so we don't refetch for 30min.
          evictYtCache()
          ytCosmeticsCache.set(username, { paint: null, badge: null, fetchedAt: now })
        } catch (e) {
          log('yt cosmetics fetch failed for', username, e?.message)
          evictYtCache()
          ytCosmeticsCache.set(username, { paint: null, badge: null, fetchedAt: now })
        }
      }),
    )

    // Apply to any already-rendered messages waiting on cosmetics
    applyPendingYtCosmetics(entries.map(([u]) => u))

    // Drain remainder if any
    if (ytCosmeticsPending.size > 0 && !ytCosmeticsBatchTimer) {
      if (signal.aborted) return
      ytCosmeticsBatchTimer = cleanup.setTimeout(() => {
        ytCosmeticsBatchTimer = null
        if (signal.aborted) return
        flushYtCosmeticsBatch()
      }, 2000)
    }
  }

  function evictYtCache() {
    if (ytCosmeticsCache.size >= YT_COSMETICS_MAX) {
      ytCosmeticsCache.delete(ytCosmeticsCache.keys().next().value)
    }
  }

  // ─── HeatSync spec paints (bought paints, yt_<UCid> id-space) ────────────────
  // Mirrors the overlay pipeline (src/multichat/paints.js): batch fetch_paints
  // via the BG SW (content scripts never fetch heatsync.org — CF 503s them),
  // compile each distinct spec ONCE via the embedded lib/paint-spec.js
  // compiler (build.js appends it to this bundle's lib — behavior parity with
  // the overlay/site is the whole point), inject per-hash CSS into one sheet,
  // apply as an .hsp-<hash> class. HS paint outranks the 7TV paint: the 7TV
  // branch keys off nameEl.dataset.hsPaintApplied, and applying clears the
  // inline style 7TV may have set (inline beats class in the cascade).
  const YT_HSPAINT_BATCH = 50
  const YT_HSPAINT_DELAY = 250
  const YT_HSPAINT_CACHE_MAX = 500
  // ytHsPaintCache (uid -> spec) is FIFO-capped above, but a hash can outlive
  // every uid that referenced it — evicting the uid never removed its rule
  // from the sheet or its entry here. Capped separately; on overflow the
  // sheet is rebuilt from only the hashes still referenced by a surviving
  // cache entry (see rebuildYtHsPaintSheetIfOverCap below).
  const YT_HSPAINT_HASH_MAX = 500
  const ytHsPaintCache = new Map() // uid -> { spec: object|null, hash: string|null }
  const ytHsPaintPending = new Set()
  // uid -> picked name colour ("#RRGGBB" | null). Rides the same /api/paints
  // response as the specs; youtube has no native chat colour to protect, so a
  // viewer's picked colour is simply theirs (a paint still outranks it).
  const ytHsColorCache = new Map()
  const YT_HEX_RE = /^#[0-9a-fA-F]{6}$/
  const ytHsPaintHashes = new Map() // hash -> compiled css rule (Map, not Set, so a rebuild needn't recompile)
  let ytHsPaintTimer = null
  let ytHsPaintSheet = null
  const YT_HSPAINT_SHEET_BASE =
    'html[data-hs-paint-anim="never"] [class*="hsp-"],html[data-hs-paint-anim="never"] [class*="hsp-"] *{animation-play-state:paused !important;}' +
    '[class*="hsp-"]:hover,[class*="hsp-"]:hover span{animation-play-state:paused !important;background:var(--hs-fg) !important;-webkit-background-clip:border-box !important;background-clip:border-box !important;color:var(--hs-bg) !important;transform:none !important;}'

  // The compiler comes from the build-time paint-spec.js embed; typeof-guard
  // every entry point so a bundle built without it degrades to no HS paints
  // instead of a ReferenceError killing the whole content script.
  function ytHsPaintReady() {
    return (
      typeof compilePaintCss === 'function' &&
      typeof hashPaintSpec === 'function' &&
      // paintNeedsSpans is the compiler's name for this. It was renamed on
      // 2026-08-16 ("resync the compiler with the site") and this file never
      // followed, so the guard was false from that day on and HeatSync paints
      // stopped rendering on native youtube chat entirely.
      typeof paintNeedsSpans === 'function' &&
      typeof paintNameHtmlFor === 'function' &&
      typeof paintMarkupMode === 'function' &&
      typeof paintPhaseNow === 'function'
    )
  }

  function ensureYtHsPaintSheet() {
    if (ytHsPaintSheet?.isConnected) return ytHsPaintSheet
    ytHsPaintSheet = document.getElementById('hs-yt-paints')
    if (!ytHsPaintSheet) {
      ytHsPaintSheet = document.createElement('style')
      ytHsPaintSheet.id = 'hs-yt-paints'
      // Same base rules as the overlay sheet (paints.js ensureHsPaintSheet):
      // one animatePaints kill-switch + the hover freeze (plain white/black
      // chip, transform:none so rotation effects don't freeze edge-on).
      // Gated on the setting, NOT prefers-reduced-motion — see the long note in
      // paints.js: the media query is a browser flag, and a chromium run with
      // --force-prefers-reduced-motion froze every paint on the page forever.
      ytHsPaintSheet.textContent = YT_HSPAINT_SHEET_BASE
      document.head.appendChild(cleanup.trackNode ? cleanup.trackNode(ytHsPaintSheet) : ytHsPaintSheet)
    }
    return ytHsPaintSheet
  }

  function queueYtHsPaint(uid) {
    if (!uid || !ytHsPaintReady()) return
    if (ytHsPaintCache.has(uid) || ytHsPaintPending.has(uid)) return
    ytHsPaintPending.add(uid)
    if (ytHsPaintPending.size >= YT_HSPAINT_BATCH) {
      if (ytHsPaintTimer) {
        cleanup.clearTimeout(ytHsPaintTimer)
        ytHsPaintTimer = null
      }
      flushYtHsPaintBatch()
      return
    }
    if (!ytHsPaintTimer && !signal.aborted) {
      ytHsPaintTimer = cleanup.setTimeout(() => {
        ytHsPaintTimer = null
        if (!signal.aborted) flushYtHsPaintBatch()
      }, YT_HSPAINT_DELAY)
    }
  }

  async function flushYtHsPaintBatch() {
    if (!ytHsPaintPending.size) return
    const batch = [...ytHsPaintPending].slice(0, YT_HSPAINT_BATCH)
    batch.forEach((id) => ytHsPaintPending.delete(id))
    let paints = null
    let colors = null
    try {
      const resp = await safeSendMessage({ type: 'fetch_paints', userIds: batch })
      if (resp?.paints && typeof resp.paints === 'object') paints = resp.paints
      if (resp?.colors && typeof resp.colors === 'object') colors = resp.colors
    } catch (_) {}
    const changed = []
    if (colors) {
      for (const id of batch) {
        const c = typeof colors[id] === 'string' && YT_HEX_RE.test(colors[id]) ? colors[id] : null
        if (c !== (ytHsColorCache.get(id) ?? null)) changed.push(id)
        if (!ytHsColorCache.has(id) && ytHsColorCache.size >= YT_HSPAINT_CACHE_MAX) {
          ytHsColorCache.delete(ytHsColorCache.keys().next().value)
        }
        ytHsColorCache.set(id, c)
      }
    }
    if (paints) {
      // BG only includes CONFIRMED answers (spec or null). An absent key is a
      // transient failure — requeue it, never cache a false negative.
      for (const id of batch) {
        if (!Object.hasOwn(paints, id)) {
          ytHsPaintPending.add(id)
          continue
        }
        const spec = paints[id]
        let hash = null
        if (spec) {
          try {
            hash = hashPaintSpec(spec)
            if (hash && !ytHsPaintHashes.has(hash)) {
              const css = compilePaintCss(spec, `.hsp-${hash}`, { hash })
              if (css) {
                ensureYtHsPaintSheet().textContent += css
                ytHsPaintHashes.set(hash, css)
              } else hash = null
            }
          } catch (_) {
            hash = null
          }
        }
        if (ytHsPaintCache.size >= YT_HSPAINT_CACHE_MAX) {
          ytHsPaintCache.delete(ytHsPaintCache.keys().next().value)
        }
        ytHsPaintCache.set(id, { spec: hash ? spec : null, hash })
        if (hash) changed.push(id)
      }
    } else {
      for (const id of batch) ytHsPaintPending.add(id)
    }
    rebuildYtHsPaintSheetIfOverCap()
    // Retro-apply to rows already rendered before the fetch resolved.
    if (changed.length) {
      const container = document.querySelector('yt-live-chat-item-list-renderer #items')
      if (container) {
        const uidSet = new Set(changed)
        container.querySelectorAll('[data-hs-yt-paint-uid]').forEach((node) => {
          if (!uidSet.has(node.dataset.hsYtPaintUid)) return
          applyYtHsName(node.querySelector('#author-name'), node.dataset.hsYtPaintUid)
        })
      }
    }
    if (ytHsPaintPending.size && !ytHsPaintTimer && !signal.aborted) {
      ytHsPaintTimer = cleanup.setTimeout(() => {
        ytHsPaintTimer = null
        if (!signal.aborted) flushYtHsPaintBatch()
      }, YT_HSPAINT_DELAY * 5)
    }
  }

  // ytHsPaintCache evicts old uids (FIFO, capped above), but a hash a uid
  // referenced stays in ytHsPaintHashes — and its rule in the sheet — forever;
  // nothing ever removed it. Once the distinct-hash count exceeds the cap,
  // rebuild both from only the hashes a surviving cache entry still points
  // at, so a long session's unique-paint count can't grow the sheet without
  // bound. No recompile needed — ytHsPaintHashes already holds each hash's
  // css.
  function rebuildYtHsPaintSheetIfOverCap() {
    if (ytHsPaintHashes.size <= YT_HSPAINT_HASH_MAX) return
    const surviving = new Set()
    for (const entry of ytHsPaintCache.values()) {
      if (entry.hash) surviving.add(entry.hash)
    }
    const next = new Map()
    let css = YT_HSPAINT_SHEET_BASE
    for (const hash of surviving) {
      const rule = ytHsPaintHashes.get(hash)
      if (!rule) continue // spec was cached but never got a rule (shouldn't happen, defensive)
      next.set(hash, rule)
      css += rule
    }
    ytHsPaintHashes.clear()
    for (const [hash, rule] of next) ytHsPaintHashes.set(hash, rule)
    if (ytHsPaintSheet) ytHsPaintSheet.textContent = css
  }

  /** Apply a cached HS paint to the author-name element. Returns true when a
   * paint class was applied (caller/7TV branch must then leave it alone). */
  function applyYtHsPaint(nameEl, uid) {
    if (!nameEl || !uid || !ytHsPaintReady()) return false
    const entry = ytHsPaintCache.get(uid)
    if (!entry?.hash) return false
    const cls = `hsp-${entry.hash}`
    if (!nameEl.classList.contains(cls)) {
      for (const c of [...nameEl.classList]) if (c.startsWith('hsp-')) nameEl.classList.remove(c)
      nameEl.classList.add(cls)
    }
    // Inline style (yt's own color, or a 7TV paint applied earlier) has higher
    // specificity than any class rule — clear it or the paint silently loses.
    if (nameEl.hasAttribute('style')) nameEl.removeAttribute('style')
    // THE NAME BOX IS NOT OPTIONAL: every compiled rule addresses
    // `.hsp-<hash>>.hs-name`, so a class with no box under it paints nothing.
    // The markup comes from the same compiler that wrote the rules
    // (paintNameHtmlFor, escaped), once — the box being there is the marker.
    const boxed = nameEl.firstElementChild?.classList.contains(NAME_BOX_CLASS)
    if (!boxed && nameEl.textContent) {
      nameEl.innerHTML = paintNameHtmlFor(nameEl.textContent, paintMarkupMode(entry.spec))
    }
    nameEl.style.setProperty('--hsp-t', paintPhaseNow())
    nameEl.dataset.hsPaintApplied = '1'
    return true
  }

  /** The row's name in full: a heatsync paint if there is one, else the
   * viewer's picked colour (unless a 7TV paint already owns the fill). */
  function applyYtHsName(nameEl, uid) {
    if (!nameEl || !uid) return
    const colour = ytHsColorCache.get(uid) || ''
    const painted = applyYtHsPaint(nameEl, uid)
    if (painted) {
      // a paint owns the fill; the colour shows through an underlay as --hs-name-c
      if (colour) nameEl.style.setProperty('--hs-name-c', colour)
    } else if (colour && !nameEl.dataset.hsPaintApplied) {
      nameEl.style.color = colour
    }
  }

  function applyPendingYtCosmetics(usernames) {
    const container = document.querySelector('yt-live-chat-item-list-renderer #items')
    if (!container) return
    const userSet = new Set(usernames)
    container.querySelectorAll('[data-hs-yt-user]').forEach((node) => {
      if (node.dataset.hs7tvYtDone === '1') return
      const username = node.dataset.hsYtUser
      if (userSet.has(username)) {
        applyYtCosmeticsToMessage(node, username)
        node.dataset.hs7tvYtDone = '1'
      }
    })
  }

  // ─── CSS Injection ────────────────────────────────────────────────────────────

  function injectStyles() {
    if (document.getElementById('heatsync-yt-styles')) return
    const style = document.createElement('style')
    style.id = 'heatsync-yt-styles'
    style.textContent = `
      .heatsync-emote-stack {
        display: inline-block !important;
        position: relative !important;
        vertical-align: middle !important;
      }
      .heatsync-emote-stack > img:not(:first-child) {
        position: absolute !important;
        inset: 0 !important;
        margin: auto !important;
        z-index: 2 !important;
      }
      @property --hs-fx-hue { syntax: "<angle>"; inherits: false; initial-value: 0deg; }
      img.hs-fx-rainbow{ animation: hs-fx-rainbow 2s linear infinite; }
      @keyframes hs-fx-rainbow { from { --hs-fx-hue: 0deg; } to { --hs-fx-hue: 360deg; } }
      img.hs-fx-party{ animation: hs-fx-party 1.5s linear infinite; }
      @keyframes hs-fx-party { from { --hs-fx-hue: 0deg; } to { --hs-fx-hue: 360deg; } }
      img.hs-fx-spin{ animation: hs-fx-spin 1.5s linear infinite; }
      @keyframes hs-fx-spin { from { rotate: 0deg; } to { rotate: 360deg; } }
      img.hs-fx-shake{ animation: hs-fx-shake 500ms step-start infinite; }
      @keyframes hs-fx-shake {
        0%{translate:0 1px}10%{translate:2px 0}20%{translate:1px -2px}30%{translate:-2px 1px}
        40%{translate:0 -1px}50%{translate:2px 2px}60%{translate:-1px -1px}70%{translate:-2px 2px}
        80%{translate:2px 1px}90%{translate:-1px -2px}100%{translate:1px 0}
      }
      img.hs-fx-hyper{ animation: hs-fx-hyper 0.1s linear infinite; }
      @keyframes hs-fx-hyper {
        0%{translate:1px 1px}10%{translate:-1px -2px}20%{translate:-3px 0}30%{translate:3px 2px}
        40%{translate:1px -1px}50%{translate:-1px 2px}60%{translate:-3px 1px}70%{translate:3px 1px}
        80%{translate:-1px -1px}90%{translate:1px 2px}100%{translate:1px -2px}
      }
      img.hs-fx-bounce{ transform-origin: bottom center; animation: hs-fx-bounce 0.5s linear infinite; }
      @keyframes hs-fx-bounce {
        0%{scale:.8 1}10%{scale:.9 .8}20%{scale:1 .4}25%{scale:1.2 .3}30%{scale:1 .4}
        40%{scale:.9 .8}50%{scale:.8 1}60%{scale:.9 .8}70%{scale:1 .4}75%{scale:1.2 .3}
        80%{scale:1 .4}90%{scale:.9 .8}100%{scale:.8 1}
      }
      img.hs-fx-jam{ animation: hs-fx-jam 0.6s linear infinite; }
      @keyframes hs-fx-jam {
        0%{translate:-2px -2px;rotate:-6deg}10%{translate:-1.5px -2px;rotate:-8deg}
        20%{translate:1px -1.5px;rotate:-8deg}30%{translate:3px 2.5px;rotate:-6deg}
        40%{translate:3px 4px;rotate:-2deg}50%{translate:2px 4px;rotate:3deg}
        60%{translate:1px 4px;rotate:3deg}70%{translate:-.5px 3px;rotate:2deg}
        80%{translate:-1.25px 1px;rotate:0deg}90%{translate:-1.75px -.5px;rotate:-2deg}
        100%{translate:-2px -2px;rotate:-5deg}
      }
      img.hs-fx-slide{ animation: hs-fx-slide 1.5s linear infinite; }
      @keyframes hs-fx-slide { from{translate:-50% 0} to{translate:50% 0} }
      img.hs-fx-arrive{ animation: hs-fx-arrive 3s linear infinite; }
      @keyframes hs-fx-arrive {
        0%{translate:-18px 0;scale:.1}20%{translate:-18px 0;scale:.1}
        45%{translate:0 0;scale:1}100%{translate:0 0;scale:1}
      }
      img.hs-fx-leave{ animation: hs-fx-leave 3s linear infinite; }
      @keyframes hs-fx-leave {
        0%{translate:0 0;scale:1}55%{translate:0 0;scale:1}
        80%{translate:18px 0;scale:.1}100%{translate:18px 0;scale:.1}
      }
      .heatsync-emote-yt[data-hs-blocked] {
        object-fit: none !important;
        object-position: 10000px 10000px !important; /* the picture slides out of its box; the outline stays (opacity would hide both) */
        outline: calc(2px / var(--hs-mod-scale, 1)) dashed var(--hs-fg) !important;
        outline-offset: calc(-2px / var(--hs-mod-scale, 1)) !important;
        cursor: pointer !important;
      }
      .heatsync-emote-preview {
        position: fixed !important;
        z-index: 2147483647 !important;
        pointer-events: none !important;
        background: var(--hs-bg) !important;
        padding: 6px !important;
        display: none !important;
      }
      .heatsync-emote-preview.active { display: block !important; }
      .heatsync-emote-preview .row { display: flex !important; gap: 12px !important; align-items: flex-start !important; }
      .heatsync-emote-preview .item { display: flex !important; flex-direction: column !important; align-items: center !important; }
      .heatsync-emote-preview img { display: block !important; image-rendering: pixelated !important; }
      .heatsync-emote-preview .name {
        color: var(--hs-fg) !important;
        font: 600 13px monospace !important;
        margin-top: 4px !important;
      }
      .heatsync-emote-yt {
        height: var(--hs-emote-height, 28px) !important;
        width: auto !important;
        max-width: none !important;
        max-height: none !important;
        vertical-align: middle !important;
        margin: -2px 1px !important;
        display: inline !important;
      }
      .hs-yt-cosmetic-badge {
        height: 18px !important;
        width: auto !important;
        vertical-align: middle !important;
        margin-right: 3px !important;
        display: inline-block !important;
        cursor: default;
      }
      .hs-yt-autocomplete {
        position: absolute;
        bottom: 100%;
        left: 0;
        right: 0;
        background: var(--hs-bg);
        border: 1px solid var(--hs-fg);
        border-radius: 0;
        max-height: 200px;
        overflow-y: auto;
        z-index: 10000;
        display: none;
      }
      .hs-yt-autocomplete.active { display: block; }
      .hs-yt-ac-item {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 4px 8px;
        cursor: pointer;
        font-size: 13px;
        color: var(--hs-fg);
      }
      .hs-yt-ac-item:hover, .hs-yt-ac-item.selected {
        background: var(--hs-fg);
        color: var(--hs-bg);
      }
      .hs-yt-ac-item:hover *, .hs-yt-ac-item.selected * {
        color: var(--hs-bg);
      }
      .hs-yt-ac-item img {
        height: 24px;
        width: auto;
      }
      .hs-yt-ac-emoji {
        font-size: 16px;
        width: 20px;
        text-align: center;
        flex-shrink: 0;
      }
      .hs-yt-ac-vis { margin-left: auto; flex-shrink: 0; padding-left: 8px; }
      .hs-yt-ac-vis.v-all { color: var(--hs-green); }
      .hs-yt-ac-vis.v-ext { color: var(--hs-yellow); }
      .hs-yt-ac-vis.v-hs  { color: var(--hs-fg); }
      .hs-yt-ac-vis.v-dim { color: var(--hs-fg); }
      .hs-yt-toast {
        position: fixed;
        bottom: 80px;
        left: 50%;
        transform: translateX(-50%);
        background: var(--hs-bg);
        color: var(--hs-fg);
        font-size: 13px;
        padding: 5px 10px;
        border-radius: 0;
        pointer-events: none;
        z-index: 99999;
        opacity: 1;
        transition: opacity 0.3s;
      }
      .hs-yt-toast.fade { opacity: 0; }
    `
    document.head.appendChild(style)
  }

  // ─── Message Extraction (existing logic) ──────────────────────────────────────

  // YouTube defaults big streams to 'Top chat' — server-side filtered, so the
  // relay (and every viewer of this tab) reads a filtered stream instead of
  // everything. Switch the view-selector dropdown to 'Live chat' on attach.
  // No throw, bounded retries (the header can take a moment to hydrate — and
  // a replay/VOD page legitimately has no selector at all, which must stay
  // silent, not toast), idempotent (a no-op once already on Live chat, so the
  // re-attach after the mode-switch's own container swap can safely call this
  // again without re-triggering anything).
  function ensureLiveChatMode(attempt = 0) {
    if (signal.aborted) return
    const menuButton = document.querySelector(
      'yt-live-chat-header-renderer yt-sort-filter-sub-menu-renderer tp-yt-paper-menu-button',
    )
    // Two menu-item DOM copies exist (an <a> wrapping each tp-yt-paper-item);
    // only the <a> carries aria-selected, so that's the one we read + click.
    const items = menuButton ? [...menuButton.querySelectorAll('a.yt-simple-endpoint')] : []
    if (!menuButton || items.length < 2) {
      // Not hydrated yet, or genuinely absent (VOD/replay chat has no view
      // selector — never toast for that, it isn't a failure).
      if (attempt < 10 && !signal.aborted) cleanup.setTimeout(() => ensureLiveChatMode(attempt + 1), 1000)
      return
    }
    const isLiveChat = (el) => /live chat/i.test(el.getAttribute('aria-label') || el.textContent || '')
    const selected = items.find((el) => el.getAttribute('aria-selected') === 'true')
    if (selected && isLiveChat(selected)) return // already on Live chat
    // Match by aria-label/text; if YouTube's markup drifts and neither item
    // matches, fall back to the second entry — YT has always listed Top chat
    // first, Live chat second (confirmed live 2026-09-06).
    const liveChatItem = items.find(isLiveChat) || items[1]
    try {
      // Opening the trigger first isn't required (a direct item click already
      // fires the selection handler — confirmed live), but costs nothing and
      // guards against a future build that DOES need the menu open.
      menuButton.querySelector('#trigger')?.click()
      liveChatItem.click()
    } catch (_) {
      try {
        showYtToast(t('cs_yt_top_chat'))
      } catch (_) {}
    }
  }

  function waitForContainer() {
    return new Promise((resolve, reject) => {
      let elapsed = 0
      const check = () => {
        if (signal.aborted) return reject(new Error('aborted'))
        const el = document.querySelector('yt-live-chat-item-list-renderer #items')
        if (el) return resolve(el)
        if (elapsed >= 15000) return reject(new Error('YouTube chat container not found'))
        elapsed += 500
        cleanup.setTimeout(check, 500)
      }
      check()
    })
  }

  function extractColor(authorEl) {
    if (!authorEl) return '#ffffff'
    const computed = window.getComputedStyle(authorEl)
    const color = computed.color
    if (!color || color === 'rgba(0, 0, 0, 0)') return '#ffffff'
    const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
    if (!m) return '#ffffff'
    const r = parseInt(m[1], 10),
      g = parseInt(m[2], 10),
      b = parseInt(m[3], 10)
    if (r > 200 && g > 200 && b > 200) return '#ffffff'
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`
  }

  function extractAvatar(el) {
    const img = el.querySelector('#author-photo img')
    if (!img?.src) return ''
    return img.src.replace(/=s\d+[^=]*$/, '=s64-k-c0x00ffffff-no-rj')
  }

  function extractBadges(el) {
    const authorType = el.getAttribute('author-type') || ''
    const badges = []
    if (authorType === 'owner') badges.push({ type: 'owner', label: t('cs_badge_owner') })
    else if (authorType === 'moderator') badges.push({ type: 'moderator', label: t('content_card_mod') })

    const badgeContainer = el.querySelector('#author-badges')
    if (badgeContainer) {
      for (const br of badgeContainer.querySelectorAll('yt-live-chat-author-badge-renderer')) {
        const img = br.querySelector('img')
        if (img?.src) {
          const tooltip =
            br.getAttribute('aria-label') ||
            br.getAttribute('shared-tooltip-text') ||
            img.alt ||
            img.getAttribute('shared-tooltip-text') ||
            t('cs_badge_member')
          badges.push({ type: 'member', label: tooltip, url: img.src })
        }
      }
    }
    return badges.length > 0 ? badges : undefined
  }

  // YT's live-chat renderer elements bind the raw innertube renderer JSON to
  // a `.data` property (not a DOM attribute) — `authorExternalChannelId` is
  // the message author's real UC... channel id. Verified live: it's present
  // on text/paid-message/membership renderers alike. UC ids are base64url
  // (can contain '-'/'_'), so validate with the same regex background.js
  // uses for the 7TV google-id lookup — never a no-hyphen guard.
  function extractAuthorChannelId(el) {
    // el.data is a page-world Polymer property — invisible from this ISOLATED
    // world (reads undefined). The MAIN-world yt-data-bridge.js mirrors the id
    // onto a DOM attribute, which does cross worlds; keep the direct read
    // first in case worlds ever merge (it costs nothing and is authoritative).
    const id = el.data?.authorExternalChannelId || el.getAttribute('data-hs-author-id')
    return typeof id === 'string' && /^UC[\w-]{20,}$/i.test(id) ? id : null
  }

  // Same cross-world bridge pattern as extractAuthorChannelId, for the
  // renderer's real send time (YouTube's timestampUsec, microseconds since
  // epoch). Without this the DOM-scrape tap stamped every message with
  // Date.now() at SCRAPE time, not send time — unlike the innertube-JSON tap
  // (background.js ytTapTimestamp) and the server relay, which both already
  // use the real timestamp. Falls back to null (caller uses Date.now()) if
  // the bridge hasn't stamped it yet (Polymer binds a frame or two late).
  function extractTimestampMs(el) {
    const usec = el.data?.timestampUsec || el.getAttribute('data-hs-timestamp')
    const n = Number.parseInt(usec, 10)
    return Number.isFinite(n) && n > 0 ? Math.floor(n / 1000) : null
  }

  // Paint stamp + fetch for one row — shared by the immediate path (bridge
  // already stamped the author id) and the late retry (Polymer bound after us).
  function stampYtHsPaint(node, ucid) {
    const paintUid = `yt_${ucid}`
    node.dataset.hsYtPaintUid = paintUid
    if (ytHsPaintCache.has(paintUid)) {
      applyYtHsName(node.querySelector('#author-name'), paintUid)
    } else {
      queueYtHsPaint(paintUid)
    }
  }

  function extractMessage(el) {
    const authorEl = el.querySelector('#author-name')
    // Fall through selectors and prefer the first one with non-whitespace
    // content — gift renderers often have an empty #message but populated
    // #header-primary-text, so static-priority lookup misses them.
    let messageEl = null
    for (const sel of ['#message', '#header-subtext', '#header-primary-text', '#primary-text']) {
      const e = el.querySelector(sel)
      if (e?.textContent?.trim()) {
        messageEl = e
        break
      }
    }
    if (!messageEl)
      messageEl =
        el.querySelector('#message') || el.querySelector('#header-subtext') || el.querySelector('#header-primary-text')
    if (!authorEl || !messageEl) return null

    const user = authorEl.textContent.trim()
    if (!user) return null

    const color = extractColor(authorEl)
    const avatar = extractAvatar(el)
    const badges = extractBadges(el)
    const channelId = extractAuthorChannelId(el)

    let text = ''
    const emotes = []
    const seenAlts = new Set()
    for (const node of messageEl.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        text += node.textContent
      } else if (node.nodeName === 'IMG') {
        const alt = node.alt || ''
        text += alt
        if (alt && node.src && !seenAlts.has(alt)) {
          seenAlts.add(alt)
          emotes.push({ alt, url: node.src })
        }
      } else if (node.textContent) {
        text += node.textContent
      }
    }
    text = text.trim()
    if (!text) return null

    return { user, text, emotes, color, avatar, badges, channelId }
  }

  const SUPPORTED_RENDERERS = new Set([
    'YT-LIVE-CHAT-TEXT-MESSAGE-RENDERER',
    'YT-LIVE-CHAT-PAID-MESSAGE-RENDERER',
    'YT-LIVE-CHAT-PAID-STICKER-RENDERER',
    'YT-LIVE-CHAT-MEMBERSHIP-ITEM-RENDERER',
    'YT-LIVE-CHAT-SPONSORSHIPS-GIFT-PURCHASE-ANNOUNCEMENT-RENDERER',
    'YT-LIVE-CHAT-SPONSORSHIPS-GIFT-REDEMPTION-ANNOUNCEMENT-RENDERER',
    'YT-LIVE-CHAT-SPONSORSHIPS-HEADER-RENDERER',
  ])

  // Track recent message authors so we can announce moderator deletions
  // upstream — YouTube clears the renderer's text and stamps `is-deleted`
  // (or replaces it with yt-live-chat-deleted-message-renderer); both lose
  // the user, so we cache it on the node before the wipe.
  function broadcastDeletion(node, reason) {
    const user = node?.dataset?.hsYtUser
    if (!user) return
    if (node.dataset.hsYtDeletedSent) return
    node.dataset.hsYtDeletedSent = '1'
    safeSendMessage({
      type: 'youtube_msg_deleted',
      videoId,
      user,
      reason: reason || '',
    })
  }

  // Tag → msgType mapping lives in lib/utils.js (classifyYtRendererType,
  // bundled into this content script) so it's tested once and shared with
  // the multichat overlay's event-banner dispatch — not duplicated here.

  function extractSuperchatData(el) {
    const amountEl = el.querySelector('#purchase-amount, #purchase-amount-chip')
    const amount = amountEl?.textContent?.trim() || ''
    const header = el.querySelector('#header, #card')
    const bg = header?.style?.backgroundColor || ''
    return { amount, scColor: bg }
  }

  function extractStickerData(el) {
    const amountEl = el.querySelector('#purchase-amount-chip')
    const amount = amountEl?.textContent?.trim() || ''
    const stickerEl = el.querySelector('#sticker img')
    const url = stickerEl?.src || ''
    const alt = stickerEl?.alt || 'sticker'
    return { amount, sticker: { url, alt } }
  }

  // Shared process queue — bounded, drained whole per tick. Cap protects a
  // runaway (a burst past it drops the OLDEST nodes; YT's own container churn
  // means those rows were about to be trimmed anyway).
  const PROCESS_QUEUE_CAP = 600
  const _processQueue = []
  let _processScheduled = false
  function queueProcess(node) {
    _processQueue.push(node)
    if (_processQueue.length > PROCESS_QUEUE_CAP) _processQueue.splice(0, _processQueue.length - PROCESS_QUEUE_CAP)
    if (_processScheduled) return
    _processScheduled = true
    const drain = () => {
      _processScheduled = false
      const batch = _processQueue.splice(0, _processQueue.length)
      for (const n of batch) processNode(n)
    }
    if (document.hidden) {
      setTimeout(drain, 0)
      return
    }
    // Occluded-but-visible windows can starve rAF too (main-messages.js rafOrTimeout
    // learned this) — a timeout watchdog guarantees the drain either way.
    let ran = false
    const once = () => {
      if (ran) return
      ran = true
      drain()
    }
    requestAnimationFrame(once)
    setTimeout(once, 300)
  }

  // What each row was sent as. The overlay can mount after rows already went by (a premiere has no
  // server feed to backfill it), so it asks for the list again — see youtube_history_request.
  const _ytPayloadByNode = new WeakMap()

  // One observer, one target per row (it only fires for a row whose message text youtube rewrites).
  // Re-running the swap on the new text is a no-op for any text without an emote word.
  const messageRerender = new MutationObserver((mutations) => {
    for (const target of new Set(mutations.map((m) => m.target))) {
      replaceEmotesInElement(target)
    }
  })
  cleanup.trackObserver(messageRerender)

  function processNode(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) return
    if (!SUPPORTED_RENDERERS.has(node.tagName)) return
    if (node.dataset.hsYtProcessed) return
    node.dataset.hsYtProcessed = '1'

    const msg = extractMessage(node)
    if (!msg) return

    // First real message → probe whether this account can moderate (deduped).
    if (!_ytModProbed) probeYtMod()

    const msgType = classifyYtRendererType(node.tagName)

    // Emote overlay — replace emote text with images in the message element
    const messageEl = node.querySelector('#message')
    if (messageEl) {
      replaceEmotesInElement(messageEl)
      // your own message is rendered, then re-rendered once youtube confirms it, which wipes the images
      messageRerender.observe(messageEl, { childList: true })
    }

    // HeatSync spec paint — yt_<UCid> id-space (same minting as the overlay's
    // social.js). Applied/queued BEFORE 7TV so the hsPaintApplied stamp wins.
    if (msg.channelId) {
      stampYtHsPaint(node, msg.channelId)
    } else {
      // The MAIN-world yt-data-bridge mirrors el.data.authorExternalChannelId
      // onto data-hs-author-id, but Polymer can bind after our observer fires —
      // retry once after the bridge's own retry window.
      setTimeout(() => {
        const late = extractAuthorChannelId(node)
        if (late) {
          stampYtHsPaint(node, late)
          if (msg.user && !ytCosmeticsPending.has(msg.user) && ytCosmeticsCache.get(msg.user) === undefined) {
            queueYtCosmeticsLookup(msg.user, late)
          }
        }
      }, 300)
    }

    // 7TV cosmetics via heatsync profile linkage
    if (msg.user) {
      recordYtChatter(msg.user)
      node.dataset.hsYtUser = msg.user
      const cached = ytCosmeticsCache.get(msg.user)
      if (cached !== undefined) {
        // Already resolved — apply immediately if there's something to show
        if (cached.paint || cached.badge) applyYtCosmeticsToMessage(node, msg.user)
      } else {
        // Queue a profile lookup (deduped, batched)
        queueYtCosmeticsLookup(msg.user, msg.channelId)
      }
    }

    const payload = {
      type: 'youtube_chat_message',
      videoId,
      channelId: videoId,
      // renderer id attribute = youtube's own per-message id — same identity
      // space as the server relay's innertube id, so the overlay's id-exact
      // dedup collapses DOM-scraped and server-relayed copies of one message
      id: node.id || undefined,
      user: msg.user,
      text: msg.text,
      msgType,
      color: msg.color,
      // Real send time when yt-data-bridge got there in time; Date.now() (scrape
      // time, not send time) is a last-resort fallback, not the normal case.
      time: extractTimestampMs(node) ?? Date.now(),
      platform: 'youtube',
      emotes: msg.emotes.length > 0 ? msg.emotes : undefined,
      avatar: msg.avatar || undefined,
      badges: msg.badges,
      // Author's real UC… channel id — social.js uses this for the yt_<UCid>
      // HeatSync paint uid AND (see cosmetics.js flushYtNameLookups) the 7TV
      // google-id cosmetics fallback for chatters with no linked Twitch.
      authorChannelId: msg.channelId || undefined,
    }

    if (msgType === 'superchat') {
      const sc = extractSuperchatData(node)
      payload.amount = sc.amount
      payload.scColor = sc.scColor
    } else if (msgType === 'supersticker') {
      const st = extractStickerData(node)
      payload.amount = st.amount
      payload.sticker = st.sticker
    } else if (
      msgType === 'membership' ||
      msgType === 'giftpurchase' ||
      msgType === 'giftredemption' ||
      msgType === 'giftheader'
    ) {
      // Pull the system text from whichever header slot YouTube populated for
      // this renderer variant — gift announcements tend to use #header-primary-text,
      // memberships use #header-subtext, but selectors overlap so we accept any.
      const headerEl = node.querySelector('#header-subtext, #header-primary-text, #primary-text')
      if (headerEl) payload.systemMsg = headerEl.textContent.trim()
    }

    log('yt msg:', msgType, msg.user, msg.text)
    _ytPayloadByNode.set(node, payload)
    safeSendMessage(payload)
  }

  // ─── Autocomplete ─────────────────────────────────────────────────────────────

  // subsystems.tab-complete gate ("tab-complete in native chat" — applies to
  // all 3 platforms per settings-schema.js; Twitch/Kick already respect it,
  // this brings youtube's native-input autocomplete to the same parity).
  // reload-only (matches content.js's HS_GATES — read once at init).
  let tabCompleteEnabled = true
  async function readTabCompleteGate() {
    try {
      const stored = await browser.storage.sync.get('ui_settings')
      tabCompleteEnabled = stored?.ui_settings?.subsystems?.['tab-complete'] !== false
    } catch (e) {
      log('tab-complete gate read failed:', e?.message)
    }
  }

  let autocompleteEl = null
  let acItems = []
  let acSelectedIndex = -1
  let acVisible = false

  // Recently-active YouTube chatters → lead bare-word Tab autocomplete above
  // emotes (parity with overlay/twitch/kick). Time-windowed (10 min, cap-pruned)
  // so "recent" matches what the user sees. Inserted as the plain name (no @).
  const ytRecentChatters = new Map() // lower -> { dn, t }
  function recordYtChatter(display) {
    if (!display) return
    const lower = display.toLowerCase()
    ytRecentChatters.delete(lower)
    ytRecentChatters.set(lower, { dn: display, t: Date.now() })
    while (ytRecentChatters.size > 600) ytRecentChatters.delete(ytRecentChatters.keys().next().value)
  }
  // Shared newest-first, time-windowed scan over ytRecentChatters — both the
  // bare-word lead and '@'-mention completion read the same harvested set.
  function matchRecentChatters(ql, extra) {
    const entries = [...ytRecentChatters.entries()]
    const floor = Date.now() - 10 * 60 * 1000 // last 10 REAL minutes, not relative to newest
    const out = []
    for (let k = entries.length - 1; k >= 0; k--) {
      const [l, v] = entries[k]
      if (v.t && v.t < floor) break
      if (l.startsWith(ql)) out.push({ name: v.dn, isChatter: true, ...extra })
    }
    return out
  }
  function ytRecentChatterMatches(prefix) {
    const ql = prefix.toLowerCase()
    if (!ql || ql.startsWith('@')) return []
    return matchRecentChatters(ql)
  }
  // '@'-prefixed mention completion — same harvested chatters, '@' stripped
  // for the match and restored on insert (see completeEmote's isMention branch).
  function ytMentionMatches(query) {
    const ql = query.toLowerCase()
    if (!ql) return []
    return matchRecentChatters(ql, { isMention: true })
  }

  // Emoji shortcode (':prefix') completion — same EMOJI_DATA global emoji-data.iso.js
  // defines for the Kick hook (src/content/kick-autocomplete-hook.js), loaded earlier in
  // this frame per the manifest so it's already a global by the time this runs.
  const EMOJI_ENTRIES = typeof EMOJI_DATA !== 'undefined' ? EMOJI_DATA : []
  function searchYtEmoji(query) {
    if (!query || !EMOJI_ENTRIES.length) return []
    const q = query.toLowerCase()
    const exact = [],
      prefix = [],
      contains = []
    for (const e of EMOJI_ENTRIES) {
      if (e.name === q) exact.push(e)
      else if (e.name.startsWith(q)) prefix.push(e)
      else if (e.name.includes(q)) contains.push(e)
    }
    return [...exact, ...prefix, ...contains].slice(0, 8).map((e) => ({ name: e.name, emoji: e.emoji, isEmoji: true }))
  }

  // The chat input is re-rendered by youtube while the page settles, and every node it replaces takes its
  // listeners and children with it. So the listeners sit on the document and find the live input per event,
  // and the dropdown is built next to it when it is needed.
  const chatInputOf = (e) =>
    e.target instanceof Element
      ? e.target.closest('yt-live-chat-text-input-field-renderer div#input[contenteditable]')
      : null

  function ensureDropdown(input) {
    if (autocompleteEl?.isConnected) return autocompleteEl
    const renderer = input.closest('yt-live-chat-text-input-field-renderer')
    if (!renderer) return null
    autocompleteEl = document.createElement('div')
    autocompleteEl.className = 'hs-yt-autocomplete'
    renderer.style.position = 'relative'
    renderer.appendChild(autocompleteEl)
    return autocompleteEl
  }

  function setupAutocomplete() {
    if (signal.aborted) return
    if (!tabCompleteEnabled) {
      log('tab-complete subsystem off — skipping native autocomplete')
      return
    }

    document.addEventListener(
      'input',
      (e) => {
        const input = chatInputOf(e)
        if (!input) return
        const word = getWordAtCaret(input)
        if (word && word.length >= 2) {
          // '@' and ':' are dedicated modes — neither can prefix an emote name,
          // so route them before the bare-word chatter+emote path (parity with
          // kick-autocomplete-hook.js's '@' branch).
          if (word[0] === '@') {
            const mentionMatches = ytMentionMatches(word.slice(1))
            if (mentionMatches.length > 0) showAutocomplete(mentionMatches, input)
            else hideAutocomplete()
            return
          }
          if (word[0] === ':') {
            const emojiMatches = searchYtEmoji(word.slice(1))
            if (emojiMatches.length > 0) showAutocomplete(emojiMatches, input)
            else hideAutocomplete()
            return
          }
          // Recent chatters lead, then emotes. Shows even when no emotes are
          // loaded yet, so a name prefix still completes.
          const chatters = ytRecentChatterMatches(word)
          const emoteMatches = emoteMap.size > 0 ? findEmoteMatches(word, 8) : []
          const matches = chatters.length ? chatters.concat(emoteMatches) : emoteMatches
          if (matches.length > 0) {
            showAutocomplete(matches, input)
            return
          }
        }
        hideAutocomplete()
      },
      { signal, capture: true },
    )

    document.addEventListener(
      'keydown',
      (e) => {
        const input = chatInputOf(e)
        if (!input || !acVisible) return
        if (e.key === 'Tab' || e.key === 'Enter') {
          e.preventDefault()
          e.stopPropagation()
          const selected = acItems[acSelectedIndex >= 0 ? acSelectedIndex : 0]
          if (selected) completeEmote(selected)
          hideAutocomplete()
        } else if (e.key === 'ArrowDown') {
          e.preventDefault()
          acSelectedIndex = Math.min(acSelectedIndex + 1, acItems.length - 1)
          updateAcSelection()
        } else if (e.key === 'ArrowUp') {
          e.preventDefault()
          acSelectedIndex = Math.max(acSelectedIndex - 1, 0)
          updateAcSelection()
        } else if (e.key === 'Escape') {
          hideAutocomplete()
        }
      },
      { capture: true, signal },
    )

    document.addEventListener('paste', (e) => chatInputOf(e) && handleMediaPaste(e), { signal, capture: true })
    document.addEventListener('drop', (e) => chatInputOf(e) && handleMediaDrop(e), { signal, capture: true })

    window.HS?.mountEmoteStrip({
      inputOf: chatInputOf,
      resolve: (word) => (hsModClassify(word).kind === 'modifier' ? null : emoteMap.get(word) || null),
      signal,
    })

    log('autocomplete ready')
  }

  // ── Media paste/drop → upload, insert absolute url as text ──────────────────
  // The upload (filter, size caps, background relay, toast) is shared with
  // kick/twitch via window.HS.uploadMediaFiles (shared-utils.js) — that file
  // loads alongside this one on every youtube live_chat page. Only the
  // insertion below is platform-specific.
  async function handleMediaFiles(fileList) {
    const urls = await window.HS.uploadMediaFiles(fileList)
    if (!urls.length) return
    handleInsertEmote(urls.join(' '))
  }

  function handleMediaPaste(e) {
    const items = e.clipboardData?.items
    if (!items) return
    const files = []
    for (const item of items) {
      if (item.kind === 'file' && (item.type.startsWith('image/') || item.type.startsWith('video/'))) {
        const file = item.getAsFile()
        if (file) files.push(file)
      }
    }
    if (files.length) {
      e.preventDefault()
      handleMediaFiles(files)
    }
  }

  function handleMediaDrop(e) {
    const files = e.dataTransfer?.files
    if (files?.length) {
      e.preventDefault()
      handleMediaFiles(files)
    }
  }

  function getWordAtCaret(el) {
    const sel = window.getSelection()
    if (!sel.rangeCount) return ''
    const range = sel.getRangeAt(0)
    if (!el.contains(range.startContainer)) return ''

    const node = range.startContainer
    if (node.nodeType !== Node.TEXT_NODE) return ''
    const text = node.textContent.substring(0, range.startOffset)
    const match = text.match(/(\S+)$/)
    return match ? match[1] : ''
  }

  function findEmoteMatches(prefix, limit) {
    const lower = prefix.toLowerCase()
    // Full scan (no early break): channel emotes (tier 0) sit at the map's tail, so
    // an early cap would hide them. Rank tier (channel>own>global) > exact >
    // prefix>substring > alpha, then slice — a channel emote beats own/global on a
    // closer match ("hug" → channel peepoHug over global "HuG").
    const matches = []
    for (const [name, emote] of emoteMap) {
      const nl = name.toLowerCase()
      const isExact = nl === lower
      const isPrefix = !isExact && nl.startsWith(lower)
      const isSubstring = !isPrefix && !isExact && nl.includes(lower)
      if (isExact || isPrefix || isSubstring) {
        matches.push({ emote, name, tier: emote._ytTier ?? 2, isExact, priority: isPrefix || isExact ? 0 : 1 })
      }
    }
    // Strong exact — full-name match that's channel/own tier OR used before
    // (shared 'hs-mc-recent-emotes' MRU with the multichat picker) leads
    // outright ("clap" → Clap first). A never-used coincidental global exact
    // ("HuG") has no MRU entry and still loses to channel emotes.
    let recentSet
    try {
      const r = JSON.parse(localStorage.getItem('hs-mc-recent-emotes'))
      recentSet = new Set(Array.isArray(r) ? r : [])
    } catch (_) {
      recentSet = new Set()
    }
    matches.sort((a, b) => {
      const as = a.isExact && (a.tier <= 1 || recentSet.has(a.name)) ? 0 : 1
      const bs = b.isExact && (b.tier <= 1 || recentSet.has(b.name)) ? 0 : 1
      if (as !== bs) return as - bs
      if (a.tier !== b.tier) return a.tier - b.tier
      if (a.isExact !== b.isExact) return a.isExact ? -1 : 1
      if (a.priority !== b.priority) return a.priority - b.priority
      return a.name.localeCompare(b.name)
    })
    return matches.slice(0, limit).map((m) => m.emote)
  }

  // Per-row visibility tag — same wedge signal as the cycle readout on the other
  // surfaces: who sees this emote if you send it. green everyone → yellow {provider}
  // (needs that ext) → white heatsync only. Unknown source falls back to the
  // neutral category so it never asserts a wrong visibility.
  function hsVisTag(e) {
    if (e.isChatter || e.isEmoji) return { t: 'everyone', cls: 'v-all' }
    const tier = e._ytTier ?? 2
    const src = (e.source || '').toLowerCase()
    if (src === 'twitch' || src === 'youtube') return { t: src, cls: 'v-all' }
    if (tier === 1 || src === 'heatsync' || src === 'inventory') return { t: 'heatsync', cls: 'v-hs' }
    if (src === '7tv' || src === 'bttv' || src === 'ffz') return { t: src, cls: 'v-ext' }
    return { t: tier === 0 ? 'channel' : tier === 1 ? 'mine' : 'global', cls: 'v-dim' }
  }

  function showAutocomplete(matches, input) {
    if (!ensureDropdown(input)) return
    acItems = matches
    acSelectedIndex = 0
    acVisible = true

    // Build items using safe DOM methods
    autocompleteEl.textContent = ''
    matches.forEach((emote, i) => {
      const item = document.createElement('div')
      item.className = `hs-yt-ac-item${i === 0 ? ' selected' : ''}`
      item.dataset.index = String(i)

      if (emote.isEmoji) {
        const emojiSpan = document.createElement('span')
        emojiSpan.className = 'hs-yt-ac-emoji'
        emojiSpan.textContent = emote.emoji
        item.appendChild(emojiSpan)
      } else if (!emote.isChatter) {
        const img = document.createElement('img')
        img.src = emote.url
        img.alt = emote.name
        img.loading = 'lazy'
        item.appendChild(img)
      }

      const span = document.createElement('span')
      span.textContent = emote.isEmoji ? `:${emote.name}:` : emote.name
      item.appendChild(span)

      const vis = hsVisTag(emote)
      const visSpan = document.createElement('span')
      visSpan.className = `hs-yt-ac-vis ${vis.cls}`
      visSpan.textContent = vis.t
      item.appendChild(visSpan)

      item.addEventListener('mousedown', (ev) => {
        ev.preventDefault()
        completeEmote(emote)
        hideAutocomplete()
      })

      autocompleteEl.appendChild(item)
    })

    autocompleteEl.classList.add('active')
  }

  function hideAutocomplete() {
    if (!autocompleteEl) return
    acVisible = false
    acSelectedIndex = -1
    acItems = []
    autocompleteEl.classList.remove('active')
    autocompleteEl.textContent = ''
  }

  function updateAcSelection() {
    const items = autocompleteEl.querySelectorAll('.hs-yt-ac-item')
    items.forEach((el, i) => el.classList.toggle('selected', i === acSelectedIndex))
  }

  // item: the acItems entry — a heatsync emote, or an {isChatter}/{isEmoji} row.
  // Mentions restore the '@' stripped for matching; emoji insert the unicode
  // char, not the shortcode text. Only genuine emote picks feed the shared
  // recent-emotes MRU — chatter names and emoji shortcodes aren't emote usage.
  function completeEmote(item) {
    const sel = window.getSelection()
    if (!sel.rangeCount) return
    const range = sel.getRangeAt(0)
    const node = range.startContainer
    if (node.nodeType !== Node.TEXT_NODE) return

    const insertValue = item.isMention ? `@${item.name}` : item.isEmoji ? item.emoji : item.name

    const text = node.textContent
    const offset = range.startOffset
    let wordStart = offset
    while (wordStart > 0 && !/\s/.test(text[wordStart - 1])) wordStart--

    // an edit through the editor's own command: a space written straight into the text node is the
    // trailing whitespace the box drops, so the next word glued onto the emote ("kanyeJAMw!")
    range.setStart(node, wordStart)
    range.setEnd(node, offset)
    sel.removeAllRanges()
    sel.addRange(range)
    document.execCommand('insertText', false, `${insertValue} `)
    if (!item.isChatter && !item.isEmoji) recordRecentEmoteMru(item.name)
  }

  // Shared MRU with the multichat picker ('hs-mc-recent-emotes', same origin) —
  // native-input completions feed the same usage signal that strong-exact
  // ranking reads in searchEmotes.
  function recordRecentEmoteMru(name) {
    if (!name) return
    try {
      let list = []
      try {
        const r = JSON.parse(localStorage.getItem('hs-mc-recent-emotes'))
        list = Array.isArray(r) ? r : []
      } catch (_) {}
      list = list.filter((n) => n !== name)
      list.unshift(name)
      if (list.length > 24) list = list.slice(0, 24)
      localStorage.setItem('hs-mc-recent-emotes', JSON.stringify(list))
    } catch (_) {}
  }

  // ─── Toast ────────────────────────────────────────────────────────────────────

  function showYtToast(text) {
    const el = document.createElement('div')
    el.className = 'hs-yt-toast'
    el.textContent = text
    ;(document.body || document.documentElement).appendChild(el)
    const timer = setTimeout(() => {
      el.classList.add('fade')
      const rmTimer = setTimeout(() => el.remove(), 350)
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(rmTimer)
          el.remove()
        },
        { once: true },
      )
    }, 1800)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        el.remove()
      },
      { once: true },
    )
  }

  // ─── Right-click block on YT emotes ───────────────────────────────────────────

  document.addEventListener(
    'contextmenu',
    (e) => {
      const img = e.target
      if (img?.nodeName !== 'IMG' || !img.classList.contains('heatsync-emote-yt')) return
      e.preventDefault()
      e.stopImmediatePropagation()
      const emote = renderMap.get(img.alt) || renderBlockedByName.get(img.alt)
      if (!emote) return
      const was = img.hasAttribute('data-hs-blocked')
      const hashes = ytBlockKeys(emote, was)
      if (!hashes.length) return
      const apply = (on) => {
        for (const h of hashes) {
          if (on) blockedEmotes.add(h)
          else blockedEmotes.delete(h)
        }
        rebuildEmoteMap(lastInventory, lastGlobals)
      }
      apply(!was)
      Promise.all(hashes.map((hash) => safeSendMessage({ type: was ? 'unblock_emote' : 'block_emote', hash }))).then(
        (results) => {
          if (results.some((r) => r?.success === false)) {
            apply(was)
            showYtToast(t(was ? 'content_toast_unblock_failed' : 'content_toast_block_failed', [emote.name]))
          } else {
            showYtToast(t(was ? 'content_toast_unblocked' : 'content_toast_blocked', [emote.name]))
          }
        },
      )
    },
    { capture: true, signal },
  )

  // ─── Hover preview on YT emotes (the only tooltip; the native title is gone) ────

  const emotePreview = document.createElement('div')
  emotePreview.className = 'heatsync-emote-preview'
  // a live_chat frame can run this with no <body> yet (firefox, a frame mid-navigation): a
  // throw here stopped the whole script before init, so the frame got no chat features
  ;(document.body || document.documentElement).appendChild(emotePreview)
  signal.addEventListener('abort', () => emotePreview.remove(), { once: true })

  const previewScale = (w, h) => Math.min(4, (innerWidth - 40) / w, (innerHeight - 100) / h)

  function showEmotePreview(anchor) {
    const stack = anchor.closest('.heatsync-emote-stack')
    const imgs = [...(stack || anchor.parentNode).querySelectorAll('img.heatsync-emote-yt')].filter(
      (i) => !i.hasAttribute('data-hs-blocked'),
    )
    if (!imgs.length) return
    const row = document.createElement('div')
    row.className = 'row'
    for (const i of imgs) {
      const w = i.offsetWidth || 28
      const h = i.offsetHeight || 28
      const k = previewScale(w, h)
      const item = document.createElement('div')
      item.className = 'item'
      const big = document.createElement('img')
      big.src = i.src
      big.style.width = `${w * k}px`
      big.style.height = `${h * k}px`
      const name = document.createElement('div')
      name.className = 'name'
      name.textContent = i.alt
      item.append(big, name)
      row.appendChild(item)
    }
    emotePreview.replaceChildren(row)
    emotePreview.classList.add('active')
    const r = (stack || anchor).getBoundingClientRect()
    const box = emotePreview.getBoundingClientRect()
    const left = Math.max(8, Math.min(innerWidth - box.width - 8, r.left + r.width / 2 - box.width / 2))
    const above = r.top - box.height - 8
    emotePreview.style.left = `${left}px`
    emotePreview.style.top = `${above < 8 ? r.bottom + 8 : above}px`
  }

  document.addEventListener(
    'mouseover',
    (e) => {
      const img = e.target instanceof Element ? e.target.closest('img.heatsync-emote-yt') : null
      if (img) showEmotePreview(img)
      else emotePreview.classList.remove('active')
    },
    { passive: true, signal },
  )
  document.addEventListener(
    'mouseout',
    (e) => {
      if (!e.relatedTarget) emotePreview.classList.remove('active')
    },
    { passive: true, signal },
  )

  // ─── Insert emote from picker ─────────────────────────────────────────────────

  function handleInsertEmote(emoteName) {
    if (!emoteName) return
    const input = document.querySelector('yt-live-chat-text-input-field-renderer div#input[contenteditable]')
    if (!input) return
    input.focus()

    const sel = window.getSelection()
    if (!sel) return

    // Use existing caret if inside input, else place at end
    let range
    if (sel.rangeCount && input.contains(sel.getRangeAt(0).startContainer)) {
      range = sel.getRangeAt(0)
    } else {
      range = document.createRange()
      range.selectNodeContents(input)
      range.collapse(false)
      sel.removeAllRanges()
      sel.addRange(range)
    }

    const textNode = document.createTextNode(`${emoteName} `)
    range.deleteContents()
    range.insertNode(textNode)
    range.setStartAfter(textNode)
    range.setEndAfter(textNode)
    sel.removeAllRanges()
    sel.addRange(range)

    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: `${emoteName} `, inputType: 'insertText' }))
  }

  // Direct handle for heatsync-button.js. Both scripts are ISOLATED content
  // scripts on youtube.com (manifest groups 15 and 16), so they share one
  // window — the same way content.js exposes heatsyncGetRecentChatters to the
  // kick autocomplete hook.
  //
  // It used to go chrome.runtime.sendMessage → this file's onMessage listener,
  // which does not work: runtime.sendMessage delivers to the background and
  // extension pages, NOT to content scripts. Verified in a real chromium with
  // tabs.sendMessage as the control — same payload, same listener, only the
  // tabs call arrived. The message branch below stays for the background,
  // which can reach it via tabs.sendMessage.
  window.__hsYtInsertEmote = handleInsertEmote

  // ─── Send Relay ───────────────────────────────────────────────────────────────

  /**
   * Inject text into YT live chat, click send, and (when the server is
   * waiting for confirmation) wait for the user's own message to appear in
   * the chat list — that's our proof of delivery, and it's also how we
   * recover the YT username under which it was sent (server uses that for
   * single-consume dedup against the heatsync local echo).
   *
   * Returns when awaitConfirm is set:
   *   { ok: true, ytUsername }              — message landed in the chat list
   *   { ok: false, error: 'no_input' }      — chat input not present
   *   { ok: false, error: 'chat_disabled' } — input present but disabled (slow mode, sub-only, signed-out)
   *   { ok: false, error: 'send_disabled' } — send button not clickable
   *   { ok: false, error: 'send_not_confirmed' } — clicked but never appeared (rate-limited, banned, etc.)
   */
  async function handleSendRelay(msg) {
    const inputRenderer = document.querySelector('yt-live-chat-text-input-field-renderer')
    // No input at all can mean YT is restricting participation (subscribers-only
    // mode, members-only, follower age gates) — the restricted renderer carries
    // the human reason. Surface it instead of a generic failure (lofigirl case:
    // logged-in non-subscriber gets NO input, send died as an opaque toast).
    if (!inputRenderer?.querySelector('div#input[contenteditable]')) {
      const restricted = document.querySelector('yt-live-chat-restricted-participation-renderer')
      const reason = restricted?.querySelector('#message, yt-formatted-string')?.textContent?.trim()
      if (reason) return { ok: false, error: 'chat_restricted', reason }
      return { ok: false, error: 'no_input' }
    }
    const input = inputRenderer.querySelector('div#input[contenteditable]')
    if (input.getAttribute('aria-disabled') === 'true') return { ok: false, error: 'chat_disabled' }

    // Pre-arm the chat-list observer BEFORE we click send — otherwise a fast
    // YT roundtrip can append the message before we start watching.
    const norm = (n) =>
      String(n || '')
        .replace(/^@/, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
    const selfChip = document.querySelector('yt-live-chat-message-input-renderer yt-live-chat-author-chip')?.textContent
    const itemList =
      document.querySelector('yt-live-chat-item-list-renderer #items') ||
      document.querySelector('#items.yt-live-chat-item-list-renderer')
    let observer = null
    let seenResolve
    const seenPromise = new Promise((resolve) => {
      seenResolve = resolve
    })
    if (itemList) {
      observer = new MutationObserver((mutations) => {
        for (const mut of mutations) {
          for (const node of mut.addedNodes) {
            if (!(node instanceof Element)) continue
            // Either the message renderer itself or a wrapper holding one
            const messageEl = node.querySelector?.('#message')
            if (!messageEl) continue
            // Loose match: YouTube transforms emotes/emoji to <img> and
            // normalizes whitespace, so an exact compare false-negatives on any
            // emote/emoji-bearing send (the echo IS in chat, we just fail to
            // recognize it → a bogus "didn't confirm" toast). Normalize
            // whitespace and accept exact / either-direction prefix / a shared
            // leading run, enough to recognize our own echo without over-matching
            // an unrelated message.
            const txt = (messageEl.textContent || '').replace(/\s+/g, ' ').trim()
            const want = (msg.text || '').replace(/\s+/g, ' ').trim()
            const lead = want.slice(0, Math.min(want.length, 12))
            if (
              want &&
              (txt === want ||
                txt.startsWith(want) ||
                want.startsWith(txt) ||
                (lead.length >= 4 && txt.startsWith(lead)))
            ) {
              const authorEl = node.querySelector?.('#author-name')
              const ytUsername = (authorEl?.textContent || '').trim()
              // the account name is learned only from a row youtube itself shows as the signed-in
              // account's: the author named in the box's own chip, never a row that merely says our words
              seenResolve({ name: ytUsername, own: !!selfChip && norm(ytUsername) === norm(selfChip) })
              return
            }
          }
        }
      })
      observer.observe(itemList, { childList: true, subtree: true })
    }

    input.focus()
    input.textContent = ''

    const range = document.createRange()
    range.selectNodeContents(input)
    range.collapse(false)
    const sel = window.getSelection()
    sel.removeAllRanges()
    sel.addRange(range)

    const textNode = document.createTextNode(msg.text)
    range.insertNode(textNode)
    range.setStartAfter(textNode)
    range.setEndAfter(textNode)
    sel.removeAllRanges()
    sel.addRange(range)

    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: msg.text, inputType: 'insertText' }))

    // YouTube enables the send button a tick after the input event. Wait for exactly that, not a fixed
    // delay: it clicks the instant the button is live and still gives a slow machine a full second.
    const findSendBtn = () =>
      document.querySelector('#send-button button') || document.querySelector('yt-button-shape button[aria-label]')
    const btnDeadline = Date.now() + 1500
    while ((!findSendBtn() || findSendBtn().disabled) && Date.now() < btnDeadline) {
      await new Promise((r) => setTimeout(r, 20))
    }
    const sendBtn = findSendBtn()
    if (!sendBtn || sendBtn.disabled) {
      observer?.disconnect()
      return { ok: false, error: 'send_disabled' }
    }
    sendBtn.click()

    if (!msg.awaitConfirm) {
      observer?.disconnect()
      return { ok: true }
    }

    const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 4000))
    const seen = await Promise.race([seenPromise, timeout])
    observer?.disconnect()
    if (seen === null) return { ok: false, error: 'send_not_confirmed' }
    return { ok: true, ytUsername: seen.name || undefined, ytSelf: seen.own ? seen.name : undefined }
  }

  // ─── Moderation Relay ───────────────────────────────────────────────────────────
  //
  // YouTube has no simple "ban user id" API — every mod action is an opaque,
  // per-message token minted by YT's own context-menu endpoint, and it only
  // returns those tokens to accounts that actually moderate the channel. So we
  // drive YT's OWN moderation flow (get_item_context_menu → moderate), exactly
  // as youtube.com does: correct-by-construction (a non-mod simply gets no mod
  // items) and permission-safe. Config is read from the page HTML rather than
  // the `ytcfg` MAIN-world global so this works whichever world we run in.
  //
  // BULLETPROOF CONTRACT: this NEVER reports success unless YT accepted the
  // moderate call. No matching menu item (not a mod / YT changed shape) →
  // { ok:false, error:'not_moderator' }, surfaced to the user — it can never
  // silently fail to moderate.

  let _ytCfgCache = null
  function _ytModConfig() {
    if (_ytCfgCache) return _ytCfgCache
    const html = document.documentElement.innerHTML
    const apiKey = (html.match(/"INNERTUBE_API_KEY":"([^"]+)"/) || [])[1]
    const clientVersion = (html.match(/"INNERTUBE_CONTEXT_CLIENT_VERSION":"([^"]+)"/) ||
      html.match(/"clientVersion":"([\d.]+)"/) ||
      [])[1]
    const visitorData = (html.match(/"visitorData":"([^"]+)"/) || [])[1]
    if (!apiKey || !clientVersion) return null
    _ytCfgCache = { apiKey, context: { client: { clientName: 'WEB', clientVersion, visitorData, hl: 'en' } } }
    return _ytCfgCache
  }

  async function _ytSapisidHash() {
    const ck = document.cookie
    const get = (n) => {
      const m = ck.match(new RegExp(`(?:^|; )${n}=([^;]+)`))
      return m ? m[1] : null
    }
    const sapisid = get('SAPISID') || get('__Secure-3PAPISID') || get('__Secure-1PAPISID')
    if (!sapisid) return null
    const ts = Math.floor(Date.now() / 1000)
    const buf = await crypto.subtle.digest(
      'SHA-1',
      new TextEncoder().encode(`${ts} ${sapisid} https://www.youtube.com`),
    )
    const hash = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
    return `SAPISIDHASH ${ts}_${hash}`
  }

  async function _ytInnertube(apiUrl, cfg, params) {
    const auth = await _ytSapisidHash()
    if (!auth) throw new Error('not_signed_in')
    const resp = await fetch(`${apiUrl}?key=${cfg.apiKey}&prettyPrint=false`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Authorization: auth,
        'X-Origin': 'https://www.youtube.com',
        'X-Goog-AuthUser': '0',
      },
      body: JSON.stringify({ context: cfg.context, params }),
    })
    return resp.json()
  }

  // The pure action-matching + mod-detection logic lives in src/lib/utils.js
  // (ytResolveModAction / ytHasModItems / ytItemModEndpoint / ytItemText) so it
  // is unit-tested against realistic menu JSON — see tests/yt-moderation.test.js.
  function _ytMenuDebug(items) {
    return items
      .map((it) => {
        const m = it.menuServiceItemRenderer
        return `${m?.icon?.iconType || '?'}:${ytItemText(m)}${ytItemModEndpoint(m) ? ':MOD' : ''}`
      })
      .join(' | ')
  }

  async function handleYtModAction(msg) {
    const { action, msgId } = msg
    try {
      const cfg = _ytModConfig()
      if (!cfg) return { ok: false, error: 'no_config' }
      // YT sets the renderer element's id to the chat-item id (verified live:
      // el.id === el.data.id), and that's the same id the tap reports upstream,
      // so the row is a direct id lookup. Both this and the menu token come off
      // DOM attributes, never `el.data` — `.data` is a page-world Polymer
      // property and reads as undefined here (see src/content/yt-data-bridge.js,
      // which mirrors both across the world boundary for exactly this reason).
      const row = msgId ? document.getElementById(msgId) : null
      if (!row) return { ok: false, error: 'message_not_found' }
      const menuParams = row.getAttribute('data-hs-ctx-params')
      if (!menuParams) return { ok: false, error: 'no_context_menu' }

      const menu = await _ytInnertube('/youtubei/v1/live_chat/get_item_context_menu', cfg, menuParams)
      const items = menu?.liveChatItemContextMenuSupportedRenderers?.menuRenderer?.items || []
      const { fireEp, sawMod } = ytResolveModAction(items, action)
      if (!fireEp) {
        // Not a mod (no moderate items at all) vs. mod but this verb didn't map
        // (YT changed text/icon) — both fail loud; the log reveals ground truth.
        log(`yt mod: no "${action}" item (sawMod=${sawMod}); menu=${_ytMenuDebug(items)}`)
        return { ok: false, error: sawMod ? 'action_unmapped' : 'not_moderator' }
      }

      const apiUrl = fireEp.commandMetadata?.webCommandMetadata?.apiUrl || '/youtubei/v1/live_chat/moderate'
      const actParams = fireEp.moderateEndpoint?.params || fireEp.liveChatActionEndpoint?.params
      if (!actParams) return { ok: false, error: 'no_action_params' }
      const res = await _ytInnertube(apiUrl, cfg, actParams)
      // Success returns actions/no error; auth/permission failure returns an
      // error block. Any error field ⇒ failure (fail loud, never a false ok).
      if (res?.error || res?.responseContext?.errors) return { ok: false, error: 'yt_rejected' }
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e?.message || 'yt_mod_failed' }
    }
  }

  // One-shot mod-status probe: ask YT's own context menu whether THIS account
  // can moderate here — the presence of ANY moderate token ⇒ mod (ground truth,
  // no iconType guessing). Cached in storage so the overlay ctx-menu can gate
  // its yt mod items synchronously. Cheap (one authed call/channel), silent on
  // any failure (defaults to non-mod).
  let _ytModProbed = false
  async function probeYtMod() {
    if (_ytModProbed) return
    try {
      const cfg = _ytModConfig()
      if (!cfg) return
      // Attribute, not `el.data` — same world-boundary reason as handleYtModAction.
      const row = document.querySelector('yt-live-chat-text-message-renderer[data-hs-ctx-params]')
      const params = row?.getAttribute('data-hs-ctx-params')
      if (!params) return // no stamped message yet — try again on the next batch
      _ytModProbed = true
      const menu = await _ytInnertube('/youtubei/v1/live_chat/get_item_context_menu', cfg, params)
      const items = menu?.liveChatItemContextMenuSupportedRenderers?.menuRenderer?.items || []
      const isMod = ytHasModItems(items)
      // Ground-truth diagnostic: reveals YT's real item text/icons so the verb
      // mapping can be corrected if YT ever diverges. (log() is debug-gated.)
      log(`yt mod probe: isMod=${isMod} menu=${_ytMenuDebug(items)}`)
      chrome.storage.local.set({ hs_yt_mod_status: { isMod, ts: Date.now() } }, () => void chrome.runtime.lastError)
    } catch {
      _ytModProbed = false // let a later message retry
    }
  }

  // ─── Init ─────────────────────────────────────────────────────────────────────

  async function init() {
    // Apply the user's emote-size choice before styles so the first paint is correct.
    try {
      const { hs_emote_size } = await browser.storage.local.get(['hs_emote_size'])
      applyEmoteSize(hs_emote_size)
    } catch (e) {
      log('emote-size read failed:', e?.message)
    }

    await readTabCompleteGate()

    injectStyles()

    // The input does not wait on emotes or on the message list (waitForContainer can take 15s): tab
    // complete is live as soon as the box exists, and setupAutocomplete retries until it does
    setupAutocomplete()

    // Load emotes first, then start processing
    await loadEmoteInventory()

    // Channel emotes for the native surface. join_channel only fires for
    // channels the user added to the multichat overlay — a pure-yt viewer
    // watching native chat never joins, so the streamer's 7TV/BTTV set never
    // loaded here. Fire-and-forget: background resolves the channel (from
    // videoId when the iframe URL has ?v=, else from the sender tab's
    // watch?v=/@handle URL — embedded chat iframes only carry ?continuation=)
    // and fetches; the channel_emotes_update broadcast lands in this file's
    // listener and rebuilds the map.
    safeSendMessage({ type: 'yt_ensure_channel_emotes', videoId })
      .then((resp) => {
        if (!resp?.channelKey || ownedByMe(resp.channelKey)) return
        myOwnerKey = String(resp.channelKey)
        rebuildEmoteMap(lastInventory, lastGlobals) // sets already held for this owner appear now
      })
      .catch(() => {})

    // Fire-and-forget: self-retrying, never throws, and the mode-switch's own
    // container swap is picked up by the reattach poll below — no need to
    // sequence this before/after waitForContainer.
    try {
      ensureLiveChatMode()
    } catch (_) {}

    try {
      let container = await waitForContainer()
      log('found chat container')

      // Observers bind to a single #items node. YT can swap the chat list in
      // place — replay-chat toggle, membership-gate flip, or its own chat
      // reload — without a document reload, orphaning that node. The old
      // observers then watch a detached element that never fires again, so
      // ingest and deletion detection go silently dead for the rest of the
      // session. attach() (re)binds to the current node; a liveness poll below
      // re-attaches on a swap.
      let liveObservers = []
      const attach = (el, processExisting) => {
        // untrackObserver (not bare disconnect) so re-attaches don't grow
        // cleanup's tracked-observer set unbounded across repeated swaps.
        for (const o of liveObservers) cleanup.untrackObserver(o)
        liveObservers = []

        // Only seed from existing children on the first attach. On a re-attach
        // the new list may redisplay messages we already ingested (e.g. a
        // live→replay flip), and re-processing them would double-post; missing
        // a few in-flight rows during a rare mode switch is the safer trade.
        if (processExisting) {
          for (const child of el.children) queueProcess(child)
        }
        // rows already in this list are not relayed again, but they still get their emotes
        syncRows()

        // Watch for new messages. One shared queue + one drain per tick, NOT
        // one rAF per message: a hidden popout live_chat tab never gets a rAF,
        // so per-message rAFs (and their node-pinning closures) accumulated
        // unbounded for the whole hidden stretch, then all flushed in one
        // frame on return. The drain schedules via rAF with a setTimeout
        // fallback so a hidden tab keeps relaying (it is often the only
        // source feeding the merged chat).
        const observer = new MutationObserver((mutations) => {
          for (const mut of mutations) {
            for (const node of mut.addedNodes) {
              if (node.nodeType !== Node.ELEMENT_NODE) continue
              // Deleted-variant swaps arrive as plain childList adds — fold
              // deletion detection in here so the deletion observer below
              // doesn't need childList+subtree (a record per node insert on
              // a busy chat, the exact storm the reattach comment rejects).
              if (node.tagName === 'YT-LIVE-CHAT-DELETED-MESSAGE-RENDERER') {
                broadcastDeletion(node, 'deleted')
                continue
              }
              queueProcess(node)
            }
          }
        })
        cleanup.trackObserver(observer)
        observer.observe(el, { childList: true })

        // Detect moderator deletions on EXISTING renderers: YT stamps
        // `is-deleted` on the renderer. Attribute records only — the swap
        // variant is handled by the childList observer above.
        const deletionObserver = new MutationObserver((mutations) => {
          for (const mut of mutations) {
            if (mut.type === 'attributes' && mut.attributeName === 'is-deleted') {
              broadcastDeletion(mut.target, mut.target.getAttribute('is-deleted') || 'deleted')
            }
          }
        })
        cleanup.trackObserver(deletionObserver)
        deletionObserver.observe(el, {
          subtree: true,
          attributes: true,
          attributeFilter: ['is-deleted'],
        })

        liveObservers = [observer, deletionObserver]
      }

      attach(container, true)

      // Self-heal: poll the node's liveness rather than watch a stable ancestor
      // subtree — on a busy chat that would fire our callback on every message
      // (needless work on low-RAM hardware). One isConnected check every few
      // seconds costs nothing and re-attaches within the poll interval.
      let reattaching = false
      const reattachIfSwapped = () => {
        if (signal.aborted) return
        // waitForContainer can pend up to 15s; the poll keeps firing meanwhile,
        // so guard against stacking concurrent waits on the same dead node.
        if (!container.isConnected && !reattaching) {
          reattaching = true
          log('chat container swapped — re-attaching observers')
          waitForContainer()
            .then((el) => {
              if (signal.aborted) return
              container = el
              attach(container, false)
            })
            .catch((err) => {
              if (!signal.aborted && err?.message !== 'aborted') log('re-attach failed:', err.message)
            })
            .finally(() => {
              reattaching = false
            })
        }
        if (!signal.aborted) cleanup.setTimeout(reattachIfSwapped, 5000)
      }
      cleanup.setTimeout(reattachIfSwapped, 5000)

      // bfcache: only abort on real unloads — a persisted page may be
      // restored with this same closure, and the AbortController is
      // single-use (mirrors content.js/bootstrap.js pagehide handling).
      window.addEventListener(
        'pagehide',
        (ev) => {
          if (!ev.persisted) ac.abort()
        },
        { signal },
      )

      log('observer active, videoId:', videoId)
    } catch (err) {
      log('init failed:', err.message)
      // waitForContainer rejecting means YouTube's chat list never mounted —
      // chat disabled or members-gated, a replay-only page, or YT moved the
      // markup. Every native surface (emote images, cosmetics, the mod probe)
      // then silently never turns on, which from the outside is identical to a
      // quiet channel. This script only runs on /live_chat*, so there is no
      // ordinary page where the timeout is expected and toasting is noise.
      // 'aborted' is our own teardown on nav/pagehide, not a failure.
      if (!signal.aborted && err?.message !== 'aborted') {
        try {
          showYtToast(t('cs_yt_attach_failed'))
        } catch (_) {}
      }
    }
  }

  init()
})()
