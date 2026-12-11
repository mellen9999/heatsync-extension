// tab-legs.js — a tab's extra channels, as the panel reads them.
//
// A tab holds one channel per platform (its twitch, kick and youtube: the PRIMARIES) and may carry `more`: an
// ordered list of one-key objects, `[{twitch:"x"},{kick:"y"},{youtube:"z"}]`, six legs in all and two of them
// youtube. shared/tab-legs.ts owns the data rules (the shared vectors, run by tests/tab-legs-vectors.test.js; the
// bundle names it `hsTabLegs`). This file turns a tab into what the join, the row, the strip and the send ask:
// which extra legs a platform has, which leg a row came from, what number its tile wears. A tab with no extras
// answers from the first line of each function and allocates nothing.
//
// A leg is one channel. A primary's id is its platform (`twitch`); an extra's id is its leg key (`twitch:forsen`).
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES) after send-targets.js.

/** @type {any[]} */
const TAB_NO_LEGS = []
// one reading per tab object, until its list or its primaries change (a list is replaced, never edited in place)
const TAB_LEG_READ = new WeakMap()

/** the correlation id an extra youtube leg subscribes under: the tab's id, then `~y` and the leg's number (2 = the second) */
const ytLegId = (tabId, n) => `${tabId}~y${n}`
/** `tab~y2` → `tab`; a plain id comes back as it is. Every youtube feed names a TAB by this, never by the buffer's own key */
function ytTabOf(id) {
  const i = typeof id === 'string' ? id.lastIndexOf('~y') : -1
  return i > 0 && /^\d$/.test(id.slice(i + 2)) ? id.slice(0, i) : id
}
/** is this youtube buffer id an extra leg's */
const ytIsLegId = (id) => typeof id === 'string' && ytTabOf(id) !== id

/** what a youtube row of an extra leg's feed is read by: the key its emotes are filed under and its leg's key; null for any other feed */
function ytLegRead(feedId) {
  if (!ytIsLegId(feedId)) return null
  const tab = config.channels.find((c) => c.id === ytTabOf(feedId))
  const leg = tab && tabExtraLegs(tab).find((l) => ytLegId(tab.id, l.n) === feedId)
  return { emote: String(feedId).toLowerCase(), leg: leg ? leg.key : '' }
}

/**
 * The extra legs of a tab, in order, numbered per platform (the primary is 1, so the first extra of a platform is 2).
 * `value` is the leg as stored (a youtube leg may be a url, a handle or a channel id); `channel` is what the panel
 * names it by (a login, a slug, or the youtube @handle / channel id).
 * @param {{id?: string, twitch?: string, kick?: string, youtube?: string, more?: unknown}|null|undefined} ch
 * @returns {ReadonlyArray<{platform: 'twitch'|'kick'|'youtube', value: string, key: string, channel: string, n: number, id: string}>}
 */
function tabExtraLegs(ch) {
  const more = ch?.more
  if (!ch || !Array.isArray(more) || !more.length) return TAB_NO_LEGS
  const sig = `${ch.twitch || ''}|${ch.kick || ''}|${ch.youtube || ''}|${ch.id || ''}`
  const held = TAB_LEG_READ.get(ch)
  if (held && held.more === more && held.sig === sig) return held.out
  // against the primaries it sits beside: an extra that repeats one is not a second leg
  const list = hsTabLegs.cleanMore({ twitch: ch.twitch, kick: ch.kick, youtube: ch.youtube, more })
  const count = { twitch: 1, kick: 1, youtube: 1 }
  const out = []
  for (const item of list) {
    const platform = item && Object.keys(item)[0]
    if (!(platform in count)) continue
    const value = String(item[platform] || '').trim()
    const key = hsTabLegs.legKey(platform, value)
    if (!key) continue
    const n = ++count[platform]
    out.push({
      platform,
      value,
      key,
      n,
      channel: platform === 'youtube' ? hsTabLegs.ytLegKey(value) : value.toLowerCase(),
      id: key,
    })
  }
  TAB_LEG_READ.set(ch, { more, sig, out })
  return out
}

/** the extra legs of one platform */
function tabExtraOn(ch, platform) {
  const all = tabExtraLegs(ch)
  return all.length ? all.filter((l) => l.platform === platform) : TAB_NO_LEGS
}

/** the platforms a tab reads two or more channels of (primary + extras): where a row's tile wears a number */
function tabMultiPlatforms(ch) {
  const extras = tabExtraLegs(ch)
  if (!extras.length) return TAB_NO_LEGS
  const have = { twitch: ch.twitch ? 1 : 0, kick: ch.kick ? 1 : 0, youtube: ch.youtube ? 1 : 0 }
  for (const l of extras) have[l.platform]++
  return Object.keys(have).filter((p) => have[p] > 1)
}

/** the platform a row speaks for: twitch rows carry none, `yt` is youtube, and a line sent through heatsync is read by where it went out */
function tabRowPlatform(m) {
  const p = m?.platform === 'heatsync' ? m._srcPlatform || m.sentHost : m?.platform
  return !p ? 'twitch' : p === 'yt' ? 'youtube' : p
}

/**
 * The extra leg a row came from, or null for a primary's (a row with no channel of its own is the primary's: every
 * row written before extras existed, and any row the platform never stamped). A youtube row of an extra leg names
 * its buffer in `_leg` (social.js); a twitch or kick row names its channel.
 */
function tabRowLeg(ch, m) {
  const extras = tabExtraLegs(ch)
  if (!extras.length || !m) return null
  if (typeof m._leg === 'string' && m._leg) return extras.find((l) => l.key === m._leg) || null
  if (typeof m.channel !== 'string' || !m.channel) return null
  const platform = tabRowPlatform(m)
  if (platform === 'youtube') return null
  const key = hsTabLegs.legKey(platform, m.channel)
  return (key && extras.find((l) => l.key === key)) || null
}

/** the tile's number for a row: '' when its platform has one leg in this tab, else the leg's (primary 1) */
function tabLegNumber(ch, m) {
  const multi = tabMultiPlatforms(ch)
  if (!multi.length || !multi.includes(tabRowPlatform(m))) return ''
  return String(tabRowLeg(ch, m)?.n || 1)
}

/** the tile's hover text for a numbered row: the platform and the channel it came from, whole */
function tabLegTitle(ch, m) {
  const leg = tabRowLeg(ch, m)
  const platform = tabRowPlatform(m)
  const name = leg
    ? leg.channel
    : platform === 'twitch'
      ? ch.twitch
      : platform === 'kick'
        ? ch.kick
        : hsTabLegs.ytLegKey(ch.youtube)
  return `${platform} · ${name || ''}`
}

/** ` +N` for a tab's title when it has N extra legs; '' for none */
function tabMoreSuffix(ch) {
  const n = tabExtraLegs(ch).length
  return n ? ` +${n}` : ''
}

/**
 * Every leg of a tab as the composer names it, in the tab's order: twitch, kick, youtube, then the extras as
 * written. A tab with no extras answers its (up to three) primaries.
 * @returns {Array<{id: string, platform: 'twitch'|'kick'|'youtube', channel: string, extra: boolean, n: number, value?: string}>}
 */
function tabLegList(ch) {
  /** @type {any[]} */
  const out = []
  if (ch?.twitch) out.push({ id: 'twitch', platform: 'twitch', channel: String(ch.twitch), extra: false, n: 1 })
  if (ch?.kick) out.push({ id: 'kick', platform: 'kick', channel: String(ch.kick), extra: false, n: 1 })
  if (ch?.youtube) {
    const name = hsTabLegs.ytLegKey(ch.youtube).replace(/^@/, '')
    out.push({ id: 'youtube', platform: 'youtube', channel: name, extra: false, n: 1 })
  }
  for (const l of tabExtraLegs(ch)) {
    const channel = l.platform === 'youtube' ? hsTabLegs.ytLegKey(l.value).replace(/^@/, '') : l.channel
    out.push({ id: l.key, platform: l.platform, channel, extra: true, n: l.n, value: l.value })
  }
  return out
}

/** the leg ids a tab is joined to, as send-targets.js reads them: `{twitch: true, 'twitch:forsen': true}` */
function tabJoinedLegs(ch) {
  const out = { twitch: !!ch?.twitch, kick: !!ch?.kick, youtube: !!ch?.youtube }
  for (const l of tabExtraLegs(ch)) out[l.key] = true
  return out
}

/** the id of the leg a row came from: its extra leg's key, else its platform (the primary); '' when the row says none */
function tabRowLegId(ch, m) {
  if (!m) return ''
  return tabRowLeg(ch, m)?.key || tabRowPlatform(m)
}

/** is this row's channel one of the entry tab's EXTRA channels on that platform (so a mod action acts there, not in the primary) */
function tabRowOnLeg(entry, platform, channel) {
  const side = platform === 'kick' ? 'kick' : 'twitch'
  const lc = String(channel || '').toLowerCase()
  return !!entry && !!lc && tabExtraLegs(entry).some((l) => l.platform === side && l.channel === lc)
}

/** the youtube feed id a row of an extra youtube channel was read from (its stream's own buffer), '' for any other row */
function tabRowYtFeed(row) {
  const key = row?.dataset?.msgLeg
  if (!key || !key.startsWith('youtube:')) return ''
  const ch = config.channels.find((c) => c.id === currentTab)
  const leg = ch && tabExtraLegs(ch).find((l) => l.key === key)
  return leg ? ytLegId(ch.id, leg.n) : ''
}

/**
 * A typed mod command (resolveTypedModChannel's answer) in a tab holding extra channels: it acts in the one channel the
 * tab sends to, in that channel's platform alone. null = the tab sends to several channels (the command names none).
 * A tab with no extras, or a youtube channel, keeps the answer as it came.
 */
function tabSlashLeg(mc) {
  const ch = mc?.entry
  if (!ch || !tabExtraLegs(ch).length) return mc
  const on = sendLegsOf(ch, '')
  const legs = tabLegList(ch).filter((l) => on[l.id])
  if (legs.length > 1) return null
  const l = legs[0]
  if (!l || l.platform === 'youtube') return mc
  return l.platform === 'kick'
    ? { ...mc, channel: l.channel, twitch: null, kick: l.channel, platform: 'kick' }
    : { ...mc, channel: l.channel, twitch: l.channel, kick: null, platform: undefined }
}

/** the id of the leg a reply answers (`replyState`: {platform, channel}), in the tab it is typed in */
function tabReplyLegId(ch, rs) {
  if (!rs) return ''
  const platform = rs.platform === 'yt' ? 'youtube' : rs.platform || 'twitch'
  const extras = tabExtraLegs(ch)
  if (!extras.length || platform === 'youtube') return platform === 'youtube' ? rs.leg || 'youtube' : platform
  const key = hsTabLegs.legKey(platform, rs.channel)
  return (key && extras.find((l) => l.key === key)?.key) || platform
}

/**
 * How a status line names a leg: its platform, or `platform:channel` when the tab has two or more of that platform
 * (the platform alone would not say which).
 */
function tabLegLabel(ch, leg) {
  return tabLegList(ch).filter((l) => l.platform === leg.platform).length > 1
    ? `${leg.platform}:${leg.channel}`
    : leg.platform
}

/** the platform a leg id belongs to (`twitch:forsen` → `twitch`) */
const tabLegPlatform = (id) => String(id).split(':', 1)[0]

/**
 * A tab's send choice kept to the channels it is joined to now. A channel that leaves a tab takes its place in the
 * choice with it (back, it is a new channel, off until chosen); a choice with nothing left on is no choice.
 * @returns {Record<string, boolean>|undefined}
 */
function tabKeepChoice(sendTargets, joined) {
  if (!sendTargets) return undefined
  /** @type {Record<string, boolean>} */
  const out = {}
  let on = false
  for (const id of Object.keys(sendTargets)) {
    if (!joined?.[id]) continue
    out[id] = sendTargets[id] === true
    on ||= out[id]
  }
  return on ? out : undefined
}

/**
 * Which channel each platform's send goes to when the choice is leg ids: the first leg of a platform that is on
 * (the primary when it is on) is that platform's slot, and any further legs on are `rest`, sent besides it.
 * @param {any} ch the tab
 * @param {Record<string, boolean>} on resolveSendTargets' answer (every joined leg id, on or off)
 * @returns {{slot: Record<string, {id: string, platform: string, channel: string, value: string, n: number}|null>, rest: Array<{id: string, platform: string, channel: string, value: string, n: number}>}}
 */
function tabPickSendLegs(ch, on) {
  /** @type {Record<string, any>} */
  const slot = { twitch: null, kick: null, youtube: null }
  const rest = []
  for (const l of tabLegList(ch)) {
    if (!on[l.id]) continue
    const value = l.extra ? l.value : l.platform === 'youtube' ? ch.youtube : l.channel
    const leg = { id: l.id, platform: l.platform, channel: l.channel, value, n: l.n }
    if (!slot[l.platform]) slot[l.platform] = leg
    else rest.push(leg)
  }
  return { slot, rest }
}

/**
 * The room (emote cache key) of every channel a line goes to, per platform: the slot's first, then the rest of that
 * platform in the tab's order. One room stays a plain key; none is ''. This is the `legs` of lawShip / lawSendCtx.
 * @param {{slot: Record<string, any>, rest: any[]}} pick tabPickSendLegs' answer
 */
function tabSendRooms(pick) {
  const key = (l) => (l.platform === 'youtube' ? lawYtKey(l.value) : l.channel)
  const out = {}
  for (const p of ['twitch', 'kick', 'youtube']) {
    const rooms = [pick.slot[p], ...pick.rest.filter((l) => l.platform === p)].filter(Boolean).map(key).filter(Boolean)
    out[p] = rooms.length > 1 ? rooms : rooms[0] || ''
  }
  return out
}

/**
 * A retry that names the exact channels that failed: those legs on, every other off. A channel that has since left the
 * tab is dropped; none left = null (the line goes nowhere, never to some other channel).
 * @param {any} ch the tab
 * @param {Set<string>} ids leg ids (a primary's platform, an extra channel's key)
 * @returns {Record<string, boolean>|null}
 */
function tabRetryExact(ch, ids) {
  /** @type {Record<string, boolean>} */
  const out = { twitch: false, kick: false, youtube: false }
  let any = false
  for (const l of tabLegList(ch)) {
    out[l.id] = ids.has(l.id)
    if (out[l.id]) any = true
  }
  return any ? out : null
}

/**
 * A retry names platforms (the legs that never confirmed); with extra channels it goes where the tab sends now on
 * those platforms, and a platform it sends nowhere on now goes to its primary.
 * @param {any} ch the tab
 * @param {Set<string>} only the platforms to send on ('yt' is youtube)
 * @param {Record<string, boolean>} now sendLegsOf(ch): the legs the tab sends to now
 * @returns {Record<string, boolean>} every joined leg id, on or off
 */
function tabRetryLegs(ch, only, now) {
  const want = new Set([...only].map((p) => (p === 'yt' ? 'youtube' : p)))
  /** @type {Record<string, boolean>} */
  const out = { twitch: false, kick: false, youtube: false }
  const legs = tabLegList(ch)
  for (const l of legs) out[l.id] = want.has(l.platform) && !!now[l.id]
  for (const p of want)
    if (!legs.some((l) => l.platform === p && out[l.id]) && legs.some((l) => l.id === p)) out[p] = true
  return out
}

/**
 * A tab's viewers: every live channel it holds, summed (the site's tab card: tab-live-card.js fetchTabLiveInfo).
 * Each leg is asked its own /api/live/info; a leg that is not live or does not answer adds nothing.
 * @param {any} ch the tab
 * @param {(path: string) => Promise<any>} doFetch path -> parsed body or null
 * @returns {Promise<{viewers: number, live: number}>}
 */
async function tabViewerSum(ch, doFetch) {
  const asks = tabLegList(ch).map(async (l) => {
    const channel = l.platform === 'youtube' ? String(l.channel).replace(/^@/, '') : l.channel
    try {
      const info = await doFetch(
        `/api/live/info?platform=${l.platform}&channel=${encodeURIComponent(String(channel).toLowerCase())}`,
      )
      return info?.isLive ? Number(info.viewerCount) || 0 : -1
    } catch {
      return -1
    }
  })
  let viewers = 0
  let live = 0
  for (const n of await Promise.all(asks)) {
    if (n < 0) continue
    viewers += n
    live++
  }
  return { viewers, live }
}

/** the video id a send to an extra youtube channel names: its own stream's, as its feed learned it (never the tab's) */
function tabYtLegVideoId(ch, leg) {
  const vid = typeof youtubeLinks !== 'undefined' ? youtubeLinks.get(ytLegId(ch.id, leg.n))?.videoId : ''
  return /^[\w-]{11}$/.test(vid || '') ? vid : extractYoutubeVideoId(leg.value)
}

/**
 * The chips of a tab's send strip: one per channel, each wearing the row's own tile ([T] for a lone channel of a
 * platform, [T2] when the tab holds two or more), on when the line goes there.
 * @param {any} ch the tab
 * @param {Record<string, boolean>} on every joined leg id → the line goes there
 * @param {{skip?: Set<string>|null, forced?: string, alone?: boolean}} [o] skip = legs this account cannot send on;
 *   forced = the leg a reply goes to; alone = the reply goes there and nowhere else
 */
function tabSendChips(ch, on, o = {}) {
  const legs = tabLegList(ch)
  const per = {}
  for (const l of legs) per[l.platform] = (per[l.platform] || 0) + 1
  return legs.map((l) => ({
    id: l.id,
    platform: l.platform,
    tile: `[${l.platform[0].toUpperCase()}${per[l.platform] > 1 ? l.n : ''}]`,
    channel: l.channel,
    on: !!on[l.id],
    unlinked: !!(o.skip?.has(l.id) || o.skip?.has(l.platform)),
    locked: !!o.alone || (!!o.forced && o.forced === l.id),
  }))
}

/**
 * The words that name where a line goes: one channel as its name, several as "2: xqc, poke". A channel name two
 * targets share (the same name on twitch and kick) carries its platform.
 */
function tabTargetWords(chips) {
  const on = chips.filter((c) => c.on)
  const names = on.map((c) =>
    on.filter((d) => d.channel === c.channel).length > 1 ? `${c.platform}:${c.channel}` : c.channel,
  )
  return {
    n: on.length,
    names: names.join(', '),
    text: on.length > 1 ? `${on.length}: ${names.join(', ')}` : names[0] || '',
  }
}

// ---- opening and closing a tab's extra channels ----
//
// One reconciler: what the saved tabs ask for (each tab's `more`) against what this page has opened. It runs wherever
// the tab list can change (saveConfig, a sync or another tab's write, the first join of a page), so an add, a remove
// and an edit all land the same way and none of them has to remember the legs. A twitch or kick leg joins that
// platform's room like a primary (the room is shared: a channel two tabs read is joined once). A youtube leg
// subscribes under its own id (`tab~y2`), so its feed, status and watchdog are a channel of their own; the tab
// reads it through its id (ytTabOf).

const _legsOpen = new Map() // open key → what to undo

function reconcileLegs() {
  if (typeof config === 'undefined' || !Array.isArray(config?.channels) || !irc) return
  const want = new Map()
  for (const ch of config.channels) {
    for (const l of tabExtraLegs(ch)) {
      const k = l.platform === 'youtube' ? `y|${ytLegId(ch.id, l.n)}|${l.value}` : l.key
      if (!want.has(k)) want.set(k, { tab: ch, leg: l })
    }
  }
  // closed first: a leg that moved parts, then the same pass opens what is new
  for (const [k, undo] of [..._legsOpen]) {
    if (want.has(k)) continue
    _legsOpen.delete(k)
    try {
      undo()
    } catch (_) {}
  }
  for (const [k, { tab, leg }] of want) {
    if (_legsOpen.has(k)) continue
    const undo = openLeg(tab, leg)
    if (undo) _legsOpen.set(k, undo)
  }
}

/** Join one extra leg; the function that undoes it, or null when it could not be opened (a gate off, a client not up yet). */
function openLeg(tab, leg) {
  if (leg.platform === 'twitch') {
    if (!isEnabled('irc-twitch') || !irc) return null
    trackJoin(tab.id, irc.join(leg.channel))
    joinExtraChannel('twitch', leg.channel)
    return () => mcLeaveUnshown('twitch', leg.channel, config.channels)
  }
  if (leg.platform === 'kick') {
    if (!isEnabled('chat-kick') || !kickChat) return null
    trackJoin(tab.id, kickChat.join(leg.channel))
    return () => mcLeaveUnshown('kick', leg.channel, config.channels)
  }
  if (gateAtBoot('chat-youtube') === false) return null
  const id = ytLegId(tab.id, leg.n)
  youtubeLinks.set(id, { url: leg.value, videoId: '', channelName: '' })
  ytSubscribedUrls.set(id, leg.value)
  ytChanLastSeen.set(id, Date.now())
  ytSubscribe(id, leg.value, id)
  return () => {
    const link = youtubeLinks.get(id)
    chrome.runtime
      .sendMessage({ type: 'youtube_ws_unsubscribe', videoId: link?.videoId || '', url: leg.value, channelId: id })
      .catch(() => {})
    youtubeLinks.delete(id)
    ytChanLastSeen.delete(id)
    ytChanRejoinAttempts.delete(id)
    ytSubscribedUrls.delete(id)
    channelYtMessages.delete(id)
  }
}

/**
 * Every message list the open tab reads chatters from: the tab's own channel (twitch, kick, youtube) and each
 * extra channel's (a twitch/kick extra by its room, a youtube extra by the feed its stream is read under).
 * @returns {any[][]} oldest first within each
 */
function tabRecencySources(ch) {
  const lists = []
  const seen = new Set()
  const add = (buf, getAll) => {
    if (!buf || seen.has(buf)) return
    seen.add(buf)
    const list = getAll ? buf.getAll?.() : buf
    if (list?.length) lists.push(list)
  }
  const tw = (name) => name && typeof irc !== 'undefined' && add(irc?.channels?.get(String(name).toLowerCase()), true)
  const kk = (name) =>
    name && typeof kickChat !== 'undefined' && add(kickChat?.channels?.get(String(name).toLowerCase()), true)
  tw(ch)
  const yt = typeof channelYtMessages !== 'undefined' ? channelYtMessages : null
  // YT buffers are keyed by channel-entry id, never 'live' — on the live tab
  // the auto-followed stream lives under '__live_yt_auto__' (same merge
  // bootstrap's live hydration does). Without this, yt chatters never rank
  // in recency on the live tab / popout.
  if (yt) {
    add(yt.get(currentTab))
    if (currentTab === 'live') add(yt.get('__live_yt_auto__'))
  }
  const tab = currentTab === 'live' ? null : config.channels.find((c) => c.id === currentTab)
  if (tab) {
    tw(tab.twitch)
    kk(tab.kick)
    for (const l of tabExtraLegs(tab)) {
      if (l.platform === 'twitch') tw(l.channel)
      else if (l.platform === 'kick') kk(l.channel)
      else if (yt) add(yt.get(ytLegId(tab.id, l.n)))
    }
  }
  return lists
}
