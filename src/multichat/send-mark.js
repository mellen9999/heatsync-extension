// The mark a line you sent leaves in the chat when it did not land (the site's red / yellow rail,
// client/components/chat-tile/send.js). A line that posts is simply the normal row its echo makes,
// so only the two bad endings need a row of their own:
//
//   refused      ✗  the platform said no, or the send failed outright: a red rail
//   unconfirmed  ?  nothing came back in time; it may have posted: a yellow rail
//
// The row is a synthetic notice (never archived) put through the same pipeline as every system
// row, so it scrolls, redraws and survives a tab switch. A late echo, or a retry, retires it.
// The toast with the retry button stays: this is the part that is still there afterwards.

// reasons that mean "we do not know", not "it was refused"
const SEND_MARK_UNCONFIRMED = new Set(['no_echo', 'kick_unconfirmed', 'send_not_confirmed', 'bridge_timeout'])

/** the words for why a send failed, in the viewer's language (the toast and the row say the same) */
function sendFailWhy(reason, platforms) {
  const key = {
    auth_failed: 'mc_notif_r_auth_failed',
    // a twitch login that was never made (leg-unlinked.js twitchFailReason): the same words as the way in
    twitch_not_logged_in: 'mc_notif_login_twitch',
    no_user: 'mc_notif_r_no_user',
    connect_failed: 'mc_notif_r_connect_failed',
    send_failed: 'mc_notif_r_send_failed',
    kick_not_logged_in: 'mc_notif_r_kick_not_logged_in',
    no_kick_tab: 'mc_notif_r_no_kick_tab',
    kick_bridge_timeout: 'mc_notif_r_kick_bridge_timeout',
    no_channel: 'mc_notif_r_no_channel',
    // not worded as a failure: kick may well have posted it (kick-send.js KICK_SEND_TIMEOUT_MS)
    kick_unconfirmed: 'mc_notif_r_kick_unconfirmed',
    'missing params': 'mc_notif_r_missing_params',
    no_youtube_tab: 'mc_yt_send_no_tab',
    // heatsync's own youtube route said why it could not post with no tab on the stream (06-message-gate.js)
    yt_not_linked: 'mc_yt_send_not_linked',
    yt_needs_post_permission: 'mc_yt_send_needs_post_permission',
    yt_not_live: 'mc_yt_send_not_live',
    yt_chat_disabled: 'mc_yt_send_chat_off',
    yt_quota_exhausted: 'mc_yt_send_quota_exhausted',
    yt_rate_limited: 'mc_yt_send_rate_limited',
    // a youtube send heatsync answered with no session: the one platform this code is read for
    yt_auth_required: 'mc_yt_send_login',
    // a youtube tab whose chat never answered, in a browser with no youtube login: the cause is the login
    yt_not_logged_in: 'mc_yt_send_login',
    // the line's youtube stream is not known yet, so there is nowhere to send it; or the tab's chat frame never answered
    no_video: 'mc_yt_send_open_stream',
    no_chat_frame: 'mc_yt_send_bridge_timeout',
    no_input: 'mc_notif_r_no_input',
    chat_disabled: 'mc_notif_r_chat_disabled',
    send_disabled: 'mc_notif_r_send_disabled',
    send_not_confirmed: 'mc_notif_r_send_not_confirmed',
    bridge_timeout: 'mc_notif_r_bridge_timeout',
  }[reason]
  if (key) return t(key)
  const str = String(reason || '')
  if (str === 'no_echo') {
    // name the platform(s) that never confirmed: a kick or yt no-echo used to blame twitch
    const plat = (platforms || []).map((p) => (p === 'yt' ? 'youtube' : p)).join('+')
    return t('mc_notif_r_no_echo', [plat || t('mc_notif_r_platform')])
  }
  if (str.startsWith('chat_restricted')) {
    // "chat_restricted:<yt's human reason>": surface yt's own words
    const detail = str.includes(':') ? str.slice(str.indexOf(':') + 1).toLowerCase() : ''
    return detail ? t('mc_notif_r_restricted_detail', [detail]) : t('mc_notif_r_restricted')
  }
  // the browser's own words for a fetch that never left (no network): the existing "connection failed", not a raw error
  if (/failed to fetch|networkerror|load failed/i.test(str)) return t('mc_notif_r_connect_failed')
  // a line owed only to youtube: a code of its own that has no words here reads as youtube's plain failure (and
  // yt_auth_required's twin 'auth_required' as its sign-in), never as a bare code; a sentence stays as it came
  if (str && platforms?.length && platforms.every((p) => p === 'yt') && /^[\w:-]+$/.test(str))
    return typeof youtubeSendErrorMessage === 'function' ? youtubeSendErrorMessage(str) : str
  return str || t('mc_notif_r_unknown')
}

/** 'refused' | 'unconfirmed' */
function sendMarkKind(reason) {
  return SEND_MARK_UNCONFIRMED.has(String(reason)) ? 'unconfirmed' : 'refused'
}

/** the row's own words: its mark, then why, then what you said */
function sendMarkText(kind, why, text, legs) {
  const snippet = String(text || '').slice(0, 60) + (String(text || '').length > 60 ? '…' : '')
  const where = legs ? `${legs} · ` : ''
  return `${kind === 'refused' ? '✗' : '?'} ${where}${t('mc_notif_pending_line', [why, snippet])}`
}

/** "kick, youtube": the legs of a send, the way the rows and the menu name them */
function sendLegNames(legs) {
  return [...legs].map((p) => (p === 'yt' ? 'youtube' : p)).join(', ')
}

/** the legs a send still owes: the ones that never confirmed, else all it went to */
function sendOwedLegs(entry) {
  return entry.awaiting?.size ? [...entry.awaiting] : [...(entry.platforms || [])]
}

/**
 * Put the mark in the chat of the room the line went to. Twitch rooms through the irc client,
 * kick through its buffer; a youtube-only send has no room of either, so its row goes in the youtube
 * feed of the tab it was typed in (the buffer the tab draws from, so a repaint keeps it).
 * @param {{ synthId: string, text: string, channel: string, platforms?: Iterable<string>, markId?: string, legs?: Array<{ id: string, platform: string }>, markYtFeed?: string }} entry
 * @param {string} reason
 * @returns {string} the row's id ('' when no room could take it)
 */
function injectSendMark(entry, reason) {
  try {
    const ch = String(entry.channel || '')
      .toLowerCase()
      .replace(/^#/, '')
    if (!ch) return ''
    const kind = sendMarkKind(reason)
    const owed = sendOwedLegs(entry)
    const why = sendFailWhy(reason, owed)
    // a merged line names the leg that did not land; a one-platform line has only one it could be
    const legs = entry.merged || (entry.platforms?.length || 0) > 1 ? sendLegNames(owed) : ''
    const id = `hs-synth-send-${kind}-${entry.synthId}`
    const text = sendMarkText(kind, why, entry.text, legs)
    const m = {
      type: 'notice',
      noticeType: kind === 'refused' ? 'hs_send_refused' : 'hs_send_unconfirmed',
      sendMark: kind,
      user: 'system',
      text,
      systemMsg: text,
      color: '#ffffff',
      badges: '',
      channel: ch,
      time: Date.now(),
      id,
      isSynthetic: true,
    }
    if (typeof irc !== 'undefined' && irc?.channels?.has(ch)) {
      irc._handleMsg?.(m)
      return id
    }
    const buf = typeof kickChat !== 'undefined' ? kickChat?.channels?.get(ch) : null
    if (buf) {
      buf.push({ ...m, platform: 'kick' })
      kickChat.emit('message', { ...m, platform: 'kick' })
      return id
    }
    // a line owed only to youtube: the tab's youtube feed (an extra leg's own feed when the send named one)
    if (owed.includes('yt') && typeof commitPacedYtMsg === 'function') {
      const leg = entry.legs?.find((l) => l.platform === 'yt')?.id
      const key = leg && leg !== 'youtube' ? leg : String(entry.channel)
      commitPacedYtMsg(key, { ...m, user: '', platform: 'youtube', channel: 'youtube' })
      entry.markYtFeed = key
      return id
    }
  } catch (_) {}
  return ''
}

/** the line posted after all, or is being sent again: its mark stops being true */
function retireSendMark(entry) {
  const id = entry?.markId
  if (!id) return
  entry.markId = ''
  try {
    const ch = String(entry.channel || '')
      .toLowerCase()
      .replace(/^#/, '')
    const held = (typeof irc !== 'undefined' ? irc?.getMessages?.(ch) : null) || []
    const row = held.find((m) => m.id === id)
    if (row) row.resolved = true
    const kb = typeof kickChat !== 'undefined' ? kickChat?.channels?.get(ch) : null
    const krow = kb?.getAll?.().find((m) => m.id === id)
    if (krow) krow.resolved = true
    const yrow = entry.markYtFeed ? channelYtMessages?.get(entry.markYtFeed)?.find((m) => m.id === id) : null
    if (yrow) yrow.resolved = true
    const safe = CSS.escape ? CSS.escape(id) : id.replace(/"/g, '\\"')
    const el = document.querySelector(`.hs-mc-msg[data-msg-id="${safe}"]`)
    if (el) removeRow(el)
  } catch (_) {}
}

/**
 * The row menu of a failed-send row: one item that sends the line again to the leg(s) that never
 * landed, and only those (retryPendingSend: the legs that posted are not asked again, the same send
 * id keeps the relay claim). null for any other row, so the ordinary menu logic is untouched.
 * @param {HTMLElement} row
 * @returns {{ header: string, items: { label: string, fn: () => void }[] } | null}
 */
function sendMarkMenu(row) {
  const m = /^hs-synth-send-(?:refused|unconfirmed)-(.+)$/.exec(row?.dataset?.msgId || '')
  if (!m) return null
  const synthId = m[1]
  const entry = pendingSends.get(synthId)
  if (!entry || entry.state !== 'failed') return null
  const where = sendLegNames(sendOwedLegs(entry))
  const follow = followLinkOfSend(entry.sendId) // refused for followers-only: the page to follow on
  return {
    header: where,
    items: [
      {
        label: t('mc_send_again_item', [where]),
        fn: () => retryPendingSend(synthId),
      },
      ...(follow ? [{ label: follow.label, fn: () => window.open(follow.url, '_blank', 'noopener,noreferrer') }] : []),
    ],
  }
}

/**
 * An extra channel's send was refused: it stays a failed send of its own (same send id), naming that channel,
 * so its retry goes there and nowhere else. A room that can show a row gets one (the row is the cue); a
 * youtube channel has no room, so it gets the retry notification.
 * @param {{sendId: string, text: string}} line
 * @param {{id: string, platform: string, channel: string}} leg
 * @param {any} result
 */
function markRestLegFailed(line, leg, result) {
  const platform = leg.platform === 'youtube' ? 'yt' : leg.platform
  const id = registerPendingSend({
    sendId: line.sendId,
    text: line.text,
    channel: leg.channel,
    platforms: [platform],
    replyParentId: null,
    replyUser: null,
    legs: [{ id: leg.id, platform, channel: leg.channel }],
  })
  pendingSends.get(id).merged = true
  const why = result === 'queued' ? 'auth_failed' : typeof result === 'string' && result ? result : 'send_failed'
  markPendingFailed(id, why, { quiet: platform !== 'yt' })
}
