// Full-panel btop-style profile card
// Triggered by clicking any username anywhere in the extension.
// Replaces #hs-mc-messages content. ESC, tab switch, or close button restores chat.

// module scope resets on re-injection, so a fresh instance re-registers
// after the old one's teardown; window-scope survives takeover and leaves
// handlers dead until hard refresh
const _onceGuardsProfileCard = {}

let activeProfileCard = null // { username, platform, data, ts }

// `error` does not bubble: caught on the way down, for every card picture (panel, floating, hover)
document.addEventListener('error', cardImgFallback, { capture: true, signal: mcSignal })

// In-page LRU for fetched banners — survives card open/close within a session.
// Background SW caches authoritatively (12h); this layer just avoids the SW
// round-trip for repeat hovers/opens. Keyed `${platform}:${login}` so the
// same name on different platforms never collides.
const _bannerCache = new Map()
const BANNER_LOCAL_TTL = 10 * 60 * 1000

// Resolve a single platform banner via SW. Returns the banner record or null.
async function fetchChannelBanner(platform, login) {
  if (!platform || !login) return null
  const key = `${platform}:${String(login).toLowerCase()}`
  const hit = _bannerCache.get(key)
  if (hit && Date.now() - hit.ts < BANNER_LOCAL_TTL) return hit.data
  try {
    const data = await safeSendMessage({ type: 'fetch_channel_banner', platform, username: login })
    _bannerCache.set(key, { data: data || null, ts: Date.now() })
    if (_bannerCache.size > 300) _bannerCache.delete(_bannerCache.keys().next().value)
    return data || null
  } catch {
    return null
  }
}

// In-page LRU for fetched pronouns — background SW caches authoritatively
// (24h); this layer just avoids the SW round-trip for repeat hovers/opens.
// Twitch-only: pronoundb.org has no Kick/YouTube platform.
const _pronounCache = new Map()
const PRONOUN_LOCAL_TTL = 10 * 60 * 1000

// Resolve pronouns for a Twitch numeric user id via SW. Returns
// { pronouns: string[] } or null. No-ops (no fetch, no cache write) when the
// pronouns setting is off or the platform isn't twitch.
async function fetchPronouns(platform, userId) {
  if (typeof pronounsEnabled !== 'undefined' && !pronounsEnabled) return null
  if (platform !== 'twitch' || !userId) return null
  const key = `twitch:${userId}`
  const hit = _pronounCache.get(key)
  if (hit && Date.now() - hit.ts < PRONOUN_LOCAL_TTL) return hit.data
  try {
    const data = await safeSendMessage({ type: 'fetch_pronouns', platform: 'twitch', userId })
    _pronounCache.set(key, { data: data || null, ts: Date.now() })
    if (_pronounCache.size > 500) _pronounCache.delete(_pronounCache.keys().next().value)
    return data || null
  } catch {
    return null
  }
}

// Build the platform-preference chain for a profile + context. The context
// platform always wins — a user's identity belongs to the platform you were
// viewing them on. Cross-platform accent inheritance (a kick green ring on
// a twitch user just because they also have a kick account) is wrong: it
// reads as "this person is on kick" when chat says otherwise.
//
// Resolution order:
//   1) Explicit contextPlatform passed by the caller (data-platform on the
//      hovered chat message).
//   2) Hostname inference — multichat overlay runs on twitch.tv / kick.com /
//      youtube.com so the host is a natural fallback when no data-platform
//      attribute is present (mentions in feed posts, etc.).
//   3) Only when neither yields a platform: walk linked accounts on the
//      profile (twitch > kick > youtube).
function pickBannerChain(data, contextPlatform, username) {
  // Hostname fallback when caller didn't pass an explicit platform
  if (!contextPlatform && typeof location !== 'undefined') {
    const h = String(location.hostname || '')
    if (h.includes('twitch.tv')) contextPlatform = 'twitch'
    else if (h.includes('kick.com')) contextPlatform = 'kick'
    else if (h.includes('youtube.com')) contextPlatform = 'youtube'
  }

  const out = []
  const seen = new Set()
  const add = (p, l) => {
    if (!p || !l) return
    const k = `${p}:${String(l).toLowerCase()}`
    if (seen.has(k)) return
    seen.add(k)
    out.push({ platform: p, login: l })
  }

  // Step 1: the context platform — usually the only entry in the chain.
  if (contextPlatform === 'twitch') add('twitch', data?.twitch_username || username)
  else if (contextPlatform === 'kick') add('kick', data?.kick_username || username)
  else if (contextPlatform === 'youtube' || contextPlatform === 'yt') {
    add('youtube', data?.youtube_channel_id || data?.youtube_username || username)
  }

  // Step 2: only if no context resolved anything — walk linked accounts in
  // the profile-data fallback order. Keeps cross-platform users (e.g. a YT
  // chatter mentioned in a heatsync feed post with no platform context) able
  // to show *some* banner instead of nothing.
  if (!out.length) {
    add('twitch', data?.twitch_username)
    add('kick', data?.kick_username)
    add('youtube', data?.youtube_channel_id || data?.youtube_username)
  }

  // Step 3: last-ditch — raw username, guessing platform from shape.
  if (!out.length && username) {
    if (/^uc[a-z0-9_-]{20,}$/i.test(username)) add('youtube', username)
    else add('twitch', username)
  }
  return out
}

// Walk the chain until one platform returns a usable banner. "Usable" = a real
// bannerUrl/offlineUrl; an empty record is treated as continue. Returns the
// first hit or null after the chain exhausts.
async function fetchBannerChain(chain) {
  // Pass 1 — first real banner image wins, any platform in the chain.
  for (const c of chain) {
    const data = await fetchChannelBanner(c.platform, c.login)
    if (data && (data.bannerUrl || data.offlineUrl)) return data
  }
  // Pass 2 — accent-only fallback is restricted to the FIRST chain entry
  // (the context platform when available). This prevents a Kick brand-green
  // accent from leaking onto a Twitch user just because Twitch's GQL call
  // returned no banner image. Cross-platform accent inheritance is wrong:
  // a user's identity color belongs to the platform they were viewed on.
  if (chain.length) {
    const first = chain[0]
    const data = await fetchChannelBanner(first.platform, first.login)
    if (data && (data.accent || data.profileUrl)) return data
  }
  return null
}

// User notes live in user-notes.js (hs_user_notes_v1: alias-aware, shared
// with the native surface). The old profile-card-local hs_user_notes blob is
// migrated into it on first load — see _hsnLoad.

// `opts.anchorEl`: the clicked element, ONLY meaningful when no overlay is
// mounted (see pcResolveMount) — a native twitch/kick name click has nowhere
// embedded to render into, so the card floats at the anchor instead. Ignored
// (harmlessly) whenever #hs-mc-messages exists.
async function openProfileCard(username, platform, opts = {}) {
  // Chokepoint for the profile-cards switch. Gating only the click handlers
  // (setupProfileCardHandlers) left every other opener live — the unified
  // context menu's "view profile" row called straight in here.
  if (gateAtBoot('profile-cards') === false) return
  if (!username) return
  username = String(username).toLowerCase()

  // The reply-thread stack renders as a fixed, max-z-index overlay above
  // everything else — a card opened underneath a lingering stack would be
  // invisible/unclickable behind it. Its dismiss logic lives in a closure
  // private to createOverlay() in main-overlay.js; this event is the bridge (same
  // idiom as hs-channels-changed below). Harmless no-op when nothing's
  // listening (no overlay mounted at all).
  document.dispatchEvent(new CustomEvent('hs-mc-close-overlays'))

  // The hover card is a separate fixed layer; left up it sits over the card this
  // click opens, looks like part of it, and has no way to close.
  if (typeof hideUserTooltip === 'function') hideUserTooltip()

  // Hide input bar — typing makes no sense in card view. Flag must move with
  // the class: a class-only hide leaves inputBarVisible=true, which makes
  // every later showInputBar() early-return — composer unreachable until a
  // full reload ("no way to type"). No-op when there's no overlay input bar.
  const inputBar = document.getElementById('hs-mc-inputbar')
  if (inputBar) inputBar.classList.add('hs-hidden')
  inputBarVisible = false

  // followageRows/followageFetchedFor: filled in by renderProfileCardView's
  // own resolveFollowageRows call (see its bottom, tooltips.js, same bundle
  // scope) — same ctx.extraSheet mechanism the hover tooltip uses
  // (computeFollowageRows).
  // floating is set for real inside pcResolveMount (this is just the initial
  // guess renderProfileCardView's very first, data-less paint needs).
  // openerEl (focus-restore target on close) vs anchorEl (position-follow
  // target while floating) are deliberately separate: the old content.js
  // card conflated them into one cardOpenerEl because it was always opened
  // from a real click on a real element — the overlay's own .hs-mc-user
  // click path doesn't pass an anchorEl at all (never floats, #hs-mc-messages
  // always exists there), but focus should still return to whatever had it.
  activeProfileCard = {
    username,
    platform: platform || null,
    data: null,
    chatter: null, // the archive's own picture of a youtube chatter with no account
    ts: Date.now(),
    followageRows: null,
    followageFetchedFor: null,
    anchorEl: opts.anchorEl || null,
    openerEl: document.activeElement,
    floating: !document.getElementById('hs-mc-messages'),
    focusMoved: false,
  }
  hsTakeoverSync()
  renderProfileCardView()
  // This card, not "a card for this name": the same name is a different person on another
  // platform, and an answer for the twitch one used to fill the kick card opened right after.
  const open = activeProfileCard

  try {
    // Fire kick enrichment in parallel for kick-platform users — Kick API is
    // public/CORS-friendly and adds bio + socials + pfp + linked twitch even
    // when the user has no heatsync profile. Independent of /api/card (a
    // third-party fetch, not part of that payload).
    const kickEnrichP = platform === 'kick' ? pcFetchKickEnrich(username).catch(() => null) : Promise.resolve(null)
    const channelLogin = typeof getTooltipChannelContext === 'function' ? getTooltipChannelContext(platform) : null
    // One POST /api/card — profile, corpus (msgs/since/also-in), server-recent
    // history, followage and (logged in) the note, all in the one round trip.
    // 60s LRU + in-flight dedupe (fetchCardPayload, tooltips.js) means a hover
    // right before this click reuses the same payload instead of a 2nd request.
    const payload = await fetchCardPayload(platform || 'twitch', username, channelLogin)
    if (activeProfileCard !== open) return
    let profile = payload.profile
    // Cross-platform probe — kick chatters often share their handle on twitch;
    // a same-name twitch hit lands a full profile when the kick lookup misses.
    // Only `profile` itself swaps — corpus/recent/note/followage stay scoped
    // to the identity the person actually clicked (the kick chatter), not the
    // twitch account that happens to share a name.
    if (!profile && platform === 'kick') {
      const twChannel = typeof getTooltipChannelContext === 'function' ? getTooltipChannelContext('twitch') : null
      const twPayload = await fetchCardPayload('twitch', username, twChannel)
      if (activeProfileCard !== open) return
      if (twPayload.profile) profile = twPayload.profile
    }
    const kickEnrich = await kickEnrichP
    if (activeProfileCard !== open) return
    activeProfileCard.corpus = payload.corpus || null
    activeProfileCard.recentServer = payload.recent || null
    activeProfileCard.note = payload.note || ''
    activeProfileCard.followage = payload.followage || null
    activeProfileCard.followageChannel = channelLogin
    if (profile) {
      if (kickEnrich) pcMergeKickEnrich(profile, kickEnrich)
      activeProfileCard.data = profile
    } else if (kickEnrich) {
      // Build a synthetic profile from Kick data so the card has something useful
      // instead of "no profile" — bio, socials, pfp, cross-link to twitch.
      activeProfileCard.data = pcSynthFromKickEnrich(username, kickEnrich)
    } else if (platform === 'youtube' || platform === 'yt') {
      // No enrichment API for YT (BUG 1b) — fall back to a UC id scraped off
      // one of this chatter's own messages, if we've seen one this session.
      // No channel id seen either: the archive still knows their lines, so it is a chatter card
      // (recent lines, mention, mute), not an error, unless the lookup itself failed.
      const ucId = pcFindYtChannelId(username)
      activeProfileCard.chatter = payload.chatter || null
      activeProfileCard.data = ucId
        ? pcSynthFromYtContext(username, ucId)
        : payload.failed
          ? { error: true, transient: true, username }
          : { _chatter_only: true, username }
    } else {
      // payload.failed = the request itself failed, not "no profile" — same
      // transient state the catch below uses, so it reads as a retryable hiccup
      activeProfileCard.data = payload.failed ? { error: true, transient: true, username } : { error: true, username }
    }
    renderProfileCardView()
  } catch {
    if (activeProfileCard !== open) return
    // A THROW is a transport failure (network blip, timeout, 5xx) — not proof
    // the person has no heatsync account. Both used to collapse to the same
    // {error:true}, so a registered user hit by a hiccup was shown the
    // "no profile" card with follow and block greyed out until manual reload.
    activeProfileCard.data = { error: true, transient: true, username }
    renderProfileCardView()
  }
}

// Fetch kick.com/api/v1/users/{name} → bio, twitter, facebook, instagram,
// youtube, discord, tiktok, profilepic. Also captures linked twitch username
// via getKickLinkedTwitch (populated by the 7TV-via-kick cosmetics path).
async function pcFetchKickEnrich(username) {
  if (!username) return null
  const u = String(username).toLowerCase()
  try {
    // Fetch user record + channel record in parallel — most Kick users have
    // both (their channel slug == username). Channel returns follower_count,
    // recent_categories, livestream state. User has bio + socials. Combined
    // gives an S-tier profile-card.
    const [userRes, chanRes] = await Promise.allSettled([
      fetch(`https://kick.com/api/v1/users/${encodeURIComponent(u)}`, { credentials: 'omit' }),
      fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(u)}`, { credentials: 'omit' }),
    ])
    const data =
      userRes.status === 'fulfilled' && userRes.value.ok ? await userRes.value.json().catch(() => null) : null
    const chan =
      chanRes.status === 'fulfilled' && chanRes.value.ok ? await chanRes.value.json().catch(() => null) : null
    if (!data?.id && !chan?.id) return null
    return {
      kick_user_id: data?.id || chan?.user_id || null,
      kick_username: data?.username || chan?.slug || u,
      kick_profile_pic: data?.profilepic || chan?.user?.profile_pic || null,
      kick_bio: data?.bio || chan?.user?.bio || null,
      kick_socials: {
        twitter: data?.twitter || chan?.user?.twitter || null,
        facebook: data?.facebook || chan?.user?.facebook || null,
        instagram: data?.instagram || chan?.user?.instagram || null,
        youtube: data?.youtube || chan?.user?.youtube || null,
        discord: data?.discord || chan?.user?.discord || null,
        tiktok: data?.tiktok || chan?.user?.tiktok || null,
      },
      kick_followers: chan?.followers_count || null,
      kick_is_live: !!chan?.livestream,
      kick_live_viewers: chan?.livestream?.viewer_count || null,
      kick_live_title: chan?.livestream?.session_title || null,
      kick_recent_categories: Array.isArray(chan?.recent_categories)
        ? chan.recent_categories.slice(0, 3).map((c) => ({ name: c.name, slug: c.slug }))
        : null,
      kick_verified: !!chan?.verified,
      linked_twitch_username: typeof getKickLinkedTwitch === 'function' ? getKickLinkedTwitch(u) : null,
    }
  } catch {
    return null
  }
}

function pcMergeKickEnrich(profile, kickEnrich) {
  if (!profile.bio && kickEnrich.kick_bio) profile.bio = kickEnrich.kick_bio
  if (!profile.kick_profile_pic && kickEnrich.kick_profile_pic) profile.kick_profile_pic = kickEnrich.kick_profile_pic
  if (!profile.kick_username && kickEnrich.kick_username) profile.kick_username = kickEnrich.kick_username
  // Merge to canonical Kick fields so the existing stats render picks them up
  if (kickEnrich.kick_followers && !profile.kick_followers) profile.kick_followers = kickEnrich.kick_followers
  if (typeof kickEnrich.kick_is_live === 'boolean' && profile.kick_is_live == null)
    profile.kick_is_live = kickEnrich.kick_is_live
  if (kickEnrich.kick_live_viewers && !profile.kick_viewer_count)
    profile.kick_viewer_count = kickEnrich.kick_live_viewers
  if (kickEnrich.kick_verified && !profile.kick_verified) profile.kick_verified = true
  profile._kick_socials = kickEnrich.kick_socials
  profile._kick_live_title = kickEnrich.kick_live_title
  profile._kick_recent_categories = kickEnrich.kick_recent_categories
  profile._linked_twitch_username = kickEnrich.linked_twitch_username || profile.twitch_username || null
}

function pcSynthFromKickEnrich(username, kickEnrich) {
  return {
    // kick_<id> lets the follow button resolve a profileId even though this
    // chatter has no heatsync account — POST /api/follow/kick_<id> with the
    // ?kickUsername= hint (added in pcToggleFollow) materializes a shadow
    // user server-side. Without this the card had bio/pfp/socials but the
    // follow button stayed permanently disabled (BUG 1a).
    id: kickEnrich.kick_user_id ? `kick_${kickEnrich.kick_user_id}` : null,
    kick_user_id: kickEnrich.kick_user_id || null,
    display_name: kickEnrich.kick_username || username,
    kick_username: kickEnrich.kick_username || username,
    kick_profile_pic: kickEnrich.kick_profile_pic || null,
    bio: kickEnrich.kick_bio || null,
    kick_followers: kickEnrich.kick_followers || null,
    kick_is_live: kickEnrich.kick_is_live,
    kick_viewer_count: kickEnrich.kick_live_viewers || null,
    kick_verified: kickEnrich.kick_verified || false,
    _kick_socials: kickEnrich.kick_socials,
    _kick_live_title: kickEnrich.kick_live_title,
    _kick_recent_categories: kickEnrich.kick_recent_categories,
    _linked_twitch_username: kickEnrich.linked_twitch_username,
    _synth_kick_only: true,
  }
}

// YouTube has no public "resolve username → channel id" API reachable client-
// side (no app-token shortcut like Kick's public API), so the only source of
// a UC channel id for an unregistered YT chatter is one we already saw scrape
// off their own chat message. social.js stamps `hsPaintUid: 'yt_<UCid>'` on
// every YT message with a well-formed author channel id (see the UC regex
// there) and main.js copies it onto the rendered row's `dataset.hsPaintUid` —
// callers with a live DOM row (ctx-menu) should prefer that over this scan.
function pcFindYtChannelId(username) {
  try {
    const recent = getRecentMessagesFromUser(username)
    for (const m of recent) {
      if (m.platform === 'youtube' && typeof m.hsPaintUid === 'string' && m.hsPaintUid.startsWith('yt_')) {
        return m.hsPaintUid.slice(3)
      }
    }
  } catch {}
  return null
}

// The UC channel id a youtube card is about, or null: the synthesized profile
// carries it as `yt_<UCid>`, a registered one as youtube_channel_id. A youtube
// mute is keyed by this, never by the display name (names change and repeat).
function pcYtChannelId(platform, data) {
  if (platform !== 'yt' && platform !== 'youtube') return null
  const raw = data?.youtube_channel_id || (String(data?.id || '').startsWith('yt_') ? String(data.id).slice(3) : '')
  return /^UC[A-Za-z0-9_-]{22}$/.test(raw) ? raw : null
}

// Symmetric to pcSynthFromKickEnrich (BUG 1b) — no bio/socials available for
// YT (no enrichment API), but a known UC id is enough to synthesize a
// followable profileId. Server materializes the yt_<UCid> shadow user on
// POST /api/follow — self-verifying scrape, no hint needed (unlike Kick).
function pcSynthFromYtContext(username, ucId) {
  return {
    id: `yt_${ucId}`,
    display_name: username,
    youtube_channel_id: ucId,
    _synth_yt_only: true,
  }
}

// Shared follow-target resolver — BUG 1c. Both the profile-card follow button
// (via openProfileCard's synth paths above) and the right-click follow-from-
// menu path (hsFollowFromMenu in input.js) need to resolve a followable id
// for a chatter with no heatsync profile. Keeping it in one place means a fix
// to one surface can't drift from the other.
//   platform: 'kick' | 'youtube' | 'yt' — anything else returns null.
//   ids.youtubeChannelId: an already-known UC id (e.g. off the clicked
//     message's dataset.hsPaintUid) — skips the buffer scan when present.
async function resolveFollowTargetId(platform, username, ids = {}) {
  if (!username) return null
  const u = String(username).toLowerCase()
  if (platform === 'kick') {
    const enrich = await pcFetchKickEnrich(u).catch(() => null)
    if (enrich?.kick_user_id) return { id: `kick_${enrich.kick_user_id}` }
  } else if (platform === 'youtube' || platform === 'yt') {
    const ucId = ids.youtubeChannelId || pcFindYtChannelId(u)
    if (ucId) return { id: `yt_${ucId}` }
  }
  return null
}

// The card panel's address row (profile · logs · chatter · platforms + the one
// cells; no ×, the ← back tab closes it) is drawn into the multichat 2nd row for as long as the card is open,
// by the shared pane-panel helper. renderSubRow() repaints it for the tab on
// close/switch. heatsync.org cells open a tab (a different app), platform cells
// open the platform.
function pcMountDestRow(items) {
  hsPaneMountRow(items)
}

// Re-ask the server about the open card and merge the answer over what it holds,
// so the kick/yt enrichment it carries survives. A card closed or swapped while
// the answer was in flight is left alone.
function pcRereadOpenCard(open) {
  const asked = {} // only the newest re-read is drawn: an older answer can land last
  open.reread = asked
  fetchCardPayload(open.platform || 'twitch', open.username, open.followageChannel)
    .then((p) => {
      if (activeProfileCard !== open || open.reread !== asked || !p?.profile) return
      Object.assign(open.data, p.profile)
      delete open.data._chatter_only // an account that turned up since is a real profile now
      // the note rides the same payload: one changed on another client is read here too
      open.note = p.note || ''
      renderProfileCardView()
    })
    .catch(() => {})
}

// A follow changed somewhere (the site, another client, a follow-back): every
// held card carries a stale relationship, so drop them all and re-read the open
// one. Returns whether a card was re-read.
function pcRefreshAfterFollowChange() {
  _cardInflight.clear() // a request already out answers with what it saw before the follow change
  if (typeof _cardCache !== 'undefined') _cardCache.clear()
  if (typeof _profileCache !== 'undefined') _profileCache.clear()
  const open = activeProfileCard
  if (!open?.data || open.data.error) return false
  pcRereadOpenCard(open)
  return true
}

// A cosmetic push (flair, badges, display name, avatar) named these account ids:
// drop the card payloads held for them, and re-read the open card if it is one of
// them. Merged over the card's data so kick/yt enrichment it carries survives.
function pcRefreshCardFor(ids) {
  const want = new Set((Array.isArray(ids) ? ids.slice(0, 200) : []).map(String))
  if (!want.size) return 0
  _cardInflight.clear()
  let dropped = 0
  if (typeof _cardCache !== 'undefined') {
    for (const [k, v] of _cardCache) {
      if (v?.payload?.profile?.id != null && want.has(String(v.payload.profile.id))) {
        _cardCache.delete(k)
        dropped++
      }
    }
  }
  if (typeof _profileCache !== 'undefined') {
    for (const [k, v] of _profileCache) {
      if (v?.profile?.id != null && want.has(String(v.profile.id))) {
        _profileCache.delete(k)
        dropped++
      }
    }
  }
  const open = activeProfileCard
  if (open?.data && !open.data.error && open.data.id != null && want.has(String(open.data.id))) pcRereadOpenCard(open)
  return dropped
}

// you:changed, relayed by the background (only the two kinds a card draws): a tag you follow or unfollow elsewhere
// changes its hover card's "you" row; your note on a person changes their card. A note with no usable id drops every
// held card, the way a follow change does.
function hsYouChanged(what, id) {
  if (what === 'tags') return void hsTagCardForget()
  if (what !== 'notes') return
  if (id) pcRefreshCardFor([id])
  else pcRefreshAfterFollowChange()
}

function closeProfileCard() {
  if (!activeProfileCard) return
  const { floating, openerEl } = activeProfileCard
  activeProfileCard = null
  pcAuthorSync()
  pcStopFollowingAnchor()
  // Return focus to whatever had it before the card opened — same as the
  // old native-page card's closeCard did (role="dialog" needs a focus-return
  // partner, not just a focus-in). It may have scrolled out of the DOM (chat
  // trims old rows) or been removed entirely.
  if (openerEl?.isConnected) {
    try {
      openerEl.focus({ preventScroll: true })
    } catch {}
  }
  if (floating) {
    document.getElementById('hs-pcard-floating')?.remove()
    return
  }
  // switchTab isn't called here, so restore the bar ourselves — through
  // showInputBar, which owns the "may this tab have a composer" call and keeps
  // the visible flag in step. (The local tab list this replaced was a copy
  // that never learned about modlog.)
  hsTakeoverSync()
  showInputBar()
  paneReturn()
  renderSubRow() // the 2nd row gets its own cells back
}

// `platform` (optional) keeps a card on its own platform: twitch "alice" and kick
// "alice" are different people, so their lines/mod targets must not mix.
function getRecentMessagesFromUser(username, platform) {
  const lower = username.toLowerCase()
  const want = platform === 'yt' ? 'youtube' : platform || ''
  const out = []
  try {
    if (typeof irc !== 'undefined' && irc?.channels) {
      for (const [, buf] of irc.channels) {
        for (const m of buf.getAll()) {
          if (m.user?.toLowerCase() === lower && m.text) out.push(m)
        }
      }
    }
    if (typeof kickChat !== 'undefined' && kickChat?.channels) {
      for (const [, buf] of kickChat.channels) {
        for (const m of buf.getAll()) {
          if (m.user?.toLowerCase() === lower && m.text) out.push(m)
        }
      }
    }
    if (typeof channelYtMessages !== 'undefined' && channelYtMessages) {
      for (const [, buf] of channelYtMessages) {
        for (const m of buf) {
          if (m.user?.toLowerCase() === lower && m.text) out.push(m)
        }
      }
    }
  } catch {}
  const mine = want ? out.filter((m) => (m.platform || 'twitch') === want) : out
  return mine.sort((a, b) => (b.time || 0) - (a.time || 0)).slice(0, 12)
}

// `/api/card`'s `recent` part (card-model.js's own {timestamp, channel,
// message, messageHtml, permalink} shape, built server-side from the
// archive) can lag ingest by a few seconds — a line sent moments before this
// card opened may not be in it yet. Merge in the local chat buffer's own
// view of this user's most recent lines, which DID see it arrive live.
// Deduped by channel+message text — the two sources share no message id, so
// that's the only reliable join key. Server rows win the dedupe (they carry
// a permalink and possibly emote-decorated messageHtml; local rows don't).
// A line heard live in this tab, drawn by the chat's own text renderer (twitch
// emote tags, 7TV/BTTV/FFZ, cheers) so it matches the row it came from. null =
// plain text.
// computeMessageText lives inside main.js's closure, so main.js hands it over
// here once it is defined (pcLineHtmlHook = computeMessageText).
let pcLineHtmlHook = null
function pcLocalLineHtml(m) {
  try {
    return pcLineHtmlHook ? pcLineHtmlHook(m) : null
  } catch {
    return null
  }
}

function pcMergeRecent(serverRecent, username, platform) {
  const server = Array.isArray(serverRecent) ? serverRecent : []
  const seen = new Set(server.map((r) => `${(r.channel || '').toLowerCase()}:${r.message}`))
  const local = getRecentMessagesFromUser(username, platform)
    .filter((m) => m.text && m.time)
    .map((m) => ({
      timestamp: new Date(m.time).toISOString(),
      channel: m.channel || null,
      message: m.text,
      // snake_case: this array is the /api/card payload shape, and hsCardModel
      // maps message_html -> messageHtml (a camelCase key here was dropped)
      message_html: pcLocalLineHtml(m),
      permalink: null,
    }))
    .filter((r) => !seen.has(`${(r.channel || '').toLowerCase()}:${r.message}`))
  if (!server.length && !local.length) return null
  // NEWEST first — matches getUserHistoryPage's own default order ('new'),
  // which is what the server always returns for this part (resolveCardRecent
  // passes no `order` override). card-render.js's renderRecent reverses this
  // array itself before painting, so this ordering is what keeps a merged
  // list reading in the same chronology a pure-server list would. Capped
  // like the server's own limit=5 — a busy local buffer could otherwise
  // swamp the card with lines the server will have caught up on by the next
  // open anyway.
  return [...server, ...local].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, 8)
}

// Scan the same buffers as getRecentMessagesFromUser and return aggregate
// session stats for this user — total message count, earliest/latest timestamp,
// and the set of distinct channels they appeared in. Read-only, zero API calls.
function getUserSessionStats(username) {
  const lower = username.toLowerCase()
  let count = 0
  let firstTime = null
  let lastTime = null
  const channels = new Set()
  try {
    if (typeof irc !== 'undefined' && irc?.channels) {
      for (const [ch, buf] of irc.channels) {
        for (const m of buf.getAll()) {
          if (m.user?.toLowerCase() !== lower) continue
          count++
          if (m.time) {
            if (firstTime === null || m.time < firstTime) firstTime = m.time
            if (lastTime === null || m.time > lastTime) lastTime = m.time
          }
          if (ch) channels.add(ch)
        }
      }
    }
    if (typeof kickChat !== 'undefined' && kickChat?.channels) {
      for (const [ch, buf] of kickChat.channels) {
        for (const m of buf.getAll()) {
          if (m.user?.toLowerCase() !== lower) continue
          count++
          if (m.time) {
            if (firstTime === null || m.time < firstTime) firstTime = m.time
            if (lastTime === null || m.time > lastTime) lastTime = m.time
          }
          if (ch) channels.add(ch)
        }
      }
    }
    if (typeof channelYtMessages !== 'undefined' && channelYtMessages) {
      for (const [ch, buf] of channelYtMessages) {
        for (const m of buf) {
          if (m.user?.toLowerCase() !== lower) continue
          count++
          if (m.time) {
            if (firstTime === null || m.time < firstTime) firstTime = m.time
            if (lastTime === null || m.time > lastTime) lastTime = m.time
          }
          if (ch) channels.add(ch)
        }
      }
    }
  } catch {}
  return { count, firstTime, lastTime, channels }
}

function pcFmt(n) {
  n = Number(n) || 0
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}m`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}k`
  return String(n)
}

// Bio autolinking now goes through hsExtRenderBio (tooltips.js, same
// concatenated bundle scope) — the one bio autolinker every card surface
// uses, passed as hsCardHtml's renderBio hook below. No DOM-node version
// needed anymore (hsCardHtml wants a trusted HTML string).

function pcMakeSection(title) {
  const sec = document.createElement('div')
  sec.className = 'hs-pcard-section'
  const t = document.createElement('div')
  t.className = 'hs-pcard-section-title'
  t.textContent = title
  sec.appendChild(t)
  return sec
}

// Top-of-card mod actions — left-click username on a chatter in a channel you
// mod surfaces delete/timeout/ban right at the top, replacing the bulky inline
// hover toolbar on every row. Twitch-only (Kick/YT mod GQL not wired) for role
// grants; delete/timeout/ban/unban work on both via dispatchModAction.
//
// Pure data now (ctx.modGroups — see card-model.js's doc) — card-render.js
// renders the reason input + buttons as escaped HTML with data-hs-card-mod-*
// attributes; pcHandleModAction below wires the real behavior via the
// delegated click listener in setupProfileCardHandlers. Returns [] when not
// applicable (own profile, no recent messages, no channel you mod) so
// hsCardModel's `ctx.modGroups.length` check skips the section entirely.
function pcBuildModGroups(username, platform) {
  if (!username) return []
  // Don't surface mod actions on your own profile — self-mod buttons are nonsense.
  if (
    typeof currentUsername !== 'undefined' &&
    currentUsername &&
    username.toLowerCase() === currentUsername.toLowerCase()
  )
    return []
  const recent = getRecentMessagesFromUser(username, platform)
  if (!recent.length) return []
  // Group by channel+platform — most recent msgId per channel where I'm a mod.
  // Twitch gates on GQL mod-state, Kick on kick_mod_status; the key keeps the
  // two namespaces apart (a twitch login and kick slug can collide).
  const groups = new Map()
  for (const m of recent) {
    const plat = m.platform || 'twitch'
    if (plat !== 'twitch' && plat !== 'kick') continue
    const ch = (m.channel || '').toLowerCase()
    if (!ch) continue
    const amMod =
      plat === 'kick'
        ? typeof isKickModForSync === 'function' && isKickModForSync(ch)
        : typeof isModForSync === 'function' && isModForSync(ch)
    if (!amMod) {
      if (plat === 'kick') {
        if (typeof prefetchKickModFor === 'function') prefetchKickModFor(ch)
      } else if (typeof prefetchModFor === 'function') prefetchModFor(ch)
      continue
    }
    const key = `${plat}:${ch}`
    if (!groups.has(key))
      groups.set(key, {
        channel: ch,
        platform: plat,
        msgId: m.id || null,
        login: (m.login || m.user || '').toLowerCase(),
      })
  }
  if (!groups.size) return []
  const out = []
  for (const { channel, platform, msgId, login } of groups.values()) {
    const target = login || (username || '').toLowerCase()
    const actions = [
      { action: 'delete', label: t('mc_pcard_del_msg'), title: t('mc_pcard_del_title'), disabled: !msgId },
      { action: 'timeout', label: '1m', title: t('mc_settings_mod_btn_timeout_1m'), durationSec: 60 },
      { action: 'timeout', label: '10m', title: t('mc_settings_mod_btn_timeout_10m'), durationSec: 600 },
      { action: 'timeout', label: '1h', title: t('mc_settings_mod_btn_timeout_1h'), durationSec: 3600 },
      { action: 'timeout', label: '24h', title: t('mc_settings_mod_btn_timeout_24h'), durationSec: 86400 },
      { action: 'timeout', label: '7d', title: t('mc_settings_mod_btn_timeout_7d'), durationSec: 604800 },
      { action: 'ban', label: t('content_card_ban'), title: t('mc_settings_mod_btn_ban'), danger: true },
      { action: 'unban', label: t('content_card_unban'), title: t('mc_settings_mod_btn_unban') },
    ]
    // Role grants — mod/unmod/vip/unvip. Separate mutation pair (VIPUser/
    // UnVIPUser, ModUser/UnmodUser in twitch-api.js) from the ban/timeout/
    // delete union dispatchModAction covers above. Twitch only (same
    // restriction as input.js's /mod /vip slash commands this reuses —
    // Kick/YT have no equivalent GQL wired). Twitch itself restricts
    // mod/unmod to the broadcaster; that's enforced server-side and
    // surfaced as a failed toast, same as any other row action — no
    // client-side broadcaster pre-check to keep this in step with
    // whatever Twitch's own rule is.
    const roleActions =
      platform === 'twitch'
        ? [
            { kind: 'mod', add: true, label: t('content_card_mod'), title: t('mc_pcard_mod_grant') },
            { kind: 'mod', add: false, label: t('content_card_unmod'), title: t('mc_pcard_mod_remove') },
            { kind: 'vip', add: true, label: t('content_card_vip'), title: t('mc_pcard_vip_grant') },
            { kind: 'vip', add: false, label: t('content_card_unvip'), title: t('mc_pcard_vip_remove') },
          ]
        : []
    out.push({ channel, platform, msgId, login: target, actions, roleActions })
  }
  return out
}

// Fires a mod-action or role-grant button click — reads the data-hs-card-mod-*
// attributes card-render.js's renderMod stamped on the button, and the
// optional reason from the same .hs-card-mod section's reason input.
// Optional reason — applied to every ban/timeout fired from this card. Empty
// = none. Click surfaces (right-click/hover) stay reason-free for speed;
// this is the considered surface where a reason makes sense.
async function pcHandleModAction(btn) {
  const ds = btn.dataset
  const channel = ds.hsCardModChannel
  const platform = ds.hsCardModPlatform
  const login = ds.hsCardModLogin
  const msgId = ds.hsCardModMsgId || null

  if (ds.hsCardModRole) {
    const kind = ds.hsCardModRole
    const add = ds.hsCardModAdd === '1'
    if (typeof getTwitchAuthToken !== 'function' || !getTwitchAuthToken()) {
      if (typeof showToast === 'function') showToast(t('mc_input_pp_login') || 'log into twitch.tv first', 'error')
      return
    }
    btn.disabled = true
    const orig = btn.textContent
    btn.textContent = '…'
    let r
    try {
      const { id: channelId } = await resolveTwitchChannelIdEx(channel)
      if (!channelId) throw new Error(t('mc_pcard_no_channel'))
      r = kind === 'vip' ? await vipTwitchUser(channelId, login, add) : await modTwitchUser(channelId, login, add)
    } catch (err) {
      r = { error: err?.message || t('mc_pcard_error') }
    }
    if (typeof showToast === 'function') {
      showToast(
        r?.ok
          ? t('mc_pcard_role_ok', [orig, login])
          : t('mc_pcard_role_failed', [orig, r?.error || t('mc_common_unknown')]),
        r?.ok ? 'success' : 'error',
      )
    }
    btn.textContent = orig
    btn.disabled = false
    return
  }

  const action = ds.hsCardModAction
  const durationSec = ds.hsCardModDuration ? Number(ds.hsCardModDuration) : undefined
  const reason = btn.closest('.hs-card-mod')?.querySelector('.hs-card-mod-reason')?.value.trim() || ''
  btn.disabled = true
  const orig = btn.textContent
  btn.textContent = '…'
  let r
  try {
    r = await dispatchModAction({ channel, platform, action, target: login, durationSec, msgId, reason })
  } catch (err) {
    r = { anyOk: false, tResp: { error: err?.message || t('mc_pcard_error') } }
  }
  btn.textContent = orig
  if (action === 'delete') {
    if (typeof showToast === 'function') {
      showToast(
        r?.anyOk
          ? t('mc_profile_deleted_message')
          : t('mc_profile_delete_failed', [(r?.tResp || r?.kResp)?.error || t('mc_common_unknown')]),
        r?.anyOk ? 'success' : 'error',
      )
    }
  } else {
    const label =
      action === 'ban'
        ? t('mc_mod_label_banned')
        : action === 'unban'
          ? t('mc_mod_label_unbanned')
          : t('mc_mod_label_timed_out', [modLenWords(durationSec)])
    if (typeof showModResultToast === 'function') showModResultToast(label, login, r)
  }
  btn.disabled = action === 'delete' ? !msgId : false
}

// Session stats (local buffers, zero API calls) as ctx.extraSheet rows —
// same shape pcMakeSection's old DOM sheet built, now data hsCardModel folds
// into the one sheet every variant renders.
function pcBuildSessionSheetRows(username) {
  const { count, firstTime, channels } = getUserSessionStats(username)
  if (!count) return []
  const rows = [{ k: 'session-msgs', label: t('mc_pcard_session'), value: String(count) }]
  if (firstTime) {
    rows.push({
      k: 'session-first',
      label: t('mc_pcard_first'),
      value: formatTimeFromTs(firstTime),
    })
  }
  if (channels.size) rows.push({ k: 'session-channels', label: t('mc_pcard_channels'), value: String(channels.size) })
  return rows
}

// Kick bio socials (from pcFetchKickEnrich/pcMergeKickEnrich's `_kick_socials`)
// as payload.socials-shaped labels (plain text, no hrefs).
function pcBuildSocials(data) {
  const s = data?._kick_socials
  if (!s) return null
  // plain text, `site @handle` — the card has no links outside its address row
  const handle = (v) =>
    String(v)
      .replace(/^https?:\/\/(www\.)?[^/]+\//, '')
      .replace(/^@/, '')
      .replace(/\/$/, '')
  const out = []
  for (const k of ['twitter', 'instagram', 'youtube', 'tiktok', 'facebook']) {
    if (s[k]) out.push({ label: `${k} @${handle(s[k])}` })
  }
  if (s.discord) out.push({ label: `discord: ${s.discord}` })
  return out.length ? out : null
}

// Native chat badges + 7TV/BTTV/FFZ/Chatterino chips for the identity row —
// hsCardHtml's renderBadges hook. Closes over `data`/`username` (not the
// trimmed model card-render.js passes) since the raw twitch_user_id these
// need lives on the profile payload, not the shared model.
function pcRenderBadgesHtml(data, username) {
  try {
    const userId = data?.twitch_user_id || data?.twitch_id || null
    const recent = getRecentMessagesFromUser(username)
    const recentTwitch = recent.find((m) => (m.platform || 'twitch') === 'twitch' && m.badges)
    let html = ''
    if (recentTwitch && typeof renderBadges === 'function')
      html += renderBadges(recentTwitch.badges, recentTwitch.channel)
    if (userId && typeof renderThirdPartyBadges === 'function') html += renderThirdPartyBadges(String(userId))
    return html
  } catch {
    return ''
  }
}

// The full overlay card — the shared card model + renderer, variant 'panel'.
// Ext-only enhancements not on the shared model go through its host hooks
// the same way the hover tooltip (tooltips.js) does: ctx.extraSheet (session
// stats), ctx.modGroups (mod actions), payload.socials (kick bio links),
// opts.renderBadges (native/7TV/BTTV/FFZ chips) — all pure data/string
// builders above. Mute-state labeling and the ext-only "+add channel"
// action (channels/tabs have no site equivalent) are the two things that
// stay small post-render DOM patches, same discipline as the tooltip's
// banner/pronoun patches: real DOM interactivity (notes editing) or purely
// local, ephemeral, host-only state with no shared-model slot to earn.
// Mounts the card either embedded in the overlay's message pane (variant
// 'panel', as before) or, when the overlay isn't mounted at all (native
// twitch/kick page, multichat failed to find a chat root, or a transient
// window during SPA nav), floating at the clicked name (variant 'full' —
// card.css already gives `.hs-card-full` position:fixed + the phone bottom-
// sheet treatment, the exact same CSS the site's own pinned card uses).
// Returns null when there is truly nowhere to render (activeProfileCard
// gone, or a floating open with no anchor).
function pcResolveMount() {
  const msgsEl = document.getElementById('hs-mc-messages')
  if (msgsEl) return { el: msgsEl, floating: false }
  if (!activeProfileCard?.anchorEl) return null
  document.getElementById('hs-pcard-floating')?.remove()
  const el = document.createElement('div')
  el.id = 'hs-pcard-floating'
  document.body.appendChild(el)
  return { el, floating: true }
}

// While a card is open the socket sits in that account's room, so the server's
// profile:updated reaches it (pcRefreshCardFor). One room, left on close/switch;
// the background dedupes, so the keep-alive re-announce only matters after the
// service worker restarted with an empty ledger.
let pcAuthorRoom = null
let pcAuthorKeep = null
const PC_AUTHOR_ID_RE = /^(?:[0-9]{1,20}|kick_[0-9]{1,20}|yt_UC[A-Za-z0-9_-]{1,40})$/
function pcAuthorSync() {
  const id = activeProfileCard?.data?.id
  const room = id != null && PC_AUTHOR_ID_RE.test(String(id)) ? `author:${id}` : null
  if (room === pcAuthorRoom) return
  pcAuthorRoom = room
  safeSendMessage({ type: 'feed_author', room })
  if (pcAuthorKeep) {
    cleanup.clearInterval(pcAuthorKeep)
    pcAuthorKeep = null
  }
  if (room) {
    pcAuthorKeep = cleanup.setPageIntervalIfVisible(() => {
      if (pcAuthorRoom) safeSendMessage({ type: 'feed_author', room: pcAuthorRoom })
    }, FEED_THREAD_KEEP_MS)
  }
}

// Blocked on the account, or in this browser: signed out a block lives only in the
// block set (pcToggleBlock), and the card that read the account alone kept offering
// "block" for someone already blocked.
function pcIsBlocked(rel, username, platform) {
  if (rel?.isBlocked ?? rel?.youBlock) return true
  return typeof isUserBlocked === 'function' && isUserBlocked(username, platform)
}

function renderProfileCardView() {
  pcAuthorSync()
  if (!activeProfileCard) return
  if (hsPanePanelOpen()) return // a confirm covers the pane; it repaints the card on close
  const mount = pcResolveMount()
  if (!mount) return
  const { el: msgsEl, floating } = mount
  activeProfileCard.floating = floating
  if (!floating) takePane(msgsEl)

  const { username, data, platform } = activeProfileCard

  if (!data) {
    const loading = document.createElement('div')
    loading.className = 'hs-pcard-loading'
    loading.textContent = `${data?.display_name || username}…`
    msgsEl.appendChild(loading)
    if (floating) pcPositionFloating(msgsEl)
    return
  }
  if (data.error) {
    renderProfileCardErrorView(msgsEl, username, data, floating)
    if (floating) pcPositionFloating(msgsEl)
    return
  }

  // Normalize relationship field names — the ext's own fetch/synth paths
  // have historically read youFollow/youBlock as primary (with isFollowing/
  // isBlocked as fallback); hsCardModel's actions read isFollowing/isBlocked
  // (the site's own names). Same idea as pcAddAsChannel's shapeIdentity call
  // — adapting host data to the shared contract, never the other way round.
  const rel = data.relationship || {}
  const isFollowing = pcRelFollowing(rel)
  const isBlocked = pcIsBlocked(rel, username, platform)
  const normalizedProfile =
    rel.isFollowing === isFollowing && rel.isBlocked === isBlocked
      ? data
      : { ...data, relationship: { ...rel, isFollowing, isBlocked } }

  // Note: NOT wired through the shared model's own `note` field/capability —
  // this file keeps its own richer notes section (hsNoteRenderCardSection,
  // below), which does local chrome.storage fallback + one-time upload that
  // the model's server-only `note` field has no room for. `capabilities`
  // therefore has no `notes` key (falsy), so model.note stays null and
  // card-render.js's renderNote never fires — one note section, not two.
  const model = hsCardModel(
    {
      // a youtube name with no account and no channel id seen: the card of the chatter, from the archive alone
      profile: data._chatter_only ? null : normalizedProfile,
      chatter: activeProfileCard.chatter || null,
      socials: pcBuildSocials(data),
      corpus: activeProfileCard.corpus || null,
      recent: pcMergeRecent(activeProfileCard.recentServer, username, platform),
    },
    {
      hint: { platform: platform || undefined, login: (username || '').toLowerCase() },
      // who is looking: on your own card the model offers nothing to do to yourself and hides the heat rows;
      // the channel it was opened from keeps "also in" to the other rooms
      viewerId: typeof hsCurrentUserId === 'string' ? hsCurrentUserId : null,
      channel: activeProfileCard.followageChannel || undefined,
      capabilities: { follow: true, whisper: true, dm: true, mention: true, mute: true, block: true, isBlocked },
      extraSheet: [...pcBuildSessionSheetRows(username), ...(activeProfileCard.followageRows || [])],
      modGroups: pcBuildModGroups(username, platform),
    },
    { formatCompactNumber: pcFmt },
  )

  const chatterOnly = !!data._chatter_only
  const html = hsCardHtmlL10n(model, {
    variant: floating ? 'full' : 'panel',
    // this card dispatches its own keys (pcOnCardKey) — the underlines are promises it keeps
    hotkeys: true,
    // in the panel the destinations ride the 2nd row (pcMountDestRow), not the card
    navInBar: !floating,
    escapeHtml,
    renderBio: hsExtRenderBio,
    renderPlusBadge: typeof subBadgeHtml === 'function' ? subBadgeHtml : () => '',
    renderBadge: typeof renderHsBadgeToken === 'function' ? renderHsBadgeToken : undefined,
    paintColor: typeof sanitizeColor === 'function' ? sanitizeColor : undefined,
    renderBadges: () => pcRenderBadgesHtml(data, username),
  })

  // NOTE: innerHTML XSS-safe — hsCardHtml escapes every untrusted field
  const wrap = document.createElement('div')
  wrap.innerHTML = html
  const card = wrap.firstElementChild
  if (!card) return

  // Dialog semantics — ported from the old content.js card (F-ext-4):
  // role="dialog" + aria-label, focus moves in once real content exists
  // (not on every re-render — a follow-up followage/pronoun update must
  // never steal focus back from, say, the note textarea the user is
  // mid-edit in), focus returns to openerEl on close (see closeProfileCard).
  card.setAttribute('role', 'dialog')
  card.setAttribute('aria-label', t('content_card_dialog_label', [data.display_name || username]))
  card.tabIndex = -1
  // the floating card's own × (shared markup) becomes the one thick glyph
  hsXify(card.querySelector('.hs-card-close'))

  // The panel's destinations + its × live in the multichat 2nd row while the
  // card is open (pcMountDestRow); the floating card keeps the shared card's
  // own × (closeButtonHtml, 'full') and nav row.
  if (!floating) pcMountDestRow(hsCardNavItems(model, { variant: 'panel' }))

  msgsEl.appendChild(card)
  activeProfileCard.cardEl = card // the root pcOnCardKey reads its keys from
  // the card only stamps who the name is; this paints it (colour + paints)
  hsNameCardsIn(card)

  // Move focus in once, the first time real content exists (see the
  // role="dialog" comment above — never on a later re-render).
  if (!activeProfileCard.focusMoved) {
    activeProfileCard.focusMoved = true
    try {
      card.focus({ preventScroll: true })
    } catch {}
  }

  // Mute label — local-only ephemeral state (chrome.storage), never part of
  // the shared model: unlike follow/block it isn't server-authoritative, and
  // the site has no equivalent capability at all.
  const isMuted =
    typeof isUserMuted === 'function'
      ? isUserMuted(username, platform, pcYtChannelId(platform, data))
      : mutedUsers.has(username)
  if (isMuted) {
    const muteBtn = card.querySelector('.hs-card-action[data-hs-card-action="mute"]')
    if (muteBtn) {
      pcSetLabel(muteBtn, t('mc_settings_unmute'))
      muteBtn.classList.add('hs-card-active')
    }
  }

  // "+add channel" — ext-only (channels/tabs are a multichat concept the
  // site has no equivalent of), so it isn't in card-model.js's ACTION_DEFS.
  // Appended after the shared action row, same visual family.
  const inChannels = config.channels.some((c) => {
    const id = c.id?.toLowerCase()
    const lower = (username || '').toLowerCase()
    return id === lower || c.twitch?.toLowerCase() === lower || c.kick?.toLowerCase() === lower
  })
  if (!inChannels && !chatterOnly) {
    const actionsRow = card.querySelector('.hs-card-actions')
    if (actionsRow) {
      const addBtn = document.createElement('button')
      addBtn.type = 'button'
      addBtn.className = 'hs-card-action'
      addBtn.dataset.hsCardAction = 'addchannel'
      addBtn.dataset.hsHotkey = '+' // '=' answers to it too (hsCardHotkeyTarget)
      pcSetLabel(addBtn, '+add channel')
      actionsRow.appendChild(addBtn)
    }
  }

  // Clip — ext-only (the site has no live-clip capability), same append
  // pattern as +add channel. Twitch-only, only while the subject is live
  // (old content.js card's own gate). Hotkey 'c'; like every card key it is
  // stamped as data-hs-hotkey and underlined in the label, nothing else.
  if (platform === 'twitch' && (data.twitch_is_live || data.live_status?.twitch)) {
    const actionsRow = card.querySelector('.hs-card-actions')
    if (actionsRow) {
      const clipBtn = document.createElement('button')
      clipBtn.type = 'button'
      clipBtn.className = 'hs-card-action'
      clipBtn.dataset.hsCardAction = 'clip'
      clipBtn.dataset.hsHotkey = 'c'
      pcSetLabel(clipBtn, 'clip')
      actionsRow.appendChild(clipBtn)
    }
  }

  // Gift a sub — ext-only, twitch-only. Twitch has no API to gift and no link that prefills the
  // recipient, so the honest version is: copy the name, open the channel's own sub page. Hotkey 'g'.
  if (
    platform === 'twitch' &&
    pcGiftChannel() &&
    (username || '').toLowerCase() !== (currentUsername || '').toLowerCase()
  ) {
    const actionsRow = card.querySelector('.hs-card-actions')
    if (actionsRow) {
      const giftBtn = document.createElement('button')
      giftBtn.type = 'button'
      giftBtn.className = 'hs-card-action'
      giftBtn.dataset.hsCardAction = 'gift'
      giftBtn.dataset.hsHotkey = 'g'
      pcSetLabel(giftBtn, 'gift sub')
      actionsRow.appendChild(giftBtn)
    }
  }

  // follow on twitch / follow on kick / subscribe on youtube — plain links to the streamer's own page on each
  // platform they have (follow-links.js); the person follows there themselves, nothing is sent from here
  {
    const actionsRow = card.querySelector('.hs-card-actions')
    if (actionsRow)
      for (const link of followLinksOf(data, activeProfileCard))
        actionsRow.appendChild(followLinkEl(link, 'hs-card-action'))
  }

  // Notes — the ext's own local/chrome.storage system, now with server sync
  // (user-notes.js's hsNoteSyncOnOpen/hsNoteSave/hsNoteDelete): logged in +
  // a real heatsync profile id (kick/yt synth ids have no server row) →
  // server note wins on open, or a local-only note uploads once. The server
  // half no longer does its own GET — activeProfileCard.note is /api/card's
  // `note` part, fetched as part of the same round trip that got `data`
  // (server/routes/card.ts's resolveCardNote is the exact function GET
  // /api/user-notes/:id used to call). PUT still goes straight to
  // /api/user-notes/:id on save (see hsNotePutServer) — nothing to batch
  // there, a note is only ever written on demand. Still not wired to the
  // shared model's `note` field (see the model-building comment above).
  if (!chatterOnly && typeof hsNoteRenderCardSection === 'function') {
    const nsec = hsNoteRenderCardSection(username, platform, pcMakeSection, data.id, activeProfileCard.note)
    if (nsec) card.querySelector('.hs-card-body')?.appendChild(nsec)
  }

  // Hero banner + pronouns — same async progressive-enhancement pattern as
  // the hover tooltip (tooltips.js's applyTooltipBanner/applyTooltipPronouns),
  // retargeted at this card's own root instead of #hs-user-tooltip.
  const idUid = String(data.twitch_user_id || data.twitch_id || '')
  const chain = pickBannerChain(data, platform, username)
  if (chain.length && !chatterOnly) pcApplyBanner(card, chain)
  if (idUid) pcApplyPronouns(card, idUid)

  // Live Twitch followage — already in activeProfileCard.followage (part of
  // the same /api/card response openProfileCard fetched `data` from; no
  // separate request anymore). Only fires an async follow-up when that part
  // came back degraded (Twitch integrity-gated the server's own IP) — the
  // in-page GQL fallback (resolveFollowageRows, tooltips.js), which rides
  // the viewer's own session integrity instead. followageFetchedFor still
  // guards the fallback against refiring on every re-render (follow/mute
  // toggles, hs-channels-changed, etc).
  if (
    (!platform || platform === 'twitch') &&
    activeProfileCard.followageFetchedFor !== username &&
    typeof resolveFollowageRows === 'function'
  ) {
    activeProfileCard.followageFetchedFor = username
    const openedFor = activeProfileCard
    const channelLogin = activeProfileCard.followageChannel
    resolveFollowageRows(username, channelLogin, activeProfileCard.followage, (rows) => {
      if (activeProfileCard !== openedFor) return
      activeProfileCard.followageRows = rows
      renderProfileCardView()
    })
  }

  if (floating) pcPositionFloating(msgsEl)
}

// No-heatsync-profile view — still surfaces the platform identity so the
// card has at least one useful link, and a retry when the failure was
// transient (network blip, not "this person has no account").
function renderProfileCardErrorView(msgsEl, username, data, floating) {
  const wrap = document.createElement('div')
  wrap.className = `hs-card ${floating ? 'hs-card-full' : 'hs-card-panel'} hs-card-empty`
  wrap.setAttribute('role', 'dialog')
  wrap.setAttribute('aria-label', t('content_card_dialog_label', [username]))
  wrap.tabIndex = -1
  if (floating) {
    const closeBtn = hsXButton('hs-pcard-close', t('mc_pcard_close_profile'), closeProfileCard)
    closeBtn.title = t('mc_pcard_close_esc')
    wrap.appendChild(closeBtn)
  } else {
    pcMountDestRow([]) // no ×: the ← back tab closes the panel
  }
  const name = document.createElement('div')
  name.className = 'hs-card-name'
  name.textContent = username
  wrap.appendChild(name)
  if (data.transient) {
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.className = 'hs-card-action'
    retry.textContent = t('mc_pcard_retry')
    retry.addEventListener('click', () => {
      if (!activeProfileCard) return
      openProfileCard(username, activeProfileCard.platform, { anchorEl: activeProfileCard.anchorEl })
    })
    wrap.appendChild(retry)
  }
  // no heatsync profile still means a chatter on a platform: their page there is one press away
  if (!data.transient) {
    const links = followLinksOf(null, activeProfileCard)
    if (links.length) {
      const row = document.createElement('div')
      row.className = 'hs-card-actions'
      for (const link of links) row.appendChild(followLinkEl(link, 'hs-card-action'))
      wrap.appendChild(row)
    }
  }
  msgsEl.appendChild(wrap)
  if (activeProfileCard && !activeProfileCard.focusMoved) {
    activeProfileCard.focusMoved = true
    try {
      wrap.focus({ preventScroll: true })
    } catch {}
  }
}

// ── floating mount: position at the clicked anchor, follow it on scroll/
// resize (rAF-coalesced), close if the anchor leaves the DOM — the same
// contract the site's own pinned card uses (client/events/hover-previews.js
// _positionHoverCard/_followPinnedAnchor), ported since this file already
// has a richer flip/clamp positioner (tooltips.js positionTooltipAtElement,
// same bundle scope) than the site's version.
let _pcAnchorFollowCleanup = null

function pcStopFollowingAnchor() {
  if (_pcAnchorFollowCleanup) {
    _pcAnchorFollowCleanup()
    _pcAnchorFollowCleanup = null
  }
}

function pcFollowAnchor(anchorEl, cardEl) {
  pcStopFollowingAnchor()
  let scheduled = false
  const reposition = () => {
    scheduled = false
    if (!activeProfileCard?.floating || activeProfileCard.anchorEl !== anchorEl) {
      pcStopFollowingAnchor()
      return
    }
    if (!anchorEl.isConnected) {
      closeProfileCard()
      return
    }
    positionTooltipAtElement(cardEl, anchorEl)
  }
  const onScrollOrResize = () => {
    if (scheduled) return
    scheduled = true
    requestAnimationFrame(reposition)
  }
  document.addEventListener('scroll', onScrollOrResize, { capture: true, passive: true })
  window.addEventListener('resize', onScrollOrResize, { passive: true })
  _pcAnchorFollowCleanup = () => {
    document.removeEventListener('scroll', onScrollOrResize, { capture: true })
    window.removeEventListener('resize', onScrollOrResize)
  }
}

// Outside-click dismiss — the floating card's only other close path besides
// ESC/its own close button (the embedded panel needs neither: it fills the
// whole message pane, "outside" doesn't mean anything there).
function pcOutsideClickHandler(e) {
  if (!activeProfileCard?.floating) return
  const mount = document.getElementById('hs-pcard-floating')
  if (mount && !mount.contains(e.target)) closeProfileCard()
}

function pcPositionFloating(mountEl) {
  const anchorEl = activeProfileCard?.anchorEl
  const card = mountEl.querySelector('.hs-card-full') || mountEl.firstElementChild
  if (!anchorEl?.isConnected || !card) {
    closeProfileCard()
    return
  }
  positionTooltipAtElement(card, anchorEl)
  pcFollowAnchor(anchorEl, card)
  if (!_onceGuardsProfileCard.pcOutsideClickWired) {
    _onceGuardsProfileCard.pcOutsideClickWired = true
    cleanup.addEventListener(document, 'mousedown', pcOutsideClickHandler, { capture: true, signal: mcSignal })
  }
}

// Async pronoun application — fetches via SW and drops a chip into the
// identity chip row. Same no-gen-check tradeoff as pcApplyBanner: re-resolves
// the live element off the messages root each call, so a closed/replaced
// card is simply a no-op (querySelector on the new card's own chip row).
async function pcApplyPronouns(card, twitchUserId) {
  const data = await fetchPronouns('twitch', twitchUserId)
  const words = data?.pronouns
  if (!words?.length) return
  const root = document.getElementById('hs-mc-messages')?.querySelector('.hs-card-panel') || card
  const identity = root.querySelector('.hs-card-identity')
  if (!identity || identity.querySelector('.hs-card-pronouns')) return
  const chip = document.createElement('span')
  chip.className = 'hs-card-pronouns'
  chip.textContent = words.join('/').toLowerCase()
  const name = identity.querySelector('.hs-card-name')
  if (name?.nextSibling) identity.insertBefore(chip, name.nextSibling)
  else identity.appendChild(chip)
}

// Async banner application — walks the platform chain and applies the first
// real banner. No-op when the card was closed/re-rendered while in-flight
// (we re-resolve the element off the live messages root each call).
async function pcApplyBanner(card, chain) {
  const banner = await fetchBannerChain(chain)
  if (!banner) return
  const root = document.getElementById('hs-mc-messages')?.querySelector('.hs-card-panel') || card
  const hero = root.querySelector('.hs-card-hero')
  if (!hero) return
  const heroImg = hero.querySelector('.hs-card-hero-img')
  if (!heroImg) return
  // safeUrl gates protocol (http/https only); escape quote+backslash so a
  // crafted banner URL (kick/yt-sourced) can't break out of url("…") and
  // inject CSS.
  const safe = safeUrl(banner.bannerUrl || banner.offlineUrl)
  if (safe) {
    // card.css's .hs-card-hero starts at height:0 — it only expands once
    // .hs-card-hero-loaded lands, and only on a REAL <img> onload (not just
    // a resolved URL), same as the site's own profile-renderer.js
    // applyBannersIn. Skipping the preload would mean the hero never shows.
    const probe = new Image()
    probe.onload = () => {
      if (!hero.isConnected) return
      // onload fires for a 200 with an empty/0x0 body too (a dead mirror
      // link, a moderated placeholder) — that painted a solid black 48px
      // band with nothing in it. Same fix as the site's applyBannersIn.
      if (!(probe.naturalWidth > 0 && probe.naturalHeight > 0)) return
      heroImg.style.backgroundImage = `url("${safe.replace(/\\/g, '%5C').replace(/"/g, '%22')}")`
      hero.classList.add('hs-card-hero-loaded')
      // plain class on the parent: a :has(> .hs-card-hero-loaded) rule restyled the whole page on every DOM insertion
      hero.parentElement?.classList.add('hs-card-has-hero')
    }
    probe.referrerPolicy = 'no-referrer'
    probe.src = safe
  }
  // Fill avatar from banner fetch's profile_pic when the card landed on the
  // anon placeholder (no heatsync profile pic). Kick API returns profile_pic
  // alongside the banner so unregistered kick chatters get a real face.
  if (banner.profileUrl) {
    const avatar = root.querySelector('.hs-card-avatar')
    // safeUrl-gate like every other avatar path (tooltips.js/social.js/main.js):
    // profileUrl is Kick v2 profile_pic / YT og:image, neither URL-validated by
    // the BG, so a javascript:/data: value must not reach img.src. On reject,
    // leave the anon placeholder rather than blank it.
    const safeAv = safeUrl(banner.profileUrl)
    if (avatar && safeAv && (avatar.src || '').includes('anon.webp')) {
      avatar.src = safeAv
    }
  }
  // Same CSSOM-at-mount discipline as data-color/data-accent — see
  // hsExtApplyAccent (tooltips.js, shared bundle scope).
  if (banner.accent) hsExtApplyAccent(root, banner.accent)
}

async function pcToggleMute(username) {
  username = username.toLowerCase()
  const platform = activeProfileCard?.platform
  // A youtube mute is the channel id's, not the display name's, once the card knows it.
  const ytId = pcYtChannelId(platform, activeProfileCard?.data)
  // Namespaced keys (async: includes heatsync-profile linked identities) prevent
  // twitch:alice / kick:alice collisions while still covering linked accounts.
  const aliasKeys = ytId
    ? [userKey(ytId, 'youtube')]
    : typeof expandUserAliasKeys === 'function'
      ? await expandUserAliasKeys(username, platform)
      : typeof getUserAliasKeys === 'function'
        ? getUserAliasKeys(username, platform)
        : [username]
  const wasMuted = typeof isUserMuted === 'function' ? isUserMuted(username, platform, ytId) : mutedUsers.has(username)
  if (wasMuted) {
    // Unmute clears the name forms too: a mute made before the channel id was known.
    const nameKeys = ytId && typeof getUserAliasKeys === 'function' ? getUserAliasKeys(username, platform) : []
    for (const k of [...aliasKeys, ...nameKeys]) mutedUsers.delete(k)
    // Also clear legacy forms: bare (pre-namespace), yt: (pre-canonPlatform,
    // still matched by enforcement), heatsync: — so unmute always lands.
    const _bare = String(username || '')
      .toLowerCase()
      .replace(/^@/, '')
    const _legacy = _bare ? [_bare, `yt:${_bare}`, `heatsync:${_bare}`] : []
    for (const k of _legacy) mutedUsers.delete(k)
    for (const k of [...aliasKeys, ...nameKeys, ..._legacy]) safeSendMessage({ type: 'unmute_user', username: k })
  } else {
    for (const k of aliasKeys) mutedUsers.add(k)
    const exp = Date.now() + 86400000
    for (const k of aliasKeys) safeSendMessage({ type: 'mute_user', username: k, expiresAt: exp })
  }
  renderProfileCardView()
}

// Heatsync follow/unfollow — POST/DELETE /api/follow/{userId}. Server returns
// 400 'Already following' / 'Not following' for no-op state which we treat as
// idempotent success. After success, ping background to refresh followedUsers
// so the new follow shows up in live notifications + badge immediately.
// Mutate every _profileCache entry for this user so subsequent reads (ctx
// menu's hsRelPeek, tooltip rehover, profile card reopen) see fresh state.
// Without this, after pcToggleFollow the cached profile keeps the pre-toggle
// youFollow and the next right-click still says "follow".
// Best-effort lookup of whatever profile data we already have cached for a
// username — the open card's data, or a prior hover/ctx-menu resolveIdentity
// hit sharing _profileCache. Used only to decide whether a cross-platform
// follow-propagation skip is "expected" (BUG 2) — never trust this for
// anything privacy-sensitive, it's a UX heuristic, not a source of truth.
function _pcKnownCrossLinks(username) {
  const u = String(username || '').toLowerCase()
  // the open card only when it is this person: a menu follow on someone else must not read its links
  if (
    activeProfileCard?.data &&
    !activeProfileCard.data.error &&
    (!u || String(activeProfileCard.username || '').toLowerCase() === u)
  )
    return activeProfileCard.data
  if (!u) return {}
  // _cardCache (tooltips.js — POST /api/card, what a hover/card-open reads
  // now) first, _profileCache (the older, still-live cache other surfaces
  // like resolveIdentity/the /user command use) as a fallback — either one
  // may hold the only cached copy of this identity's profile.
  if (typeof _cardCache !== 'undefined') {
    for (const [k, v] of _cardCache) {
      if (k.endsWith(`:${u}`)) return v?.payload?.profile || {}
    }
  }
  if (typeof _profileCache !== 'undefined') {
    for (const [k, v] of _profileCache) {
      if (k.endsWith(`:${u}`)) return v?.profile || {}
    }
  }
  return {}
}

function _patchProfileCacheRel(username, patch) {
  const u = String(username).toLowerCase()
  if (typeof _cardCache !== 'undefined') {
    for (const [k, v] of _cardCache) {
      if (!k.endsWith(`:${u}`)) continue
      const prof = v?.payload?.profile
      if (!prof) continue
      prof.relationship = { ...(prof.relationship || {}), ...patch }
    }
  }
  if (typeof _profileCache !== 'undefined') {
    for (const [k, v] of _profileCache) {
      if (!k.endsWith(`:${u}`)) continue
      const prof = v?.profile
      if (!prof) continue
      prof.relationship = { ...(prof.relationship || {}), ...patch }
    }
  }
}

/** `?kickUsername=<name>` for a kick_<id> account, else ''. The server cannot turn a kick id into
 *  a profile by itself (app-token API limit), so a follow or a block of a kick chatter who never
 *  signed up needs the name from the row; the server checks the pair. */
function pcKickNameHint(profileId, username) {
  return username && /^kick_\d+$/.test(String(profileId)) ? `?kickUsername=${encodeURIComponent(username)}` : ''
}

/** following on heatsync OR already following on twitch (a live check the card carries): one answer for
 *  every label and toggle, so a click on an already-followed person unfollows instead of doubling up */
function pcRelFollowing(rel) {
  return !!(rel && (rel.youFollow || rel.isFollowing || rel.followsOnTwitch))
}

/** is this person already followed, as far as what we hold says: the heatsync row, the card's live twitch
 *  check, or the device list when signed out. No network: it reads caches only. */
function hsFollowingPeek(username, platform) {
  if (pcRelFollowing(hsRelPeek(username, platform)?.relationship)) return true
  if (typeof _cardCache === 'undefined') return false
  const u = String(username).toLowerCase()
  const hit = _cardCache.get(`${platform || 'twitch'}:${u}`)
  return pcRelFollowing(hit?.payload?.profile?.relationship)
}

/** 'twitch' or 'kick' when the composer's tab is exactly one of them, else null (both, or no single room) */
function followRoomPlatform() {
  const ps = currentTabPlatforms()
  return ps && ps.size === 1 ? [...ps][0] : null
}

/** the twitch / kick side of a person we already know, for a follow that no server answer described
 *  (signed out, or an unfollow of someone only twitch had). Twitch gets a login, the id is looked up later. */
function pcCrossTarget(username, platform) {
  const lc = String(username || '').toLowerCase()
  const known = _pcKnownCrossLinks(lc)
  const tgt = {}
  const twId = known.twitch_user_id || known.twitch_id
  const twName = platform === 'twitch' ? lc : known.twitch_username || known._linked_twitch_username
  if (twId) tgt.twitch_id = String(twId)
  if (twName) tgt.twitch_username = String(twName).toLowerCase()
  const kick = platform === 'kick' ? lc : known.kick_username
  if (kick) tgt.kick_username = String(kick).toLowerCase()
  return tgt
}

async function pcToggleFollow(profileId, username, currentlyFollowing) {
  const card = activeProfileCard // the answer is for this card: another one may be open by then
  if (!profileId) {
    if (typeof showToast === 'function') showToast(t('mc_profile_not_registered'), 'error')
    return
  }
  const targetFollowing = !currentlyFollowing
  const method = targetFollowing ? 'POST' : 'DELETE'
  // Optimistic UI
  if (activeProfileCard?.data) {
    activeProfileCard.data.relationship = { ...(activeProfileCard.data.relationship || {}), youFollow: targetFollowing }
    renderProfileCardView()
  }
  _patchProfileCacheRel(username, { youFollow: targetFollowing, isFollowing: targetFollowing })
  // no account: the follow is kept on this device, nothing is sent
  if (hsLocalFollowMode()) {
    const r = await hsLocalFollowSet(profileId, username, targetFollowing)
    if (r !== 'ok') {
      if (activeProfileCard === card && card?.data?.relationship) {
        activeProfileCard.data.relationship.youFollow = currentlyFollowing
        renderProfileCardView()
      }
      _patchProfileCacheRel(username, { youFollow: currentlyFollowing, isFollowing: currentlyFollowing })
      if (typeof showToast === 'function')
        showToast(
          r === 'full' ? t('mc_local_follow_full') : t('mc_profile_follow_failed', [t('mc_common_unknown')]),
          'error',
        )
      return
    }
    if (typeof showToast === 'function')
      showToast(t(targetFollowing ? 'mc_profile_following' : 'mc_profile_unfollowed', [username]), 'success')
    // the browser still has its twitch / kick login: follow there too (the device list is the heatsync side)
    if (typeof propagateFollow === 'function') {
      propagateFollow(targetFollowing, pcCrossTarget(username, card?.platform), { resolveTwitchId: true }).catch(
        () => {},
      )
    }
    return
  }
  try {
    const hint = method === 'POST' ? pcKickNameHint(profileId, username) : ''
    const resp = await apiFetch(`/api/follow/${encodeURIComponent(profileId)}${hint}`, { method, auth: true })
    if (!resp?.ok) {
      const msg = String(resp?.error || '').toLowerCase()
      if (!msg.includes('already following') && !msg.includes('not following')) {
        // Real failure — revert optimistic state
        if (activeProfileCard === card && card?.data?.relationship) {
          activeProfileCard.data.relationship.youFollow = currentlyFollowing
          renderProfileCardView()
        }
        _patchProfileCacheRel(username, { youFollow: currentlyFollowing, isFollowing: currentlyFollowing })
        if (hsNeedsAccount(resp)) return
        if (typeof showToast === 'function')
          showToast(t('mc_profile_follow_failed', [resp?.error || t('mc_common_unknown')]), 'error')
        return
      }
    }
    if (typeof showToast === 'function')
      showToast(t(targetFollowing ? 'mc_profile_following' : 'mc_profile_unfollowed', [username]), 'success')
    // Tell background to refetch followedUsers — pollFollowedLive runs after,
    // so live notifications + badge include the new follow within ~60s.
    safeSendMessage({ type: 'refresh_followed_users' })
    // Cross-platform propagation — server returns target.{twitch_id, kick_username}
    // on success. Fire and forget; failures queue locally for next platform tab.
    let tgt = resp?.data?.target || resp?.target || null
    let viaCard = false
    // an unfollow of someone only twitch had: heatsync had no row to answer with, the card knows who they are
    if (!tgt && !targetFollowing && resp?.ok === false) {
      tgt = pcCrossTarget(username, card?.platform)
      viaCard = true
    }
    if (tgt && typeof propagateFollow === 'function') {
      propagateFollow(targetFollowing, tgt, viaCard ? { resolveTwitchId: true } : undefined)
        .then((res) => {
          // BUG 2 — the server redacts a private cross-platform linkage by
          // simply omitting it from `tgt`, so propagateFollow's skip is
          // silent by design (privacy decision: keep the redaction). But
          // when WE already know (client-side, pre-follow) this chatter has
          // an account on another platform — a plain profile field, or
          // Kick's public-API cross-link — and propagation still skipped,
          // that's a real sync gap the user should hear about. Only on a
          // fresh follow, never unfollow; never for a plain same-platform
          // follow (the platform just followed is excluded from "expected").
          if (!targetFollowing || !res || typeof showToast !== 'function') return
          const known = _pcKnownCrossLinks(username)
          const contextPlat = activeProfileCard?.platform
          const expectTwitch = contextPlat !== 'twitch' && !!(known.twitch_username || known._linked_twitch_username)
          const expectKick = contextPlat !== 'kick' && !!known.kick_username
          const skippedPrivate =
            (expectTwitch && res.twitch?.skipped === 'no twitch id') ||
            (expectKick && res.kick?.skipped === 'no kick username')
          if (skippedPrivate) showToast(t('mc_profile_cross_sync_unavailable'), 'info')
        })
        .catch(() => {})
    }
  } catch (e) {
    if (activeProfileCard === card && card?.data?.relationship) {
      activeProfileCard.data.relationship.youFollow = currentlyFollowing
      renderProfileCardView()
    }
    _patchProfileCacheRel(username, { youFollow: currentlyFollowing, isFollowing: currentlyFollowing })
    if (typeof showToast === 'function')
      showToast(t('mc_profile_follow_failed', [e?.message || t('mc_common_unknown')]), 'error')
  }
}

// Heatsync block/unblock — POST/DELETE /api/user/block/{userId}. Server's
// idempotent error responses ('User already blocked' / no record) are treated
// as success. After block, profile auto-unfollows server-side, so we mirror
// that in the relationship object.
// One entry of the blocked list in settings, unblocked: the account's block when the name is a heatsync profile (the
// server's answer comes first), else this browser's own. The entry leaves the list either way, a legacy bare one too.
async function unblockListed(key) {
  const [plat, name] = key.includes(':') ? key.split(':') : [null, key]
  const platform = plat === 'yt' ? 'youtube' : plat
  const p = typeof resolveIdentity === 'function' ? (await resolveIdentity(name, { platform }))?.profile : null
  const id = p?.id || p?.userId
  if (id) await pcToggleBlock(id, name, true, platform)
  else showToast(t('mc_input_unblocked', [name]), 'success')
  blockedUsers.delete(key)
  blockedUsers.delete(name)
  safeSendMessage({ type: 'unblock_user', username: key })
  renderMessages(currentTab, { bypassScrollPause: true })
}

async function pcToggleBlock(profileId, username, currentlyBlocked, platform = activeProfileCard?.platform) {
  const card = activeProfileCard // the answer is for this card: another one may be open by then
  if (!profileId) {
    if (typeof showToast === 'function') showToast(t('mc_profile_not_registered'), 'error')
    return
  }
  const targetBlocked = !currentlyBlocked
  // Optimistic UI
  if (activeProfileCard?.data) {
    const rel = { ...(activeProfileCard.data.relationship || {}) }
    rel.youBlock = targetBlocked
    rel.isBlocked = targetBlocked
    if (targetBlocked) {
      // Server auto-unfollows on block — mirror locally
      rel.youFollow = false
      rel.isFollowing = false
    }
    activeProfileCard.data.relationship = rel
    renderProfileCardView()
  }
  _patchProfileCacheRel(
    username,
    targetBlocked
      ? { youBlock: true, isBlocked: true, youFollow: false, isFollowing: false }
      : { youBlock: false, isBlocked: false },
  )
  try {
    const path = `/api/user/block/${encodeURIComponent(profileId)}`
    // signed out: nothing is sent, the block stays in this browser (a mute works the same way)
    const resp = hsLocalFollowMode()
      ? { status: 401 }
      : targetBlocked
        ? await apiFetch(path + pcKickNameHint(profileId, username), { method: 'POST', auth: true, body: {} })
        : await apiFetch(`${path}?sync_twitch=0`, { method: 'DELETE', auth: true })
    if (resp?.status === 401 && typeof _toggleMcBlock === 'function') {
      // no account, so no account block either way; the card is drawn once the
      // block set has changed, which is where its block word now comes from
      if (activeProfileCard === card && card?.data?.relationship) {
        activeProfileCard.data.relationship.youBlock = false
        activeProfileCard.data.relationship.isBlocked = false
      }
      _patchProfileCacheRel(username, { youBlock: false, isBlocked: false })
      await _toggleMcBlock(username, platform)
      renderProfileCardView()
      return
    }
    if (!resp?.ok) {
      const msg = String(resp?.error || '').toLowerCase()
      if (!msg.includes('already blocked') && !msg.includes('not blocked')) {
        // Real failure — revert optimistic state
        if (activeProfileCard === card && card?.data?.relationship) {
          activeProfileCard.data.relationship.youBlock = currentlyBlocked
          activeProfileCard.data.relationship.isBlocked = currentlyBlocked
          renderProfileCardView()
        }
        _patchProfileCacheRel(username, { youBlock: currentlyBlocked, isBlocked: currentlyBlocked })
        if (typeof showToast === 'function')
          showToast(t('mc_profile_block_failed', [resp?.error || t('mc_common_unknown')]), 'error')
        return
      }
    }
    if (typeof showToast === 'function')
      showToast(t(targetBlocked ? 'mc_profile_blocked' : 'mc_profile_unblocked', [username]), 'success')
    // Hide/restore the user's live messages immediately. block_user → bg →
    // user_blocked broadcast → main.js updates blockedUsers + re-renders. Mirrors
    // the chat right-click path; without it a profile-card block only took
    // effect on next reload. Fans out across linked twitch/kick aliases.
    try {
      // Use namespaced keys so block_user/unblock_user messages carry platform scope,
      // preventing twitch:alice from hiding an unrelated kick:alice.
      const aliasKeys =
        typeof expandUserAliasKeys === 'function'
          ? await expandUserAliasKeys(String(username).toLowerCase(), platform)
          : typeof getUserAliasKeys === 'function'
            ? getUserAliasKeys(String(username).toLowerCase(), platform)
            : [String(username).toLowerCase()]
      const blockMsg = targetBlocked ? 'block_user' : 'unblock_user'
      for (const k of aliasKeys) safeSendMessage({ type: blockMsg, username: k })
    } catch (_) {
      /* best-effort live hide */
    }
    // Block side-effects unfollow on server — re-fetch followedUsers in background
    safeSendMessage({ type: 'refresh_followed_users' })
    // Block always implies platform-unfollow (server auto-unfollowed heatsync).
    // Mirror on twitch/kick so the relationship stays consistent across surfaces.
    // No corresponding "block on twitch/kick" — those are separate user actions
    // intentionally not auto-propagated (block is a user-level decision).
    if (targetBlocked) {
      const tgt = resp?.data?.target || resp?.target || null
      if (tgt && typeof propagateFollow === 'function') {
        propagateFollow(false, tgt).catch(() => {})
      }
    }
  } catch (e) {
    if (activeProfileCard === card && card?.data?.relationship) {
      activeProfileCard.data.relationship.youBlock = currentlyBlocked
      activeProfileCard.data.relationship.isBlocked = currentlyBlocked
      renderProfileCardView()
    }
    _patchProfileCacheRel(username, { youBlock: currentlyBlocked, isBlocked: currentlyBlocked })
    if (typeof showToast === 'function')
      showToast(t('mc_profile_block_failed', [e?.message || t('mc_common_unknown')]), 'error')
  }
}

function pcDoWhisper(username, platform) {
  closeProfileCard()
  // _openWhisperFor handles platform-aware twitch-handle resolution + tab switch + prefill.
  cleanup.setTimeout(() => _openWhisperFor(username, platform), 50)
}

function setupProfileCardHandlers() {
  if (_onceGuardsProfileCard.profileCardSetup) return
  _onceGuardsProfileCard.profileCardSetup = true

  // Primary path — pcard-early.js (document_start) intercepts the click before
  // Twitch/Kick can react and dispatches this event.
  cleanup.addEventListener(
    document,
    'hs-pcard-open',
    (e) => {
      // anchorEl: content.js's thin router passes the clicked native-page
      // element for the floating-mount case (see pcResolveMount); overlay
      // names (pcard-early.js) never need it — #hs-mc-messages always exists
      // there, so pcResolveMount ignores it.
      const { username, platform, anchorEl } = e.detail || {}
      if (username) openProfileCard(username, platform || null, { anchorEl })
    },
    { signal: mcSignal },
  )

  // Channel list changed (right-click remove, add via pill, server sync, etc.) —
  // re-render the open card so the [+] action reflects the new in-channels state.
  cleanup.addEventListener(
    document,
    'hs-channels-changed',
    () => {
      if (activeProfileCard) renderProfileCardView()
    },
    { signal: mcSignal },
  )

  // Username click → open card. Capture phase so we beat Twitch/Kick native user-card handlers.
  // Allow ctrl/meta/shift/middle/alt to fall through to the <a target="_blank"> default nav.
  cleanup.addEventListener(
    document,
    'click',
    (e) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      const userEl = e.target.closest('.hs-mc-user')
      if (!userEl) return
      if (e.target.closest('[data-pcard-pill]')) return
      // Composer mention chips (#hs-mc-input) are editable text, not an author
      // reference — clicking one places the caret to edit, never opens a card.
      if (userEl.closest('#hs-mc-input')) return
      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation()
      const username = (userEl.dataset.username || userEl.textContent.replace(/^@/, '')).trim()
      const platform = userEl.dataset.platform || null
      openProfileCard(username, platform)
    },
    { capture: true, signal: mcSignal },
  )

  // Twitch attaches mousedown handlers too — block those at capture so the native card never opens
  cleanup.addEventListener(
    document,
    'mousedown',
    (e) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      const userEl = e.target.closest('.hs-mc-user')
      if (!userEl) return
      if (e.target.closest('[data-pcard-pill]')) return
      // Composer mention chips are editable — don't swallow their mousedown, or
      // the caret can't land in the input to edit the @mention you're typing.
      if (userEl.closest('#hs-mc-input')) return
      e.stopPropagation()
      e.stopImmediatePropagation()
    },
    { capture: true, signal: mcSignal },
  )

  // Action/mod button clicks — delegated, since card-render.js's output is
  // inert escaped HTML (data-hs-card-action / data-hs-card-mod-* attributes,
  // no listeners of its own). pcHandleCardAction/pcHandleModAction (above)
  // read the attributes and dispatch to the same fetch/toggle functions the
  // old per-button addEventListener calls used.
  cleanup.addEventListener(
    document,
    'click',
    (e) => {
      if (!activeProfileCard) return
      const modBtn = e.target.closest('.hs-card-mod-btn')
      if (modBtn) {
        e.preventDefault()
        e.stopPropagation()
        pcHandleModAction(modBtn)
        return
      }
      // .hs-card-close (card-render.js closeButtonHtml, 'full' variant only)
      // isn't a `.hs-card-action` — same data-hs-card-action attribute
      // contract, separate class, so it needs its own branch here.
      const actionBtn = e.target.closest('.hs-card-action, .hs-card-close')
      if (actionBtn?.dataset.hsCardAction) {
        e.preventDefault()
        e.stopPropagation()
        pcHandleCardAction(actionBtn.dataset.hsCardAction, actionBtn)
      }
    },
    { signal: mcSignal },
  )

  // ESC closes the card; the card's own keys (underlined in its labels) press its buttons.
  // Capture + stopImmediatePropagation: the page (twitch's f/m/k/t player keys, youtube's) must
  // not also act on a letter the card took.
  cleanup.addEventListener(document, 'keydown', pcOnCardKey, { capture: true }, 'mc-pcard-keys')
}

// The card names its keys (shared model -> data-hs-hotkey beside the underline) and hsCardHotkeyTarget
// finds the cell; this is only the guard and the click. No second keymap lives here: a letter works
// exactly when the card shows it underlined.
function pcOnCardKey(e) {
  if (!activeProfileCard) return
  if (e.key === 'Escape') {
    e.preventDefault()
    closeProfileCard()
    return
  }
  const el = e.target
  const inEditable =
    el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || el?.tagName === 'SELECT' || el?.isContentEditable
  // typing, a chord (ctrl+f, ctrl+c), IME composition, a key someone already took, or a confirm panel
  // over the card: not a card key
  if (e.defaultPrevented || inEditable || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || hsPanePanelOpen())
    return
  const btn = hsCardHotkeyTarget(activeProfileCard.cardEl, e.key)
  if (!btn) return
  e.preventDefault()
  e.stopImmediatePropagation()
  ownKeyup(e) // youtube acts on some keys at keyup (overlay-keys.js)
  if (!e.repeat) btn.click() // a held key is one press, not a follow/unfollow flicker
}

// Repaint a card button's label (a localized toggle word, a progress word) with ITS key underlined
// wherever the word has the letter. A word without it prints plain, and the key rests until the
// underline is back: hsCardHotkeyTarget only answers for a cell that shows its letter.
function pcSetLabel(btn, text) {
  btn.innerHTML = hk(text, btn.dataset.hsHotkey, escapeHtml)
}

// Dispatches a click on a .hs-card-action button (data-hs-card-action) to
// the same fetch/toggle functions the old per-button addEventListener calls
// used — the delegated click handler above is the one call site.
function pcHandleCardAction(actionKey, btn) {
  if (!activeProfileCard) return
  const { username, data, platform } = activeProfileCard
  const rel = data?.relationship || {}
  const profileId = data?.id || data?.userId || null
  switch (actionKey) {
    case 'close':
      closeProfileCard()
      break
    case 'follow':
      pcToggleFollow(profileId, username, pcRelFollowing(rel))
      break
    case 'whisper':
      pcDoWhisper(username, platform)
      break
    case 'dm':
      pcDoDm(username, platform)
      break
    case 'mention':
      pcMention(data?.display_name || username)
      break
    case 'mute':
      pcToggleMute(username)
      break
    case 'block':
      pcToggleBlock(profileId, username, pcIsBlocked(rel, username, platform))
      break
    case 'addchannel':
      pcAddAsChannel(username)
      break
    case 'clip':
      pcDoClip(username, platform, btn)
      break
    case 'gift':
      pcDoGift(username)
      break
  }
}

function pcMention(name) {
  closeProfileCard()
  // Mentioning someone means chatting to them — move to a tab that reaches a
  // real chat first (the social tabs refuse a bare send).
  if (!tabSendsToChat(currentTab)) switchTab(liveTarget())
  cleanup.setTimeout(() => {
    showInputBar()
    const input = document.getElementById('hs-mc-input')
    if (!input) return
    const tag = `@${name} `
    if (input.tagName === 'INPUT') {
      const cur = input.value || ''
      const sep = cur && !cur.endsWith(' ') ? ' ' : ''
      input.value = cur + sep + tag
      input.focus()
      input.setSelectionRange(input.value.length, input.value.length)
    } else {
      const cur = input.textContent || ''
      const sep = cur && !cur.endsWith(' ') ? ' ' : ''
      input.textContent = cur + sep + tag
      input.focus()
      cursorToEnd(input)
    }
  }, 60)
}

function pcDoDm(username, platform) {
  closeProfileCard()
  // _openDmFor handles platform-aware heatsync-handle resolution + tab switch + prefill.
  cleanup.setTimeout(() => _openDmFor(username, platform), 50)
}

// Clip — ext-only, twitch-only, only shown while the card subject is live
// (see renderProfileCardView). Two-click UX ported from the old content.js
// card: first click creates the clip + copies its share URL, second click
// (state kept on the button's own dataset, since this dispatches fresh each
// time rather than closing over a persistent var) opens the editor.
// Channel = whatever the overlay is currently scoped to (same context
// followage uses), falling back to the card subject's own login.
// The twitch channel a gift would go to: the one you are chatting in. Empty when there is none (a kick
// or youtube page, a channel tab with no twitch side), and then the button is not offered at all.
function pcGiftChannel() {
  if (currentTab === 'live')
    return hostPlatform === 'twitch' && typeof getLiveChannel === 'function' ? getLiveChannel() || '' : ''
  return config.channels.find((c) => c.id === currentTab)?.twitch || ''
}

// Twitch cannot be told who to gift, so hand over the name and open the page that does the gifting.
async function pcDoGift(username) {
  const ch = pcGiftChannel()
  if (!ch || !username) return
  if (await window.HS.copyText(username)) showToast(t('mc_card_gift_copied', [username]), 'success')
  else showToast(t('mc_card_gift_copy_failed', [username]), 'error')
  window.open(`https://www.twitch.tv/subs/${encodeURIComponent(ch)}`, '_blank', 'noopener')
}

async function pcDoClip(username, platform, btn) {
  if (platform !== 'twitch' || !btn) return
  if (btn.dataset.editUrl) {
    window.open(safeUrl(btn.dataset.editUrl), '_blank', 'noopener')
    return
  }
  if (btn.disabled || hsSignedOutGate()) return
  const channelLogin =
    (typeof getTooltipChannelContext === 'function' ? getTooltipChannelContext(platform) : null) || username
  btn.disabled = true
  pcSetLabel(btn, t('content_card_clipping'))
  try {
    const resp = await apiFetch('/api/twitch/clip', { method: 'POST', auth: true, body: { channel: channelLogin } })
    if (hsNeedsAccount(resp)) {
      pcSetLabel(btn, 'clip')
      btn.disabled = false
      return
    }
    if (!resp?.ok) throw new Error(resp?.error || t('mc_common_unknown'))
    const editUrl = resp.data?.edit_url || resp.data?.editUrl || null
    const clipUrl = resp.data?.clip_url || resp.data?.clipUrl || null
    if (editUrl) btn.dataset.editUrl = editUrl
    const copied = clipUrl ? await window.HS.copyText(clipUrl) : false
    pcSetLabel(btn, copied ? t('mc_pcard_url_copied') : editUrl || clipUrl ? t('mc_pcard_clip_created') : 'clip')
    if (clipUrl && !copied && typeof showToast === 'function') showToast(t('common_clipboard_blocked'), 'error')
    btn.disabled = false
  } catch (err) {
    pcSetLabel(btn, 'clip')
    btn.disabled = false
    if (typeof showToast === 'function')
      showToast(t('mc_pcard_clip_failed', [err?.message || t('mc_pcard_error')]), 'error')
  }
}

async function pcAddAsChannel(username) {
  if (!config?.channels) return
  const id = username.toLowerCase()
  const exists = config.channels.some((c) => {
    const cid = c.id?.toLowerCase()
    return cid === id
  })
  if (exists) {
    closeProfileCard()
    switchTab(id)
    return
  }

  // Use cached profile on the active card if present (avoids round-trip).
  // Otherwise resolve via /api/profile so we populate ALL linked platforms.
  let res = null
  if (activeProfileCard?.data && !activeProfileCard.data.error) {
    res = shapeIdentity(activeProfileCard.data)
  } else if (typeof resolveIdentity === 'function') {
    const plat = activeProfileCard?.platform
    res = await resolveIdentity(username, plat ? { platform: plat } : {})
  }

  // Fallback when no heatsync profile: assume the typed name is twitch (consistent
  // with prior behaviour when adding e.g. a Twitch-only channel from chat).
  // EXCEPT from a youtube card: a yt author name is not a twitch login — same
  // explicit-only rule as resolveLiveCandidateToTab (yt and twitch names
  // differ; the guess joins/sends to a stranger's channel).
  const fromYt = activeProfileCard?.platform === 'youtube'
  const id2 = res?.identity?.heatsync?.toLowerCase() || id
  const channel = {
    id: id2,
    twitch: (res?.identity?.twitch || (fromYt ? '' : username)).toLowerCase(),
    kick: (res?.identity?.kick || '').toLowerCase(),
    youtube: typeof identityYtLiveUrl === 'function' ? identityYtLiveUrl(res) : '',
  }
  if (!channel.twitch && !channel.kick && !channel.youtube) {
    // yt card with no heatsync linkage — nothing safe to bind. Fail loud,
    // never push a dead tab or guess a twitch channel.
    if (typeof showToast === 'function') showToast(t('mc_profile_no_linked_channels', [username]), 'error')
    closeProfileCard()
    return
  }

  config.channels.push(channel)
  saveConfig()
  if (typeof updateTabBar === 'function') updateTabBar()
  if (channel.twitch) {
    irc?.join(channel.twitch)
    joinExtraChannel('twitch', channel.twitch)
  }
  if (channel.kick) kickChat?.join(channel.kick)
  if (channel.youtube) {
    youtubeLinks.set(channel.id, { url: channel.youtube, videoId: '', channelName: '' })
    // Arm the watchdog — it reads ytChanLastSeen/ytSubscribedUrls, so a sub
    // added without them is never re-subscribed when the stream goes silent.
    ytSubscribedUrls.set(channel.id, channel.youtube)
    ytChanLastSeen.set(channel.id, Date.now())
    ytSubscribe(channel.id, channel.youtube)
  }
  closeProfileCard()
  switchTab(channel.id)
}
