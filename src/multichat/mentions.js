// Mentions/notifications - keyword detection, browser notifications, scan existing chat

// module scope resets on re-injection, so a fresh instance re-registers
// after the old one's teardown; window-scope survives takeover and leaves
// handlers dead until hard refresh
const _onceGuardsMentions = {}

// whole word, the one rule (shared/mention-match.vectors.json): a neighbour joins the name when it is a letter,
// digit, mark or underscore in any script (han / hiragana / katakana have no spaces, so they never join);
// every hit is walked, neighbours read by code point
function mentionWordHit(hay, name) {
  const n = name.toLowerCase()
  if (!n) return false
  const joins = (c) => /[\p{L}\p{N}\p{M}_]/u.test(c) && !/[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u.test(c)
  for (let i = hay.indexOf(n); i !== -1; i = hay.indexOf(n, i + 1)) {
    const e = i + n.length
    const before = i ? [...hay.slice(Math.max(0, i - 2), i)].pop() : ''
    const after = e < hay.length ? String.fromCodePoint(hay.codePointAt(e)) : ''
    if (!joins(before) && !joins(after)) return true
  }
  return false
}

// Aliases — kick + youtube usernames in addition to currentUsername (twitch).
// Populated by loadHsUsername() in social.js from user_info.kick_username etc.
let mentionAliases = new Set()

// user_info → alias set + the per-platform self names (self-identity.js)
function setMentionAliases(ui) {
  mentionAliases = new Set()
  if (ui?.username) mentionAliases.add(ui.username.toLowerCase())
  if (ui?.kick_username) mentionAliases.add(ui.kick_username.toLowerCase())
  // bare: a target is looked for as `@target` and as a word, and a row's sender is compared bare
  if (ui?.youtube_username) mentionAliases.add(ui.youtube_username.toLowerCase().replace(/^@/, ''))
  if (ui?.twitch_username) mentionAliases.add(ui.twitch_username.toLowerCase())
  setSelfHsNames(ui)
}

function getMentionTargets() {
  const out = []
  if (currentUsername) out.push(currentUsername)
  // Signed into kick but not heatsync: no user_info aliases, so the kick
  // session's own username is the only name that makes "@you" ping.
  if (selfKickName && !out.includes(selfKickName)) out.push(selfKickName)
  // Signed into youtube but not heatsync: the handle this browser sends as (bare: a target is looked for as `@target`)
  const yt = selfYoutubeName()
  if (yt && !out.includes(yt)) out.push(yt)
  // currentUsername is null on cross-origin tabs (youtube.com/kick.com popout
  // — twitch storage unreachable). authState.nick is the twitch nick from the
  // auth-irc handshake and works everywhere; without it, "@you" tags on the
  // yt popout never highlight. Same hardening as the echo-confirm fallback.
  if (typeof authState !== 'undefined' && authState?.nick) {
    const n = authState.nick.toLowerCase()
    if (!out.includes(n)) out.push(n)
  }
  for (const a of mentionAliases) {
    if (a && !out.includes(a)) out.push(a)
  }
  return out
}

// a name pings only at 2 to 64 code points; shorter lands in every line, longer is not a name
function pingNames(targets) {
  return targets.filter((t) => {
    const n = [...t].length
    return n >= 2 && n <= 64
  })
}

// What the empty mentions tab says: with no name to look for (no twitch or kick login in this browser, no heatsync
// account) nothing can ever land here, so it says what gives it a name; with one, an empty list is just empty
function mentionsEmptyText() {
  return pingNames(getMentionTargets()).length ? t('mc_no_messages') : t('mc_mentions_need_name')
}

function isMention(msg) {
  if (!isEnabled('mentions')) return false // live subsystem gate
  if (msg.replay) return false // a vod's replayed chat names nobody to you: no row mark, no ping, no list
  const targets = getMentionTargets()
  if (!targets.length) return false
  // a youtube line names its sender `@handle`; the targets are bare
  const bare = (n) => n?.toLowerCase().replace(/^@/, '')
  const sender = bare(msg.user)
  if (sender && targets.includes(sender)) return false
  // A blocked sender, or one on your no-pings list, can't ping you — gating here kills the notification,
  // sound, title-flash, mentions buffer AND the tab indicator in one place (every mention surface routes
  // through isMention). The question is senderMayPing's (ping-gate.js).
  if (!senderMayPing(msg)) return false

  // Someone hit "reply" on YOUR message. Twitch and Kick carry that in the
  // reply tags and leave the text alone, so a plain "yeah agreed" reply used to
  // score false here — no sound, no notification, no mentions-tab entry, no tab
  // badge — while the row visibly rendered "↳ replying to you". Only YouTube
  // worked, and only because it has no reply API so the @name gets prepended
  // into the text by hand. Structural check, so every platform behaves alike.
  const repliedTo = bare(msg.replyTo?.user)
  if (repliedTo && targets.includes(repliedTo)) return true

  const text = msg.text.toLowerCase()
  // an @ is a boundary, so the word rule covers `@name` too
  for (const t of pingNames(targets)) {
    if (mentionWordHit(text, t)) return true
  }
  return false
}

// Browser notifications (gated by hs_notifications setting)
let notificationsEnabled = false
let notificationPermission = typeof Notification !== 'undefined' ? Notification.permission : 'denied'
api.storage.local
  .get('hs_notifications')
  .then((data) => {
    notificationsEnabled = data.hs_notifications === true
    // Request permission on Firefox (Chrome extensions get it automatically)
    if (notificationsEnabled && notificationPermission === 'default' && typeof Notification !== 'undefined') {
      Notification.requestPermission()
        .then((p) => {
          notificationPermission = p
        })
        .catch(() => {})
    }
  })
  .catch(() => {})
if (!_onceGuardsMentions.notifStorageListener) {
  _onceGuardsMentions.notifStorageListener = true
  cleanup.addListener(api.storage.onChanged, (changes) => {
    if (changes.hs_notifications) {
      notificationsEnabled = changes.hs_notifications.newValue === true
      if (notificationsEnabled && notificationPermission === 'default' && typeof Notification !== 'undefined') {
        Notification.requestPermission()
          .then((p) => {
            notificationPermission = p
          })
          .catch(() => {})
      }
    }
  })
}

function fireNotification(title, body, tag, icon, onClick) {
  if (!notificationsEnabled) return
  if (notificationPermission === 'denied') return
  try {
    const iconUrl = icon || api.runtime.getURL('icon-48.png')
    const n = new Notification(title, { body, icon: iconUrl, tag, silent: false })
    n.onclick = () => {
      if (onClick) onClick()
      else window.focus()
      n.close()
    }
    cleanup.setTimeout(() => n.close(), 8000)
  } catch {}
}

// Resolve a person's pfp for a toast — a face beats the logo. Uses the avatar
// already on the message (YouTube author photo) when present; otherwise asks
// the background to look it up (Twitch GQL / Kick API, cached). Returns '' on
// any failure so the caller falls back to the extension icon.
async function resolveNotifIcon(name, platform, knownAvatar) {
  // YouTube messages carry the author photo inline; the page-context Web
  // Notification renders that remote URL fine (and it lives on a CDN the SW
  // can't fetch), so use it directly.
  if (knownAvatar) return knownAvatar
  if (!name) return ''
  try {
    // Background resolves (twitch GQL / kick API) and inlines the image as a
    // data URL — remote icons render unreliably on some notification daemons
    // (mako); data URLs always do.
    const r = await api.runtime.sendMessage({ type: 'resolve_avatar', username: name, platform })
    return r?.url || ''
  } catch {
    return ''
  }
}

// Audio cues — the engine (presets, picked files, rate limit, suspended-context
// handling) is sounds.js; this file owns the settings it reads and the two ways
// a cue gets asked for. Both run every message through the same player, so a
// raid of matching messages is rate-limited there, once.
//
// @mention sound: ui_settings.mentionSound (a preset, or 'custom' = the file in
// hs_sfx_mention) at ui_settings.mentionSoundVolume (0..1, default 0 = silent,
// turn it up to hear it). `preview` plays it now, unthrottled — the settings controls use it.
function playMentionPing(volume, opts) {
  // junk in storage must never mute a mention: anything unknown plays the ping
  const picked = opts?.name || mentionSound
  const name = picked === SFX_CUSTOM || SFX_PRESETS[picked] ? picked : 'ping'
  return sfxPlay({ name, key: SFX_MENTION_KEY, volume, buf: opts?.buf }, 'mention', !!opts?.preview)
}

// Settings controls: hear the @mention sound now. The slider passes the volume
// it just set; the sound select passes the name it just picked (the module copy
// of either only catches up on the storage event, after this runs).
function previewMentionSound(volume, name) {
  return playMentionPing(volume ?? mentionSoundVolume, { name, preview: true })
}

// Highlight-rule cue: the rule's own sound at its own volume, or — for a rule
// that never set one — the shared mentionSoundVolume, exactly as before rules
// had volumes. `verdict` is evaluateFilterRules()'s result (filter-rules.js).
function playFilterRuleSound(verdict) {
  if (!verdict?.sound) return
  const volume = verdict.soundVolume == null ? mentionSoundVolume : verdict.soundVolume / 100
  return sfxPlay({ name: verdict.sound, key: sfxRuleKey(verdict.soundId), volume }, 'rule', false)
}

// Tab title flash — when an @mention arrives while the tab is unfocused,
// flip document.title between "@you ← original" and the original on a 1.2s
// timer until the tab regains focus. Persists across many mentions (queue
// the latest sender's name). Restores original on focus.
// The page owns its title: twitch rewrites it itself (a channel change, a stream going
// live or offline, its own whisper flash) and holds it blank between two pages. So the
// "original" is the page's title as the page last had it, never the one seen when the flash
// began: a title that is not the one the flash wrote is the page's, taken at each tick and
// left alone at the end. Teardown (a reload, a newer copy of this script taking over) puts
// the title back too, or the next copy would take the flash text for the page's title.
let _titleFlashOriginal = null
let _titleFlashWrote = null
let _titleFlashTimer = null
let _titleFlashFrom = ''
function _titleFlashSync() {
  if (document.title !== _titleFlashWrote) _titleFlashOriginal = _titleFlashWrote = document.title
}
function _titleFlashWrite(text) {
  document.title = text
  _titleFlashWrote = document.title
}
function _titleFlashStop() {
  if (_titleFlashTimer) {
    cleanup.clearInterval(_titleFlashTimer)
    _titleFlashTimer = null
  }
  if (_titleFlashOriginal != null) {
    try {
      if (document.title === _titleFlashWrote) document.title = _titleFlashOriginal
    } catch {}
    _titleFlashOriginal = null
  }
  _titleFlashWrote = null
  _titleFlashFrom = ''
}
function _titleFlashStart(fromUser) {
  _titleFlashFrom = fromUser || 'mention'
  if (_titleFlashTimer) return // already flashing — let it pick up the new name on next tick
  try {
    _titleFlashOriginal = _titleFlashWrote = document.title
  } catch {
    return
  }
  let on = false
  _titleFlashTimer = cleanup.setPageInterval(() => {
    if (document.hasFocus()) {
      _titleFlashStop()
      return
    }
    try {
      _titleFlashSync()
      on = !on
      _titleFlashWrite(on ? `@${_titleFlashFrom} ← ${_titleFlashOriginal}` : _titleFlashOriginal)
    } catch {}
  }, 1200)
}
// Restore title the moment the tab regains focus
if (!_onceGuardsMentions.titleFlashFocusWired) {
  _onceGuardsMentions.titleFlashFocusWired = true
  window.addEventListener('focus', _titleFlashStop, { signal: mcSignal })
  mcSignal.addEventListener('abort', _titleFlashStop, { once: true })
  document.addEventListener(
    'visibilitychange',
    () => {
      if (!document.hidden) _titleFlashStop()
    },
    { signal: mcSignal },
  )
}

// User-tunable settings — sound, volume, when the sound plays + flash toggle.
// Hydrated from sync ui_settings; sync onChanged keeps them current cross-tab.
// Defaults: ping, silent (0), only when away, flash on.
let mentionSound = 'ping'
let mentionSoundVolume = 0
let mentionTitleFlash = true
// 'away' = the mention sound only plays while this window is not focused (how it
// always worked); 'always' = every mention, focused or not
let mentionSoundWhen = 'away'
function readMentionUi(ui) {
  if (typeof ui.mentionSoundVolume === 'number') mentionSoundVolume = Math.max(0, Math.min(1, ui.mentionSoundVolume))
  if (typeof ui.mentionSound === 'string') mentionSound = ui.mentionSound
  if (typeof ui.mentionTitleFlash === 'boolean') mentionTitleFlash = ui.mentionTitleFlash
  if (ui.mentionSoundWhen === 'away' || ui.mentionSoundWhen === 'always') mentionSoundWhen = ui.mentionSoundWhen
}
api.storage.sync
  .get(['ui_settings'])
  .then((stored) => readMentionUi(stored?.ui_settings || {}))
  .catch(() => {})
if (!_onceGuardsMentions.mentionAudioStorageListener) {
  _onceGuardsMentions.mentionAudioStorageListener = true
  cleanup.addListener(api.storage.onChanged, (changes, area) => {
    if (area === 'sync' && changes.ui_settings?.newValue) readMentionUi(changes.ui_settings.newValue)
  })
}

// A highlight rule with "also notify me" counts as a mention without a heatsync
// login: it lands in the mentions tab, flashes the tab title and shows the
// desktop notice, exactly like an @you. Same gates as a real mention — the
// mentions switch, and a blocked or no-pings sender never pings. `verdict` is the row's
// evaluateFilterRules() result; own messages never get one.
function ruleAlertsMention(msg, verdict) {
  if (!verdict?.notify) return false
  if (!isEnabled('mentions')) return false
  return senderMayPing(msg)
}

// viaRule: the alert is a highlight rule's "also notify me", not an @you — the
// rule already played its own sound on arrival, so the mention ping stays out of it.
function notifyMention(msg, viaRule, tabId) {
  // Screen reader: the quiet "mentions only" mode says these and nothing else
  // (sr-announce.js). First, and whatever the window's focus — it is not a popup.
  srAnnounceMention(msg)
  // a muted tab: the line still lands in the mentions list and highlights, but nothing below fires
  if (isPingMuted({ tabId, platform: msg.platform || 'twitch', channel: msg.channel })) return
  // Always evaluate audio + title-flash even when system notif disabled — they
  // have their own gates. The original "return if notifs off" check killed the
  // tab-title flash for users who didn't want OS popups but did want a visual
  // cue. Each cue is independently configurable.
  const unfocused = !document.hasFocus()
  if (!viaRule && (unfocused || mentionSoundWhen === 'always')) playMentionPing(mentionSoundVolume)
  if (unfocused && mentionTitleFlash) _titleFlashStart(msg.user || '')
  if (!notificationsEnabled || !unfocused) return
  const channel = msg.channel ? ` in #${msg.channel}` : ''
  const title = `${msg.user}${channel}`
  const body = streamerPopupBody(msg.text.length > 200 ? `${truncateSafe(msg.text, 200)}...` : msg.text)
  resolveNotifIcon(msg.user, msg.platform, msg.avatar).then((icon) =>
    fireNotification(title, body, `hs-mention-${Date.now()}`, icon),
  )
}

async function notifyStreamEvent(channel, eventType, game, platform) {
  if (!notificationsEnabled) return
  if (document.hasFocus()) return
  let title, body
  if (eventType === 'stream:online') {
    title = t('mc_mn_went_live', [channel])
    body = game || ''
  } else if (eventType === 'stream:update') {
    title = t('mc_mn_switched_game', [channel])
    body = game || ''
  } else {
    return
  }
  // The one gate at delivery lives in the background (claimGoLiveToast): all channels or only
  // the picked ones, and one toast per channel per broadcast across every tab and the
  // background's own toast. Nothing shows without its yes.
  const gate = await safeSendMessage({
    type: 'golive_toast',
    platform: platform || 'twitch',
    channel,
    kind: eventType === 'stream:online' ? 'online' : 'update',
  }).catch(() => null)
  if (!gate?.ok) return
  // The event is about the streamer — show their pfp, not the logo.
  resolveNotifIcon(channel, platform, null).then((icon) =>
    // Click lands on the streamer's page: their tab if one is open, else a new one.
    fireNotification(title, body, `hs-stream-${channel}`, icon, () =>
      safeSendMessage({ type: 'focus_channel_tab', platform: platform || 'twitch', channel }),
    ),
  )
}

/**
 * Scan existing chat messages in DOM for mentions (on load)
 */
function scanExistingMentions() {
  const targets = getMentionTargets()
  if (!targets.length) {
    log('Cannot scan mentions - no username')
    return
  }

  // Twitch + Kick message selectors
  const messages = document.querySelectorAll('[data-a-target="chat-line-message"], #chatroom-messages [data-index]')

  let found = 0
  messages.forEach((msgEl) => {
    // Only check message text, not the full element (which includes sender name)
    const messageEl = msgEl.querySelector('[data-a-target="chat-message-text"], span.font-normal')
    const text = messageEl?.textContent || ''
    const textLower = text.toLowerCase()
    const matched = pingNames(targets).some((t) => mentionWordHit(textLower, t))
    if (matched) {
      const usernameEl = msgEl.querySelector('[data-a-target="chat-message-username"], button.inline.font-bold')
      const username = usernameEl?.textContent || 'unknown'
      // Skip own messages
      if (targets.includes(username.toLowerCase())) return
      // Skip blocked and no-pings senders — they don't get to seed the mentions buffer either.
      // Pass the platform like the live path does: a block scoped to one
      // platform only matches when it's supplied, so omitting it let a blocked
      // user's backlog message through on page load that live chat suppressed.
      // Which selector the row matched IS the platform — this scan covers both.
      const rowPlatform = msgEl.matches('[data-a-target="chat-line-message"]') ? 'twitch' : 'kick'
      if (!senderMayPing({ user: username, platform: rowPlatform })) return

      mentionsAdd({
        user: username,
        text: text,
        color: '#fff',
        channel: getCurrentChannel() || 'live',
        time: Date.now() - (messages.length - found) * 1000, // Approximate time
      })
      found++
    }
  })

  if (found > 0) {
    log('Found', found, 'existing mentions')
    updateTabIndicator('mentions')
  }
}

// A heatsync notification (background.js shapeHsNotif) as a row in the mentions
// tab: a reply to your post, an @ in a post, a fixed report. Rust shows the same in
// its notifs tab; the ext used to keep only the toolbar count.
const HS_NOTIF_KINDS = new Set(['reply', 'mention', 'feedback_fixed'])

// The mentions tab's one door. It holds the lines that name you (a chat line, or a sub notice with words) and the
// heatsync notifications above, and nothing else: a hot chat, a went-live, a raid, a follow, a whisper, a receipt
// is refused here, once, not denied type by type where it comes from. Rows go in by the chat's own clock (ordOf: a line that reached us long after it was sent takes the visual now, as in every room tab), so the list is
// in its final order when it arrives and opening the tab moves nothing. `true` = taken.
function mentionsAdd(msg) {
  const ok =
    msg && (msg.type === 'inline-notif' ? HS_NOTIF_KINDS.has(msg.kind) : !msg.type || msg.type === 'usernotice')
  if (!ok) return false
  sortedInsert(mentionsBuffer, msg)
  if (mentionsBuffer.length > MAX_BUFFER + 50) mentionsBuffer.splice(0, mentionsBuffer.length - MAX_BUFFER)
  return true
}

// what the tab on screen may draw: exactly what went in at the door (the newest is the last), and your own slash
// command's receipt, which answers what you just did and is no notification
function mentionsTabTakes(msg) {
  return msg?.type === 'cmd-receipt' || mentionsBuffer.lastIndexOf(msg) !== -1
}

// a taken line on the open tab: appended when it is the newest, else the render slots it in (insert-only, no row moves)
function mentionsShow(msg) {
  if (mentionsBuffer[mentionsBuffer.length - 1] === msg && appendMessage(msg, 'mentions')) return
  renderMessages('mentions')
}
function hsNotifText(d) {
  const who = d.anon ? `${t('mc_ircx_anonymous')}: ` : ''
  if (d.kind === 'reply') {
    const to = t(
      d.op === true ? 'mc_mention_reply_post' : d.op === false ? 'mc_mention_reply_reply' : 'mc_mention_reply_you',
    )
    return `${who}${d.text ? `${to}: ${d.text}` : to}`
  }
  if (d.kind === 'feedback_fixed') return d.text || t('mc_mention_fixed')
  return `${who}${d.text || t('mc_mention_in_post')}`
}

function hsNotifIn(d) {
  if (!isEnabled('mentions')) return
  const msg = {
    type: 'inline-notif',
    kind: d.kind,
    postId: d.id || '',
    text: hsNotifText(d),
    user: 'heatsync',
    platform: 'heatsync',
    channel: 'heatsync',
    time: d.time || Date.now(),
    id: `hsn-${d.time || Date.now()}-${d.id || ''}`,
  }
  if (!mentionsAdd(msg)) return
  persistMentions()
  notifyMention(msg)
  noteSeenEvent('mentions', msg.time)
  if (currentTab === 'mentions') {
    bumpSeen('mentions')
    hsNotifsRead()
    mentionsShow(msg)
  } else {
    updateTabIndicator('mentions')
  }
}

// the server marks them read for every device; rows stay, just no longer unread
function hsNotifsRead() {
  let any = false
  for (const m of mentionsBuffer) {
    if (m.type === 'inline-notif' && !m.read) {
      m.read = true
      any = true
    }
  }
  if (any) safeSendMessage({ type: 'notifs_read' })
}
