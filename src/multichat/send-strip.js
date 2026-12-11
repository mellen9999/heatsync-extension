// send-strip.js — where a line goes, on a tab that holds extra channels: a chip per channel above the box (reversed =
// the line goes there, dim = it does not), the words in the box ("send to xqc", "send to 2: xqc, poke", "reply to
// @bob in poke"), and the keys that switch it (alt+t steps to the tab's next channel, alt+shift+1..6 switches that
// chip). The rule is send-targets.js (the shared vectors); nothing here decides, it shows the answer and writes the
// person's choice. A tab with no extra channels keeps the [TKY] tag (send-tag.js).
//
// No import/export: concatenated into the multichat bundle after send-tag.js (build.js MULTICHAT_MODULES).

/** how many chips have a key (alt+shift+1..6: a tab holds six channels at most) */
const STRIP_KEYS = 6

/** the open channel tab when it holds extra channels, else null (the strip, its placeholder and its keys are for those alone) */
function sendStripTab() {
  if (quoteState) return null
  const ch = config.channels.find((c) => c.id === currentTab)
  return ch && tabExtraLegs(ch).length ? ch : null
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
    chips: tabSendChips(ch, resolveSendTargets(ch.sendTargets, joined, opts), { skip, forced, alone }),
    lock: forced ? { leg: forced, alone, user: String(replyState?.user || '').replace(/^@+/, '') } : null,
  }
}

/** the box's words for where the line goes ('' when the tab has no extra channels: it names its own, composerPlaceholder) */
function sendStripPlaceholder(ch) {
  if (!ch || !tabExtraLegs(ch).length) return ''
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

const sendChipTitle = (c, i, chips, alone) => {
  const key = i < STRIP_KEYS ? String(i + 1) : ''
  if (c.unlinked) return t('mc_send_chip_unlinked', [`${c.platform}:${c.channel}`])
  if (alone) {
    return c.on
      ? t('mc_send_chip_reply', [c.channel])
      : t('mc_send_chip_reply_off', [chips.find((d) => d.on)?.channel || ''])
  }
  if (c.locked) return t('mc_send_chip_reply', [c.channel])
  if (c.on) {
    return chips.filter((d) => d.on).length === 1
      ? t('mc_send_chip_only', [c.channel])
      : t('mc_send_chip_on', [c.channel, key])
  }
  return t('mc_send_chip_off', [c.channel, key])
}

/** paint the chips into `host`: patched in place while the same channels are there, so a chip the keyboard is on keeps its focus */
function paintSendStrip(host, chips, alone) {
  const ids = chips.map((c) => c.id).join(',')
  if (host.dataset.ids !== ids) {
    host.dataset.ids = ids
    host.textContent = ''
    host.setAttribute('role', 'group')
    host.setAttribute('aria-label', t('mc_send_to_lead'))
    const lead = document.createElement('span')
    lead.className = 'hs-mc-send-lead'
    lead.textContent = t('mc_send_to_lead')
    host.appendChild(lead)
    for (const c of chips) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'hs-mc-send-chip'
      b.dataset.leg = c.id
      const tile = document.createElement('span')
      tile.className = `hs-mc-send-tile hs-mc-tag-${c.platform}`
      tile.textContent = c.tile
      b.append(tile, document.createTextNode(` ${c.channel}`))
      host.appendChild(b)
    }
    const note = document.createElement('span')
    note.className = 'hs-mc-send-note'
    note.setAttribute('role', 'status')
    host.appendChild(note)
  }
  const btns = host.querySelectorAll('.hs-mc-send-chip')
  chips.forEach((c, i) => {
    const b = btns[i]
    const cls = `hs-mc-send-chip ${c.on ? 'is-on' : 'is-off'}${c.locked ? ' is-locked' : ''}${c.unlinked ? ' is-unlinked' : ''}`
    if (b.className !== cls) b.className = cls
    const pressed = String(c.on)
    if (b.getAttribute('aria-pressed') !== pressed) b.setAttribute('aria-pressed', pressed)
    const title = sendChipTitle(c, i, chips, alone)
    if (b.title !== title) {
      b.title = title
      b.setAttribute('aria-label', `${c.platform} ${c.channel}: ${title}`)
    }
  })
  const on = chips.filter((c) => c.on)
  const note = /** @type {HTMLElement} */ (host.lastElementChild)
  const words = alone
    ? t('mc_send_reply_only', [on[0]?.channel || ''])
    : on.length > 1
      ? t('mc_send_many', [String(on.length)])
      : ''
  if (note.textContent !== words) note.textContent = words
  note.classList.toggle('is-many', !alone && on.length > 1)
}

/** draw the strip (or hide it): a channel tab with extra channels shows it, every other tab hides it. Cheap to call on every tick */
function updateSendStrip() {
  const host = document.getElementById('hs-mc-send-strip')
  if (!host) return
  const ch = sendStripTab()
  if (!ch) {
    if (!host.hidden) host.hidden = true
    return
  }
  const { chips, lock } = sendStripState(ch)
  host.hidden = false
  if (!host.dataset.wired) {
    host.dataset.wired = '1'
    // a click must not take the caret out of the box: the next thing is typing
    host.addEventListener('mousedown', (e) => {
      if (/** @type {HTMLElement} */ (e.target).closest?.('.hs-mc-send-chip')) e.preventDefault()
    })
    host.addEventListener('click', (e) => {
      const b = /** @type {HTMLElement|null|undefined} */ (
        /** @type {HTMLElement} */ (e.target).closest?.('.hs-mc-send-chip')
      )
      if (b && b.getAttribute('aria-disabled') !== 'true') toggleSendLeg(b.dataset.leg || '')
    })
  }
  paintSendStrip(host, chips, !!lock?.alone)
  for (const b of host.querySelectorAll('.hs-mc-send-chip')) {
    const locked = b.classList.contains('is-locked') && !b.classList.contains('is-unlinked')
    const dis = String(locked || !!lock?.alone)
    if (b.getAttribute('aria-disabled') !== dis) b.setAttribute('aria-disabled', dis)
  }
}

/** a chip was pressed: switch that channel. At least one channel stays on; one you are not logged in on says how to get in */
function toggleSendLeg(id) {
  const ch = sendStripTab()
  if (!ch) return false
  const { chips, lock } = sendStripState(ch)
  const chip = chips.find((c) => c.id === id)
  if (!chip) return false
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
  const next = nextSendTargets(ch.sendTargets, tabJoinedLegs(ch), id, !chip.on, opts)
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
  const ch = config.channels.find((c) => c.id === currentTab)
  if (!ch) return false
  const joined = tabJoinedLegs(ch)
  const { lock } = tabExtraLegs(ch).length ? sendStripState(ch) : { lock: null }
  if (lock?.alone) {
    showToast(t('mc_send_reply_only', [tabLegList(ch).find((l) => l.id === lock.leg)?.channel || '']), 'info')
    return true
  }
  const id = nextSendLeg(ch.sendTargets, joined, { skip: legsSkipFor(ch), live: liveLegsOf(ch) })
  if (!id) return false
  ch.sendTargets = Object.fromEntries(Object.keys(joined).map((k) => [k, k === id]))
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
