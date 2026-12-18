// mod-toolbar + mod-action dispatch — split out of main.js (2026-07-04).
// Hover toolbar UI and the unified ban/timeout/unban/delete dispatch backbone
// shared by every mod-action surface (toolbar/slash/ctx/card).

// =====================================================================
// MOD TOOLBAR — singleton element moved row→row on hover. Mirrors the
// heatsync.org website spec (mod-toolbar.js + mod-toolbar.css).
// Twitch only — GQL APIs already in twitch-api.js. No re-build on hover;
// only the per-row gate runs to show/hide individual buttons.
// =====================================================================
const MOD_BUTTON_CATALOG = {
  delete_message: {
    label: 'x',
    titleKey: 'mc_mtb_t_delete',
    action: 'delete',
    durationSec: null,
    needsMsgId: true,
  },
  timeout_1m: {
    label: '1m',
    titleKey: 'mc_mtb_t_to_1m',
    action: 'timeout',
    durationSec: 60,
    needsMsgId: false,
  },
  timeout_10m: {
    label: '10m',
    titleKey: 'mc_mtb_t_to_10m',
    action: 'timeout',
    durationSec: 600,
    needsMsgId: false,
  },
  timeout_1h: {
    label: '1h',
    titleKey: 'mc_mtb_t_to_1h',
    action: 'timeout',
    durationSec: 3600,
    needsMsgId: false,
  },
  timeout_24h: {
    label: '24h',
    titleKey: 'mc_mtb_t_to_24h',
    action: 'timeout',
    durationSec: 86400,
    needsMsgId: false,
  },
  timeout_7d: {
    label: '7d',
    titleKey: 'mc_mtb_t_to_7d',
    action: 'timeout',
    durationSec: 604800,
    needsMsgId: false,
  },
  purge: {
    labelKey: 'mc_mtb_l_purge', // the button's face: a plain word, translated
    titleKey: 'mc_mtb_t_purge',
    action: 'timeout',
    durationSec: 1,
    needsMsgId: false,
    notKick: true, // kick's shortest timeout is a minute: a "purge" there would mute for 60s
    notYt: true, // youtube's timeout is one fixed length, not a 1s clear
  },
  ban: { label: '⊘', titleKey: 'mc_mtb_t_ban', action: 'ban', durationSec: null, needsMsgId: false },
  unban: { label: '✓', titleKey: 'mc_mtb_t_unban', action: 'unban', durationSec: null, needsMsgId: false },
  // opens the channel's blocked-terms panel; twitch rows only (kick has no such list)
  blocked_terms: {
    labelKey: 'mc_mtb_l_bt',
    titleKey: 'mc_mtb_t_bt',
    action: 'blocked_terms',
    durationSec: null,
    needsMsgId: false,
    twitchOnly: true,
  },
  // opens the channel's mod tools panel (shield, unban requests, automod, chatters)
  mod_tools: {
    labelKey: 'mc_mtb_l_mt',
    titleKey: 'mc_mtb_t_mt',
    action: 'mod_tools',
    durationSec: null,
    needsMsgId: false,
    twitchOnly: true,
  },
}
// Hover toolbar is fully opt-in: NO buttons default-on. Even the X
// (delete-this-message) is hidden until the user enables it in settings →
// mod toolbar. Timeouts/bans live on the profile-card mod row instead —
// left-click username surfaces the full set at the top of the card.
const DEFAULT_MOD_BUTTONS = []
let modToolbarButtons = [...DEFAULT_MOD_BUTTONS]

// ...but a new mod who never opened the settings saw no toolbar at all and had no
// way to know it existed. So the FIRST time this viewer is confirmed a moderator,
// and only if the buttons were never customised, they get a small starter set and
// are told where to change it. "Never customised" = the storage key is absent:
// every edit (including clearing the list) writes it, so an edit is never undone,
// and a seed writes it too, so it only ever happens once.
const STARTER_MOD_BUTTONS = ['delete_message', 'timeout_10m', 'ban']
const MOD_BUTTONS_KEY = 'hs_mod_toolbar_buttons'
const MOD_SEED_RETRY_MS = 1500
const MOD_SEED_RETRIES = 20
let _modSeedState = '' // '' = not yet | 'running' | 'done'
function modSeedStarterButtons(tries = 0) {
  if (_modSeedState) return
  // Settings still loading: a write now would be overwritten by the hydration
  // (it read storage before this landed). Ask again once it has finished.
  if (typeof _settingsHydrated !== 'undefined' && !_settingsHydrated) {
    if (tries < MOD_SEED_RETRIES) cleanup.setTimeout(() => modSeedStarterButtons(tries + 1), MOD_SEED_RETRY_MS)
    return
  }
  _modSeedState = 'running'
  ;(async () => {
    try {
      const stored = await browser.storage.local.get(MOD_BUTTONS_KEY)
      if (MOD_BUTTONS_KEY in stored || modToolbarButtons.length) {
        _modSeedState = 'done' // already customised (or already seeded): leave it alone, for good
        return
      }
      if (!setSetting(MOD_BUTTONS_KEY, STARTER_MOD_BUTTONS)) {
        _modSeedState = '' // not written: the next confirmed-mod answer tries again
        return
      }
      _modSeedState = 'done'
      showToast(t('mc_mtb_seeded'), 'info')
    } catch (_) {
      _modSeedState = '' // storage hiccup: nothing was written, try again next time
    }
  })()
}

// Per-channel mod state. Pre-fetch on tab/render so first hover doesn't lag.
const _modStateCache = new Map()
const _modStatePending = new Map()
async function isModFor(channel, { fresh = false } = {}) {
  if (!channel) return false
  channel = channel.toLowerCase()
  // fresh: a typed command re-asks twitch instead of trusting a cached no, so a
  // stale answer from before login/mod can't lock a real mod out.
  if (fresh && _modStateCache.get(channel) === false) _modStateCache.delete(channel)
  if (_modStateCache.has(channel)) return _modStateCache.get(channel)
  if (_modStatePending.has(channel)) return _modStatePending.get(channel)
  const p = (async () => {
    try {
      const safe = channel.replace(/[^a-z0-9_]/g, '')
      if (!safe) return false
      const data = await twitchGql(`{ user(login: "${safe}") { self { isModerator } } }`)
      const self = data?.data?.user?.self
      const isMod = !!self?.isModerator
      // self is null until twitch knows who is asking — that is not a "no".
      if (self) _modStateCache.set(channel, isMod)
      if (self && isMod) modSeedStarterButtons()
      return isMod
    } catch (_) {
      return false
    } finally {
      _modStatePending.delete(channel)
    }
  })()
  _modStatePending.set(channel, p)
  return p
}
// The viewer's own USERSTATE badges: moderator / broadcaster = a confirmed yes. Only ever
// a yes (a missing badge proves nothing: staff and admins moderate without one).
function noteModFromBadges(channel, badges) {
  if (!channel || !badges) return
  const has = (b) => (badges instanceof Set ? badges.has(b) : Array.isArray(badges) && badges.includes(b))
  if (!has('moderator') && !has('broadcaster')) return
  _modStateCache.set(String(channel).toLowerCase().replace(/^#/, ''), true)
  modSeedStarterButtons()
}
function isModForSync(channel) {
  if (!channel) return false
  const c = channel.toLowerCase()
  return _modStateCache.get(c) === true
}
function prefetchModFor(channel) {
  if (!channel) return
  const c = channel.toLowerCase()
  if (!_modStateCache.has(c) && !_modStatePending.has(c)) isModFor(c)
}

// Kick mod-status — same shape as the twitch trio, backed by the kick_mod_status
// background handler (credentialed GET on the kick channel → viewer's role).
// Gates the kick mod UI so kick-only channels surface right-click/hover/profile
// mod actions. Fails closed (false) on any error — UI just doesn't appear.
const _kickModStateCache = new Map()
const _kickModStatePending = new Map()
async function isKickModFor(slug) {
  if (!slug) return false
  slug = slug.toLowerCase()
  if (_kickModStateCache.has(slug)) return _kickModStateCache.get(slug)
  if (_kickModStatePending.has(slug)) return _kickModStatePending.get(slug)
  const p = (async () => {
    try {
      const res = await safeSendMessage({ type: 'kick_mod_status', slug })
      const isMod = !!(res?.ok && res?.isMod)
      // Only cache a CONFIRMED answer. safeSendMessage returns {ok:false}
      // (never throws) on a BG-restart/early-load race — caching that false
      // would permanently kill kick mod actions for the session. Leave it
      // uncached so the next interaction retries (mirrors the twitch side,
      // which is immune only because twitchGql throws on error).
      if (res?.ok) _kickModStateCache.set(slug, isMod)
      if (res?.ok && isMod) modSeedStarterButtons()
      return isMod
    } catch (_) {
      return false
    } finally {
      _kickModStatePending.delete(slug)
    }
  })()
  _kickModStatePending.set(slug, p)
  return p
}
function isKickModForSync(slug) {
  if (!slug) return false
  return _kickModStateCache.get(slug.toLowerCase()) === true
}
function prefetchKickModFor(slug) {
  if (!slug) return
  const s = slug.toLowerCase()
  if (!_kickModStateCache.has(s) && !_kickModStatePending.has(s)) isKickModFor(s)
}

// YouTube mod-status — youtube-content.js probes YT's OWN message context menu
// on the first message (a mod item present ⇒ this account can moderate here) and
// writes hs_yt_mod_status to storage. Mirror it into memory so the overlay
// ctx-menu can gate its yt mod items synchronously. A yt tab watches one live
// chat, so a single boolean suffices (no per-channel keying). Fails closed.
let _ytModState = false
function isYtModForSync() {
  return _ytModState === true
}
try {
  chrome.storage.local.get('hs_yt_mod_status', (v) => {
    void chrome.runtime.lastError
    _ytModState = !!v?.hs_yt_mod_status?.isMod
    if (_ytModState) modSeedStarterButtons()
  })
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.hs_yt_mod_status) {
      _ytModState = !!changes.hs_yt_mod_status.newValue?.isMod
      if (_ytModState) modSeedStarterButtons()
    }
  })
} catch (_) {}

// Singleton toolbar — built once, moved between rows.
let _modToolbar = null
let _modRow = null
let _modCtx = null
let _modHideTimer = null

function buildModToolbarOnce() {
  if (_modToolbar) return _modToolbar
  const bar = document.createElement('div')
  bar.className = 'hs-mod-toolbar'
  bar.setAttribute('role', 'toolbar')
  bar.setAttribute('aria-label', t('mc_mtb_bar_aria'))
  bar.addEventListener('mousedown', (e) => e.stopPropagation())
  bar.addEventListener('click', (e) => e.stopPropagation())
  _modToolbar = bar
  rebuildModToolbarButtons()
  return bar
}
function rebuildModToolbarButtons() {
  if (!_modToolbar) return
  _modToolbar.textContent = ''
  for (const id of modToolbarButtons) {
    const def = MOD_BUTTON_CATALOG[id]
    if (!def) continue
    const b = document.createElement('button')
    b.className = `hs-mod-btn hs-mod-${def.action}`
    b.type = 'button'
    b.textContent = def.labelKey ? t(def.labelKey) : def.label
    b.title = t(def.titleKey)
    b.dataset.modBtn = id
    b.tabIndex = -1
    b.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    b.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      runModAction(id)
    })
    _modToolbar.appendChild(b)
  }
}
// youtube moderates one message at a time, through its own menu: it can delete,
// time out (ONE fixed length — no 1m/10m/1h to pick), hide a user and unhide one
const YT_MOD_ACTIONS = new Set(['delete', 'timeout', 'ban', 'unban'])
const isYtPlatform = (p) => p === 'youtube' || p === 'yt'
function gateModButtons(ctx) {
  if (!_modToolbar) return false
  const yt = isYtPlatform(ctx.platform)
  let ytTimeoutShown = false
  let anyVisible = false
  for (const btn of _modToolbar.querySelectorAll('.hs-mod-btn')) {
    const def = MOD_BUTTON_CATALOG[btn.dataset.modBtn]
    let ok = !!def
    if (ok && def.needsMsgId && !ctx.msgId) ok = false
    if (ok && def.twitchOnly && ctx.platform && ctx.platform !== 'twitch') ok = false
    if (ok && def.notKick && ctx.platform === 'kick') ok = false
    if (ok && !ctx.user) ok = false
    // a youtube action is addressed by the message id, never by a name or a duration
    if (ok && yt && (!ctx.msgId || def.notYt || !YT_MOD_ACTIONS.has(def.action))) ok = false
    // every timeout button would do the same thing there: one is enough, and it says so
    const ytTimeout = ok && yt && def.action === 'timeout'
    if (ytTimeout) {
      if (ytTimeoutShown) ok = false
      ytTimeoutShown = true
    }
    // the one toolbar moves between rows: a youtube row's wording must not stick to a twitch row
    if (def) {
      btn.textContent = ytTimeout ? t('mc_input_timeout') : def.label
      btn.title = t(ytTimeout ? 'mc_input_timeout' : def.titleKey)
    }
    btn.style.display = ok ? '' : 'none'
    if (ok) anyVisible = true
  }
  return anyVisible
}
function attachToRow(row) {
  if (_modRow === row && _modToolbar?.parentElement === row) return
  const bar = buildModToolbarOnce()
  row.appendChild(bar)
  _modRow = row
}
function detachModToolbar() {
  if (_modHideTimer) {
    clearTimeout(_modHideTimer)
    _modHideTimer = null
  }
  if (_modToolbar?.parentElement) _modToolbar.parentElement.removeChild(_modToolbar)
  _modRow = null
  _modCtx = null
}
function cancelModHide() {
  if (_modHideTimer) {
    clearTimeout(_modHideTimer)
    _modHideTimer = null
  }
}
function scheduleModHide() {
  cancelModHide()
  // 0ms: detach on next task tick — cancelable by an adjacent-row mouseover
  // firing in the same event-loop turn (sibling row, mod button inside row,
  // or overlay row via the wiring in ensureStackOverlay*). 200ms felt laggy.
  _modHideTimer = setTimeout(detachModToolbar, 0)
}
// ===== Unified mod-action backbone =====
// Mod actions never echo back uniformly: Twitch ban/timeout/delete arrive
// ~1-3s later as actor-less IRC CLEARCHAT/CLEARMSG; unban/untimeout never echo
// (GQL, no channel.moderate sub); Kick echoes nothing at all. So every surface
// (slash, right-click, hover toolbar, profile card) routes through ONE
// dispatcher that fans a user-action out to the right platform(s) and injects
// an instant actor-attributed gray notice the moment each side confirms.
// Duplicate-proof: irc.js collapses the Twitch copy against the real IRC one
// (first-wins, synthetic-aware window); Kick has no competing transport so its
// line is the only one.
function _modActor() {
  return (currentUsername || (typeof authState !== 'undefined' && authState?.nick) || '').toLowerCase()
}
function _modNoticeFields(action, actor, tgt, durationSec) {
  // no known actor = the anonymous line; never the target standing in for one ("alice banned alice")
  const a = actor
  if (action === 'ban')
    return {
      noticeType: 'ban_success',
      systemMsg: a ? t('mc_modnotice_ban', [a, tgt]) : t('mc_modnotice_ban_anon', [tgt]),
    }
  if (action === 'timeout') {
    const d = String(Math.max(1, durationSec | 0))
    return {
      noticeType: 'timeout_success',
      systemMsg: a ? t('mc_modnotice_timeout', [a, tgt, d]) : t('mc_modnotice_timeout_anon', [tgt, d]),
    }
  }
  if (action === 'unban' || action === 'untimeout')
    return {
      noticeType: 'unban_success',
      systemMsg: a ? t('mc_modnotice_unban', [a, tgt]) : t('mc_modnotice_unban_anon', [tgt]),
    }
  if (action === 'delete')
    return {
      noticeType: 'delete_message_success',
      systemMsg: a
        ? tgt
          ? t('mc_modnotice_delete_from', [a, tgt])
          : t('mc_modnotice_delete', [a])
        : tgt
          ? t('mc_modnotice_delete_anon_target', [tgt])
          : t('mc_modnotice_delete_anon'),
    }
  return null
}
// Twitch — route through irc._handleMsg (dedup + buffer + render).
function _injectTwitchModNotice({ channel, action, target, durationSec, msgId }) {
  try {
    const ch = String(channel || '')
      .toLowerCase()
      .replace(/^#/, '')
    if (!ch || !irc?.channels?.has(ch)) return
    const tgt = String(target || '').replace(/^@/, '')
    const tgtLc = tgt.toLowerCase()
    const f = _modNoticeFields(action, _modActor(), tgt, durationSec)
    if (!f) return
    irc._handleMsg?.({
      type: 'notice',
      noticeType: f.noticeType,
      user: 'system',
      text: f.systemMsg,
      systemMsg: f.systemMsg,
      color: '#ffffff',
      badges: '',
      channel: ch,
      time: Date.now(),
      id: `hs-synth-mod-${f.noticeType}-${ch}-${tgtLc || msgId || ''}-${Date.now()}`,
      targetUser: tgtLc,
      targetMsgId: action === 'delete' ? msgId || '' : undefined,
      banDuration: action === 'timeout' ? Math.max(1, durationSec | 0) : 0,
      // who did it — the mod log keeps the name (twitch's own echo is actor-less)
      actor: _modActor(),
      isSynthetic: true,
    })
  } catch (_) {}
}
// Kick — KickChat has no _handleMsg; push to its buffer + emit directly. The
// kick tap reflects mod actions back (kick_moderation), so self-actions are
// registered via noteSelfMod and the reflected line is collapsed there.
function _injectKickModNotice({ channel, action, target, durationSec, msgId }) {
  try {
    const slug = String(channel || '')
      .toLowerCase()
      .replace(/^#/, '')
    const buf = kickChat?.channels?.get(slug)
    if (!buf) return
    const tgt = String(target || '').replace(/^@/, '')
    const tgtLc = tgt.toLowerCase()
    const f = _modNoticeFields(action, _modActor(), tgt, durationSec)
    if (!f) return
    // Arm the kick-tap dedup: the tap reflects this same action back within
    // seconds — kickChat drops that reflected system line, keeps the dim.
    try {
      kickChat.noteSelfMod?.(slug, f.noticeType, action === 'delete' ? msgId : tgtLc)
    } catch (_) {}
    const m = {
      type: 'notice',
      noticeType: f.noticeType,
      user: 'system',
      text: f.systemMsg,
      systemMsg: f.systemMsg,
      color: '#ffffff',
      badges: '',
      channel: slug,
      time: Date.now(),
      platform: 'kick',
      id: `hs-synth-kick-mod-${f.noticeType}-${slug}-${tgtLc || msgId || ''}-${Date.now()}`,
      targetUser: tgtLc,
      // a deleted message dims its row (same field the twitch notice carries)
      targetMsgId: action === 'delete' ? msgId || '' : undefined,
      actor: _modActor(),
      isSynthetic: true,
    }
    buf.push(m)
    try {
      kickChat.emit('message', m)
    } catch (_) {}
  } catch (_) {}
}
// YouTube — no echo to collapse against: the notice joins the acted-on row's tab
// (social.js ingestYtModNotice, which also records it). The actor is the youtube
// account signed in to the chat frame; a twitch name there would name the wrong person.
// A youtube timeout is youtube's fixed five minutes.
const YT_TIMEOUT_SEC = 300
function _injectYoutubeModNotice({ action, target, msgId }) {
  try {
    if (!msgId) return
    const tgt = String(target || '').replace(/^@/, '')
    const tgtLc = tgt.toLowerCase()
    const actor = (typeof ytSelfName === 'function' ? ytSelfName() : '').toLowerCase()
    const sec = action === 'timeout' ? YT_TIMEOUT_SEC : 0
    const f = _modNoticeFields(action, actor, tgt, sec)
    if (!f) return
    ingestYtModNotice(
      {
        type: 'notice',
        noticeType: f.noticeType,
        user: 'system',
        text: f.systemMsg,
        systemMsg: f.systemMsg,
        color: '#ffffff',
        badges: '',
        time: Date.now(),
        platform: 'youtube',
        id: `hs-synth-yt-mod-${f.noticeType}-${tgtLc || msgId}-${Date.now()}`,
        targetUser: tgtLc,
        targetMsgId: action === 'delete' ? msgId : undefined,
        banDuration: sec,
        actor,
        isSynthetic: true,
      },
      msgId,
    )
  } catch (_) {}
}
try {
  globalThis.__hsInjectModNotice = _injectTwitchModNotice
} catch (_) {}

// Resolve a channel descriptor (tab id, twitch login, or kick slug) to its
// linked twitch login + kick slug via the O(1) channel lookup.
function _resolveModTargets(channel, platform) {
  const lookup = typeof getChannelLookup === 'function' ? getChannelLookup() : null
  const raw = String(channel || '').replace(/^#/, '')
  const lc = raw.toLowerCase()
  let entry = null
  if (lookup && raw) {
    entry =
      lookup.byId?.get(raw) ||
      lookup.byId?.get(lc) ||
      lookup.twitch?.get(raw) ||
      lookup.twitch?.get(lc) ||
      lookup.kick?.get(raw) ||
      lookup.kick?.get(lc) ||
      null
  }
  // a row of a tab's extra channel acts in that channel, not in the tab's primary (the entry holds the primary)
  const side = platform === 'kick' ? 'kick' : 'twitch'
  const leg =
    entry && typeof tabExtraLegs === 'function'
      ? tabExtraLegs(entry).find((l) => l.platform === side && l.channel === lc)
      : null
  if (leg) return side === 'kick' ? { twitchName: null, kickSlug: lc } : { twitchName: lc, kickSlug: null }
  // Trust a found entry: if it's kick-only, twitchName stays null (don't fire a
  // bogus Twitch call with the tab id). Only fall back to the raw channel
  // string when NO entry exists at all (unregistered/anon channel).
  const twitchName = entry ? entry.twitch || null : platform !== 'kick' && lc ? lc : null
  const kickSlug = entry ? entry.kick || null : platform === 'kick' && lc ? lc : null
  return { twitchName, kickSlug }
}

// THE unified dispatch. ban/timeout/unban target a user; delete targets one
// message (lives on one platform). `fanout` (slash /ban) hits every linked
// platform; without it (click surfaces) only the clicked platform is touched,
// so a twitch-only mod never sees "kick failed: not a mod" noise. Returns
// { tResp, kResp, twitchName, kickSlug, anyOk } for the caller's toast.
async function dispatchModAction({
  channel,
  platform,
  action,
  target,
  durationSec,
  msgId,
  reason,
  fanout,
  skipConfirm,
  ytFeed,
}) {
  // Opt-in ban dialog: confirm (misclick guard) and/or reason chips. Every
  // surface routes through here, so one gate covers toolbar/slash/ctx/
  // card. Shows when confirm is on OR ban reasons are configured.
  // skipConfirm: a caller that already confirmed once for a fan-out (the YT
  // leg of a twitch/kick ban) must not re-prompt per platform.
  if (action === 'ban' && !skipConfirm) {
    const banReasons = String(modBanReasons || '')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    if (modConfirmBan || banReasons.length) {
      const tgtName = String(target || '').replace(/^@/, '')
      const res = await hsConfirm(
        t('mc_modtoolbar_ban_confirm', [tgtName, String(channel || '').replace(/^#/, '')]),
        t('content_card_ban'),
        banReasons,
      )
      if (!res.ok) return { tResp: null, kResp: null, twitchName: null, kickSlug: null, anyOk: false, cancelled: true }
      if (res.reason) reason = res.reason
    }
  }
  // YouTube: a message-scoped action driven through YT's own moderation flow in
  // the live_chat content script (needs the message id, not a channel slug). YT
  // "timeout" is a fixed-duration hide, so durationSec is not used. Fixed 4-verb
  // parity with twitch/kick: delete / timeout / ban (hide user) / unban (unhide).
  if (platform === 'youtube' || platform === 'yt') {
    const yTgt = String(target || '').replace(/^@/, '')
    if (!msgId)
      return {
        tResp: null,
        kResp: null,
        yResp: { ok: false, error: 'no_message' },
        twitchName: null,
        kickSlug: null,
        anyOk: false,
      }
    // Carry the tab's videoId (same plumbing as the send path) so BG can
    // target the right stream's live_chat frame — and bridge-fallback when
    // the watch tab's collapsed chat has no frame to relay through.
    let yVid = ''
    try {
      const lkRaw = String(channel || '').replace(/^#/, '')
      const lkEntry =
        getChannelLookup().byId?.get(lkRaw) ||
        getChannelLookup().twitch?.get(lkRaw.toLowerCase()) ||
        getChannelLookup().kick?.get(lkRaw.toLowerCase()) ||
        null
      yVid = typeof currentYoutubeVideoId === 'function' ? currentYoutubeVideoId(lkEntry?.youtube || '') || '' : ''
    } catch (_) {}
    // a row of a tab's extra youtube channel names that channel's own stream, not the tab's
    const feedVid = ytFeed && typeof youtubeLinks !== 'undefined' ? youtubeLinks.get(ytFeed)?.videoId : ''
    if (/^[\w-]{11}$/.test(feedVid || '')) yVid = feedVid
    const yResp = await safeSendMessage({ type: 'youtube_mod_action', action, msgId, target: yTgt, videoId: yVid })
    if (yResp?.ok) _injectYoutubeModNotice({ action, target: yTgt, msgId })
    return {
      tResp: null,
      kResp: null,
      yResp: yResp || { ok: false, error: 'no_response' },
      twitchName: null,
      kickSlug: null,
      anyOk: !!yResp?.ok,
    }
  }
  const { twitchName, kickSlug } = _resolveModTargets(channel, platform)
  // No resolvable platform (aggregate tab, empty/garbage channel) — fail clean
  // rather than firing a doomed API call with the tab id as a channel name.
  if (!twitchName && !kickSlug) return { tResp: null, kResp: null, twitchName: null, kickSlug: null, anyOk: false }
  const tgt = String(target || '').replace(/^@/, '')
  const sec = Math.max(1, durationSec | 0)
  // kick takes whole minutes, one to a week: its leg is clamped here, where every surface dispatches it
  const kickSec = action === 'timeout' ? timeoutSecFor('kick', sec) : 0
  const runTwitch = () =>
    action === 'ban'
      ? banTwitchUser(twitchName, tgt, reason || '')
      : action === 'timeout'
        ? timeoutTwitchUser(twitchName, tgt, sec, reason || '')
        : action === 'unban'
          ? unbanTwitchUser(twitchName, tgt)
          : action === 'delete'
            ? deleteTwitchMessage(twitchName, msgId)
            : Promise.resolve(null)
  const runKick = () =>
    safeSendMessage({
      type: 'kick_mod_action',
      action,
      slug: kickSlug,
      username: tgt,
      durationMin: kickSec / 60,
      reason: reason || '',
      messageId: action === 'delete' ? msgId || '' : '',
    })

  if (action === 'delete') {
    // A message exists on exactly one platform. Known platform → only there;
    // unknown (e.g. /delete <id>) → twitch-first then kick fallback.
    let resp = null,
      plat = null
    if (platform === 'kick' && kickSlug) {
      plat = 'kick'
      resp = await runKick()
    } else if (platform === 'twitch' && twitchName) {
      plat = 'twitch'
      resp = await runTwitch()
    } else if (twitchName) {
      plat = 'twitch'
      resp = await runTwitch()
      if (!resp?.ok && kickSlug) {
        plat = 'kick'
        resp = await runKick()
      }
    } else if (kickSlug) {
      plat = 'kick'
      resp = await runKick()
    }
    if (resp?.ok) {
      if (plat === 'kick') _injectKickModNotice({ channel: kickSlug, action, target: tgt, msgId })
      else _injectTwitchModNotice({ channel: twitchName, action, target: tgt, msgId })
    }
    return {
      tResp: plat === 'twitch' ? resp : null,
      kResp: plat === 'kick' ? resp : null,
      twitchName,
      kickSlug,
      anyOk: !!resp?.ok,
    }
  }

  // ban / timeout / unban
  let doTwitch, doKick
  if (fanout) {
    doTwitch = !!twitchName
    doKick = !!kickSlug
  } else if (platform === 'kick') {
    doKick = !!kickSlug
    doTwitch = !doKick && !!twitchName
  } else {
    doTwitch = !!twitchName
    doKick = !doTwitch && !!kickSlug
  }
  const [tResp, kResp] = await Promise.all([doTwitch ? runTwitch() : null, doKick ? runKick() : null])
  if (tResp?.ok) _injectTwitchModNotice({ channel: twitchName, action, target: tgt, durationSec: sec })
  if (kResp?.ok) _injectKickModNotice({ channel: kickSlug, action, target: tgt, durationSec: kickSec || sec })
  return { tResp, kResp, twitchName, kickSlug, anyOk: !!(tResp?.ok || kResp?.ok), sec, kickSec: doKick ? kickSec : 0 }
}
try {
  globalThis.__hsDispatchMod = dispatchModAction
} catch (_) {}

// a length in the largest whole unit: 7d, 2h, 1m
function kickLenWords(sec) {
  return sec % 86400 === 0 ? `${sec / 86400}d` : sec % 3600 === 0 ? `${sec / 3600}h` : `${Math.round(sec / 60)}m`
}

// One consistent result toast for every surface.
function showModResultToast(label, target, r) {
  if (r?.cancelled) return // user cancelled the confirm dialog — no result toast
  try {
    const tResp = r?.tResp,
      kResp = r?.kResp
    const tOk = tResp?.ok,
      kOk = kResp?.ok
    // kick took another length than the one asked: the line says which, in the same row
    const kickNote =
      kOk && r?.kickSec && r.kickSec !== r.sec ? ` · ${t('mc_modtoolbar_kick_limit', [kickLenWords(r.kickSec)])}` : ''
    if (tResp && kResp) {
      if (tOk && kOk) {
        showToast(t('mc_modtoolbar_result_both', [label, target]) + kickNote, 'success')
        return
      }
      if (tOk) {
        showToast(
          t('mc_modtoolbar_result_twitch_kick_failed', [label, target, kResp.error || t('mc_common_unknown')]),
          'error',
        )
        return
      }
      if (kOk) {
        showToast(
          t('mc_modtoolbar_result_kick_twitch_failed', [label, target, tResp.error || t('mc_common_unknown')]),
          'error',
        )
        return
      }
      showToast(t('mc_modtoolbar_result_both_failed', [label, tResp.error || '?', kResp.error || '?']), 'error')
      return
    }
    const only = tResp || kResp || r?.yResp
    // yt codes get their own copy (youtubeModErrorMessage); twitch/kick errors
    // are already human-readable strings from their APIs.
    const errText =
      only && only === r?.yResp
        ? youtubeModErrorMessage(only?.error)
        : only?.error === 'not_moderator'
          ? t('mc_modtoolbar_not_youtube_mod')
          : only?.error || t('mc_common_unknown')
    showToast(
      only?.ok
        ? t('mc_modtoolbar_result_single_ok', [label, target]) + kickNote
        : t('mc_modtoolbar_result_single_failed', [label, errText]),
      only?.ok ? 'success' : 'error',
    )
  } catch (_) {}
}
try {
  globalThis.__hsModToast = showModResultToast
} catch (_) {}

async function runModAction(id) {
  const def = MOD_BUTTON_CATALOG[id]
  if (!def || !_modCtx) return
  const { channel, user, login, msgId, row } = _modCtx
  const ytFeed = tabRowYtFeed(row)
  const platform = _modCtx.platform || 'twitch'
  if (def.action === 'blocked_terms') {
    detachModToolbar()
    openBlockedTerms(channel)
    return
  }
  if (def.action === 'mod_tools') {
    detachModToolbar()
    openModSuite(channel, 'shield')
    return
  }
  const target = login || user
  const wasOp = row?.style?.opacity
  if (row) row.style.opacity = '0.5'
  // Act on the row's own platform (twitch or kick), single-platform.
  const r = await dispatchModAction({
    channel,
    platform,
    action: def.action,
    target,
    durationSec: def.durationSec,
    msgId,
    ytFeed,
  }).catch((e) => ({ anyOk: false, tResp: { error: e?.message || 'error' } }))
  if (row) row.style.opacity = wasOp || ''
  if (def.action === 'delete' && r?.anyOk) {
    // a folded send is one row for several platforms' copies: each copy on a leg
    // this viewer moderates goes too, and the row is struck only when all of them did
    const done = [platform]
    let all = true
    for (const leg of typeof foldedLegsOf === 'function' ? foldedLegsOf(row?._hsMsg) : []) {
      const modded =
        leg.platform === 'kick' ? isKickModForSync(leg.channel) : leg.platform === 'twitch' && isModForSync(leg.channel)
      if (!leg.id || !leg.channel || !modded) {
        all = false
        continue
      }
      const lr = await dispatchModAction({
        channel: leg.channel,
        platform: leg.platform,
        action: 'delete',
        msgId: leg.id,
      }).catch(() => null)
      if (lr?.anyOk) done.push(leg.platform)
      else all = false
    }
    if (all && row) markClearedRow(row, t('mc_mod_label_deleted'))
    else if (!all) {
      showToast(t('mc_mod_deleted_only', [done.join(', ')]), 'warn')
      detachModToolbar()
      return
    }
  }
  const label =
    def.action === 'timeout'
      ? isYtPlatform(platform)
        ? t('mc_input_timed_out')
        : t('mc_mod_label_timed_out', [String(def.durationSec)])
      : def.action === 'ban'
        ? t('mc_mod_label_banned')
        : def.action === 'unban'
          ? t('mc_mod_label_unbanned')
          : def.action === 'delete'
            ? t('mc_mod_label_deleted')
            : def.action
  showModResultToast(label, target, r)
  detachModToolbar()
}

function wireModToolbarHover(messagesEl) {
  if (!messagesEl || messagesEl._hsModToolbarWired) return
  messagesEl._hsModToolbarWired = true
  messagesEl.addEventListener(
    'mouseover',
    (e) => {
      const row = e.target.closest('.hs-mc-msg')
      if (!row || row.dataset.hsReplay) return // a replay row (vod tab) is nobody's live message to act on
      if (row === _modRow) {
        cancelModHide()
        return
      }
      const plat = row.dataset.msgPlatform
      // YouTube is message-scoped (driven through YT's own moderation flow by the
      // row's message id), so a yt row needs no channel name — the rest is the same
      const isYt = isYtPlatform(plat)
      const channel = row.dataset.msgChannel
      const user = row.dataset.msgUser
      const login = row.dataset.msgLogin || row.dataset.msgUser
      const msgId = row.dataset.msgId
      if ((!channel && !isYt) || !user) return
      // Skip own messages — mod actions on yourself are nonsense UX. Use the
      // data-msg-self flag set at build time (currentUsername may be null at
      // hover time during pre-auth bootstrap); fall back to live compare.
      if (row.dataset.msgSelf === '1') return
      if (isSelf({ user, platform: plat })) return
      // Sync gate per platform: twitch via GQL mod-state, kick via kick_mod_status.
      // Pre-fetch the right one so the next hover in this channel is instant.
      const isKick = plat === 'kick'
      const amMod = isYt ? isYtModForSync() : isKick ? isKickModForSync(channel) : isModForSync(channel)
      if (!amMod) {
        if (!isYt) (isKick ? prefetchKickModFor : prefetchModFor)(channel)
        return
      }
      const ctx = { channel: channel || '', user, login, msgId, row, platform: plat || 'twitch' }
      _modCtx = ctx
      buildModToolbarOnce()
      if (!gateModButtons(ctx)) return
      attachToRow(row)
      cancelModHide()
    },
    true,
  )
  messagesEl.addEventListener(
    'mouseout',
    (e) => {
      if (!_modRow) return
      const to = e.relatedTarget
      if (to && _modRow.contains(to)) return
      scheduleModHide()
    },
    true,
  )
  // Only do work when a toolbar is actually open — the common case is
  // scrolling with none attached, where this must stay a cheap no-op.
  messagesEl.addEventListener(
    'scroll',
    () => {
      if (_modRow || _modHideTimer) detachModToolbar()
    },
    { passive: true },
  )
}

// NO bare-key mod hotkeys. x/t/b/s used to fire off a hovered row whenever the
// composer wasn't focused — but the mouse resting over chat is the normal
// reading position, so the first letter of a message ("thanks" → t) silently
// timed a chatter out, and `s` opened a bulk-select mode nobody asked for.
// Destructive actions take a deliberate click: the hover toolbar buttons, the
// right-click menu, or the profile card. Don't re-add a bare-letter bind here
// — the composer owns printable keys, always.
