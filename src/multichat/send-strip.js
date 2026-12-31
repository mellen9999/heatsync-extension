// send-strip.js — where a line goes, on a tab whose send has two or more legs (several channels, or one channel on
// several platforms): a `[T] [K] [Y]` chip per leg at the box's left edge on the box's own line (reversed = the line goes
// there, dim = it does not), the words in the box ("send to name", "send to 2: name,
// poke", "reply to @bob in poke"), and the keys that switch it (alt+t steps to the tab's next channel,
// alt+shift+1..6 switches that chip). A click on a chip sends to that chat alone; ctrl, shift or cmd + click adds
// it to, or takes it out of, the send. Each chip's title has the full words. The rule is send-targets.js (the shared
// vectors); nothing here decides, it shows the answer and writes the person's choice. The one mechanism: there is
// no separate letters tag and no row of its own.
//
// No import/export: concatenated into the multichat bundle after send-targets.js (build.js MULTICHAT_MODULES).

/** how many chips have a key (alt+shift+1..6: a tab holds six channels at most) */
const STRIP_KEYS = 6

/**
 * The saved tab a live tab sends through: the page's own channel has no config entry, but a send from it goes by the
 * saved tab of the same twitch or kick name (input.js sendMessage), so that tab's chips are its chips.
 */
function liveTwinTab() {
  const live = typeof getLiveChannel === 'function' ? String(getLiveChannel() || '').toLowerCase() : ''
  return (
    (live && config.channels.find((c) => c.twitch?.toLowerCase() === live || c.kick?.toLowerCase() === live)) || null
  )
}

/** the open channel tab (the live tab: its saved twin) when its send has two or more legs, else null (the chips, their words and their keys are for those alone) */
function sendStripTab() {
  if (quoteState) return null
  const ch = currentTab === 'live' ? liveTwinTab() : config.channels.find((c) => c.id === currentTab)
  return ch && tabLegList(ch).length > 1 ? ch : null
}

/**
 * The chats the live tab reads lines from that no chip of the saved twin names, as chips: the page's own, and a kick or
 * auto-linked youtube chat that has said something. With no twin (`have` null) the page's own chat is the one the line
 * goes to (a send from the live tab goes there alone) and the rest are struck "read only here"; beside a twin, every
 * one is. [] when there is nothing to add (or, with no twin, only one chat is read).
 * @param {Set<string>|null} have the ids the twin's chips already hold
 * @returns {ReturnType<typeof tabSendChips>}
 */
function liveReadChips(have) {
  if (currentTab !== 'live' || quoteState || typeof getLivePlatformNames !== 'function') return []
  const names = getLivePlatformNames()
  const host = hostPlatform === 'yt' ? 'youtube' : hostPlatform === 'kick' ? 'kick' : 'twitch'
  const said = (list) => !!list?.length
  const ytName = typeof youtubeLinks !== 'undefined' ? youtubeLinks.get('__live_yt_auto__')?.channelName : ''
  const yt = typeof channelYtMessages !== 'undefined' && said(channelYtMessages.get('__live_yt_auto__'))
  const reads = {
    twitch:
      !!names.twitch && (host === 'twitch' || (typeof irc !== 'undefined' && said(irc?.getTail(names.twitch, 1)))),
    kick:
      !!names.kick && (host === 'kick' || (typeof kickChat !== 'undefined' && said(kickChat?.getTail(names.kick, 1)))),
    youtube: host === 'youtube' || yt,
  }
  if (!have && Object.values(reads).filter(Boolean).length < 2) return []
  const tab = {
    id: 'live',
    twitch: reads.twitch ? names.twitch : '',
    kick: reads.kick ? names.kick : '',
    youtube: reads.youtube ? `@${String(ytName || names.youtube || 'youtube').replace(/^@/, '')}` : '',
  }
  const ytOff = typeof ytLegIsOff === 'function' && ytLegIsOff('__live_yt_auto__')
  return tabSendChips(tab, { [host]: true }, { ytOff })
    .filter((c) => !have?.has(c.id))
    .map((c) => (have || c.id !== host ? { ...c, readOnly: true } : c))
}

/**
 * The tab's chips as they stand, and what an open reply decides: the leg it goes to (the channel of the line
 * answered) and whether it goes there alone.
 * @returns {{chips: ReturnType<typeof tabSendChips>, lock: {leg: string, alone: boolean, user: string}|null}}
 */
function sendStripState(ch) {
  const joined = tabJoinedLegs(ch)
  const answered = replyLegOf(replyState)
  const skip = legsSkipFor(ch, answered)
  const opts = { skip, live: liveLegsOf(ch), replyTo: answered || null }
  const forced = answered ? answeredSendLeg(Object.keys(joined), opts) || '' : ''
  const alone = !!forced && !!replyAloneLeg(Object.keys(joined), opts)
  return {
    chips: tabSendChips(ch, resolveSendTargets(ch.sendTargets, joined, opts), {
      skip,
      forced,
      alone,
      ytOff: typeof ytLegIsOff === 'function' && ytLegIsOff(ch.id),
    }),
    lock: forced ? { leg: forced, alone, user: String(replyState?.user || '').replace(/^@+/, '') } : null,
  }
}

/** the box's words for where the line goes ('' when the tab has one leg: it names its own, composerPlaceholder) */
function sendStripPlaceholder(ch) {
  if (!ch || tabLegList(ch).length < 2) return ''
  const { chips, lock } = sendStripState(ch)
  const words = tabTargetWords(chips)
  if (!words.n) return ''
  if (lock?.user) {
    const name = (c) =>
      chips.some((d) => d !== c && d.channel === c.channel) ? `${c.platform}:${c.channel}` : c.channel
    const to = chips.find((c) => c.id === lock.leg)
    const rest = chips.filter((c) => c.on && c.id !== lock.leg)
    if (!rest.length || lock.alone) return t('mc_ph_reply_in', [lock.user, to ? name(to) : words.text])
    return t('mc_ph_reply_many', [lock.user, to ? name(to) : '', rest.map(name).join(', ')])
  }
  return words.n > 1 ? t('mc_ph_send_to_many', [String(words.n), words.names]) : t('mc_ph_send_to', [words.text])
}

/** a chip's full words: the platform and channel it names, what it is now, what a click does, its key; a youtube channel not on air says so first */
const sendChipTitle = (c, i, chips, alone) =>
  c.readOnly
    ? `${c.offAir ? `${t('mc_social_yt_not_live')} · ` : ''}${t('mc_send_chip_read_only', [`${c.platform}:${c.channel}`])}`
    : c.offAir
      ? `${t('mc_social_yt_not_live')} · ${sendChipDoes(c, i, chips, alone)}`
      : sendChipDoes(c, i, chips, alone)
const sendChipDoes = (c, i, chips, alone) => {
  const key = i < STRIP_KEYS ? String(i + 1) : ''
  const name = (d) => `${d.platform}:${d.channel}`
  if (c.unlinked) return t('mc_send_chip_unlinked', [name(c)])
  if (alone) {
    return c.on ? t('mc_send_chip_reply', [name(c)]) : t('mc_send_chip_reply_off', [name(chips.find((d) => d.on) || c)])
  }
  if (c.locked) return t('mc_send_chip_reply', [name(c)])
  // a struck chip (not on air) keeps its old words: a click on it still turns it in or out beside the rest
  const struck = !!c.offAir
  if (c.on) {
    if (chips.filter((d) => d.on).length === 1) {
      return struck ? t('mc_send_chip_only', [name(c)]) : t('mc_send_chip_here_only', [name(c)])
    }
    return struck ? t('mc_send_chip_on', [name(c), key]) : t('mc_send_chip_here_on', [name(c), key])
  }
  return struck ? t('mc_send_chip_off', [name(c), key]) : t('mc_send_chip_here_off', [name(c), key])
}

/** paint the chips into `host`: patched in place while the same channels are there, so a chip the keyboard is on keeps its focus */
function paintSendStrip(host, chips, alone) {
  const ids = chips.map((c) => c.id).join(',')
  if (host.dataset.ids !== ids) {
    host.dataset.ids = ids
    host.textContent = ''
    host.setAttribute('role', 'group')
    host.setAttribute('aria-label', t('mc_send_to_lead'))
    for (const c of chips) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'hs-mc-send-chip'
      b.dataset.leg = c.id
      b.dataset.platform = c.platform
      host.appendChild(b)
    }
  }
  chips.forEach((c, i) => {
    const b = host.children[i]
    // the chip wears the platform's logo; a struck chip (a leg that cannot be sent on, a channel off air) keeps its
    // letters, because a line through an official logo would alter it
    const struck = c.unlinked || c.offAir || c.readOnly
    const mark = `${struck ? 'l' : 'g'}${c.num}`
    if (b.dataset.hsMark !== mark) {
      b.dataset.hsMark = mark
      if (struck) b.textContent = c.tile
      else b.innerHTML = platformMarkInner(platformMark(c.platform), { num: c.num })
    }
    b.dataset.tile = c.tile
    const cls = `hs-mc-send-chip ${c.on ? 'is-on' : 'is-off'}${c.locked ? ' is-locked' : ''}${c.unlinked ? ' is-unlinked' : ''}${c.offAir ? ' is-off-air' : ''}${c.readOnly ? ' is-read-only' : ''}`
    if (b.className !== cls) b.className = cls
    const pressed = String(c.on)
    if (b.getAttribute('aria-pressed') !== pressed) b.setAttribute('aria-pressed', pressed)
    const title = sendChipTitle(c, i, chips, alone)
    if (b.title !== title) {
      b.title = title
      b.setAttribute('aria-label', title)
    }
  })
}

/** draw the chips (or hide them): a channel tab whose send has two or more legs shows them, every other tab hides them. Cheap to call on every tick */
function updateSendStrip() {
  const host = document.getElementById('hs-mc-send-strip')
  if (!host) return
  const ch = sendStripTab()
  const state = ch ? sendStripState(ch) : null
  const lock = state?.lock || null
  // the live tab sends through its saved twin, but it also reads chats the twin does not hold: a chip each, read only
  const chips = [...(state?.chips || []), ...liveReadChips(state ? new Set(state.chips.map((c) => c.id)) : null)]
  if (!chips.length) {
    if (!host.hidden) host.hidden = true
    return
  }
  host.hidden = false
  if (!host.dataset.wired) {
    host.dataset.wired = '1'
    // a click must not take the caret out of the box: the next thing is typing
    // (pointerdown too: on touch the tap has moved focus, and dropped the keyboard, before a mousedown arrives)
    const keepCaret = (e) => {
      if (/** @type {HTMLElement} */ (e.target).closest?.('.hs-mc-send-chip')) e.preventDefault()
    }
    host.addEventListener('mousedown', keepCaret)
    host.addEventListener('pointerdown', keepCaret)
    host.addEventListener('click', (e) => {
      const b = /** @type {HTMLElement|null|undefined} */ (
        /** @type {HTMLElement} */ (e.target).closest?.('.hs-mc-send-chip')
      )
      // ctrl, shift or cmd adds (or takes out); a plain click sends here alone
      if (b && b.getAttribute('aria-disabled') !== 'true')
        toggleSendLeg(b.dataset.leg || '', !(e.ctrlKey || e.shiftKey || e.metaKey))
    })
    // a key typed on a chip is the box's own key
    host.addEventListener('keydown', (e) => {
      if (e.altKey && sendStripKey(e)) e.preventDefault()
    })
  }
  paintSendStrip(host, chips, !!lock?.alone)
  for (const b of host.children) {
    const locked = b.classList.contains('is-locked') && !b.classList.contains('is-unlinked')
    const dis = String(locked || !!lock?.alone)
    if (b.getAttribute('aria-disabled') !== dis) b.setAttribute('aria-disabled', dis)
  }
}

/** the tab's send choice with this one leg on and every other off */
const onlySendTargets = (ch, id) => Object.fromEntries(Object.keys(tabJoinedLegs(ch)).map((k) => [k, k === id]))

/**
 * A chip was pressed: `only` (a plain click) sends to that channel alone, else (ctrl, shift or cmd, or a key) it is
 * switched in or out beside the rest; a struck (not on air) chip is switched as it always was. At least one channel
 * stays on; one you are not logged in on says how to get in.
 */
function toggleSendLeg(id, only) {
  const ch = sendStripTab()
  const state = ch ? sendStripState(ch) : null
  const chip = state?.chips.find((c) => c.id === id)
  if (!ch || !state || !chip) {
    // a chat the live tab only reads: nothing switches, the words say why
    const read = liveReadChips(state ? new Set(state.chips.map((c) => c.id)) : null).find((c) => c.id === id)
    if (read) showToast(sendChipTitle(read, 0, [read], false), 'info')
    return !!read
  }
  const { chips, lock } = state
  if (chip.unlinked) {
    try {
      HsNotifs.emit(`leg-unlinked-${chip.platform}`, { tab: ch.id })
    } catch (_) {}
    return true
  }
  if (lock && (lock.alone || lock.leg === id)) {
    // a reply decides where it goes: say so, do not switch behind it
    showToast(t('mc_send_reply_only', [chips.find((c) => c.id === lock.leg)?.channel || '']), 'info')
    return true
  }
  const answered = replyLegOf(replyState)
  const opts = { skip: legsSkipFor(ch, answered), live: liveLegsOf(ch) }
  const solo = only && !chip.offAir
  if (solo && chip.on && chips.filter((c) => c.on).length === 1) return true
  const next = solo ? onlySendTargets(ch, id) : nextSendTargets(ch.sendTargets, tabJoinedLegs(ch), id, !chip.on, opts)
  if (!next) {
    showToast(t('mc_send_one_stays'), 'info')
    return true
  }
  ch.sendTargets = next
  saveConfig()
  updateInputPlaceholder()
  return true
}

/** alt+t: the tab sends to its next channel alone (stepping is "send to this one"); false when there is nowhere to step */
function cycleSendTarget() {
  if (quoteState) return false
  const ch = currentTab === 'live' ? liveTwinTab() : config.channels.find((c) => c.id === currentTab)
  if (!ch) return false
  const joined = tabJoinedLegs(ch)
  const { lock } = sendStripState(ch)
  if (lock?.alone) {
    showToast(t('mc_send_reply_only', [tabLegList(ch).find((l) => l.id === lock.leg)?.channel || '']), 'info')
    return true
  }
  const id = nextSendLeg(ch.sendTargets, joined, { skip: legsSkipFor(ch), live: liveLegsOf(ch) })
  if (!id) return false
  ch.sendTargets = onlySendTargets(ch, id)
  saveConfig()
  updateInputPlaceholder()
  const leg = tabLegList(ch).find((l) => l.id === id)
  showToast(t('mc_send_target_now', [leg ? `${leg.platform}:${leg.channel}` : id]), 'info')
  return true
}

/** the composer's own keys for the send choice; true = the key was one of them (the caller stops it) */
function sendStripKey(e) {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return false
  if (e.code === 'KeyT' && !e.shiftKey) return cycleSendTarget()
  const n = e.shiftKey ? /^Digit([1-6])$/.exec(e.code || '') : null
  if (!n) return false
  const ch = sendStripTab()
  const chip = ch ? sendStripState(ch).chips[Number(n[1]) - 1] : null
  return !!chip && toggleSendLeg(chip.id)
}
