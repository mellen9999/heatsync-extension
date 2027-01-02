// "hide events from <channel>" on a followed channel's went-live / switched / offline line.
//
// The SERVER holds the rule (the account's followEventChannels list, applied before a line is sent to any
// app), so this file never decides what shows: it asks the server to add the channel
// (POST /api/follow-events/hide, which edits the list by the shared rule) and takes the lines already
// drawn out of this panel. The list is edited back, with search and check-all, in settings › notifications
// (follow-events-ui.js) and on the site.
//
// A line this panel already holds (buffered, saved for a reload) would come back on a tab switch, so the
// channel is also remembered here for as long as such a line can live (main-live.js drops a stored event
// after 2h): buildMessageDiv asks hsFollowEventHidden before it draws one.
//
// With no account there is no server list: the same menu item keeps the channel on THIS DEVICE (chrome.storage.local
// `hs_follow_hidden_device`, until undone in settings › stream events), the lines are filtered here, and at login the
// list moves to the account (hsFollowDeviceMerge) like the follows and saved posts do.

const HS_FEH_KEY = 'hs_follow_hidden'
const HS_FEH_TTL_MS = 3 * 3600 * 1000
/** 'platform|channel' -> when it was hidden */
const hsFollowHidden = new Map()

const hsFollowKey = (platform, channel) => `${streamEventPlatform(platform)}|${String(channel || '').toLowerCase()}`
const hsIsFollowEvent = (m) => m?.type === 'stream-event' && /(^|\s)event-follow(\s|$)/.test(m.eventClass || '')
// the channel's own yellow lines, whichever door they came by (the follow frame or the room's): went live, switched,
// offline, raids and shoutouts. a channel hidden hides all of them, its own tab included; what chatters say is untouched
const hsIsYellowEvent = (m) =>
  m?.type === 'stream-event' && /(^|\s)event-(online|offline|update|raid|shoutout)(\s|$)/.test(m.eventClass || '')

const HS_FEH_DEVICE_KEY = 'hs_follow_hidden_device'
const HS_FEH_DEVICE_MAX = 300
/** 'platform|channel' -> { platform, channel }: hidden on this device, no expiry */
const hsFollowDevice = new Map()

/** @param {unknown} raw whatever storage held: only a plain platform and login survive */
function hsFollowDeviceClean(raw) {
  const out = []
  for (const e of Array.isArray(raw) ? raw : []) {
    const platform = typeof e?.platform === 'string' ? e.platform.toLowerCase() : ''
    const channel = typeof e?.channel === 'string' ? e.channel.toLowerCase() : ''
    if (!/^[a-z]{1,12}$/.test(platform) || !/^[a-z0-9_.-]{1,60}$/.test(channel)) continue
    if (out.some((x) => x.platform === platform && x.channel === channel)) continue
    out.push({ platform, channel })
    if (out.length >= HS_FEH_DEVICE_MAX) break
  }
  return out
}

function hsFollowDeviceSave() {
  api.storage.local
    .set({ [HS_FEH_DEVICE_KEY]: [...hsFollowDevice.values()] })
    .catch((e) => log('[follow-hide] device save failed', e))
}

/** hide a channel's event lines on this device. false = the list is full */
function hsFollowDeviceHide(platform, channel) {
  const [p, c] = [String(platform).toLowerCase(), String(channel).toLowerCase()]
  if (!hsFollowDeviceClean([{ platform: p, channel: c }]).length) return false
  const key = hsFollowKey(p, c)
  if (!hsFollowDevice.has(key) && hsFollowDevice.size >= HS_FEH_DEVICE_MAX) return false
  hsFollowDevice.set(key, { platform: p, channel: c })
  hsFollowDeviceSave()
  return true
}

function hsFollowDeviceShow(key) {
  if (hsFollowDevice.delete(key)) hsFollowDeviceSave()
}

/** signed in: the channels hidden on this device go to the account's list; one that does not go stays for next time */
let _fehMerging = false
async function hsFollowDeviceMerge() {
  if (_fehMerging || !hsAuthToken) return
  _fehMerging = true
  try {
    for (const [key, e] of [...hsFollowDevice]) {
      if (!hsAuthToken) break
      const r = await apiFetch('/api/follow-events/hide', { method: 'POST', body: e })
      if (!r?.ok) break
      hsFollowDevice.delete(key)
      hsFollowHidden.set(key, Date.now())
    }
    hsFollowDeviceSave()
    hsFollowHiddenSave()
  } catch (e) {
    log('[follow-hide] device merge failed', e)
  } finally {
    _fehMerging = false
  }
}

/** every line already drawn from this channel leaves the pane */
function hsFollowRowsOut(platform, channel) {
  for (const el of /** @type {HTMLElement[]} */ ([
    ...document.querySelectorAll('.hs-mc-stream-event[data-hs-evt-channel]'),
  ])) {
    if (el.dataset.hsEvtChannel === channel && el.dataset.hsEvtPlatform === platform) removeRow(el)
  }
}

/** is this channel one the person hid: on the account (read at start, live from another device, again on a reconnect), on this device, or hidden here a moment ago */
function hsFollowChannelHidden(platform, channel) {
  if (typeof feAccountHides === 'function' && feAccountHides(platform, channel)) return true
  if (!hsFollowHidden.size && !hsFollowDevice.size) return false
  const key = hsFollowKey(platform, channel)
  if (hsFollowDevice.has(key)) return true
  const at = hsFollowHidden.get(key)
  if (at === undefined) return false
  if (Date.now() - at > HS_FEH_TTL_MS) {
    hsFollowHidden.delete(key)
    return false
  }
  return true
}

/** is this stream-event message a yellow line from a channel the person hid (so it must not be drawn) */
function hsFollowEventHidden(m) {
  return hsIsYellowEvent(m) && hsFollowChannelHidden(m.platform, m.channel)
}

try {
  api.storage.local
    .get(HS_FEH_KEY)
    .then((d) => {
      for (const [k, at] of Object.entries(d?.[HS_FEH_KEY] || {})) if (Number.isFinite(at)) hsFollowHidden.set(k, at)
    })
    .catch((e) => log('[follow-hide] read failed', e))
  api.storage.local
    .get(HS_FEH_DEVICE_KEY)
    .then((d) => {
      for (const e of hsFollowDeviceClean(d?.[HS_FEH_DEVICE_KEY]))
        hsFollowDevice.set(hsFollowKey(e.platform, e.channel), e)
    })
    .catch((e) => log('[follow-hide] device read failed', e))
} catch (e) {
  log('[follow-hide] read failed', e)
}

function hsFollowHiddenSave() {
  const now = Date.now()
  const live = {}
  for (const [k, at] of hsFollowHidden) if (now - at <= HS_FEH_TTL_MS) live[k] = at
  api.storage.local.set({ [HS_FEH_KEY]: live }).catch((e) => log('[follow-hide] save failed', e))
}

/**
 * The row menu's item for a follow event row (the `.hs-mc-stream-event` div), or null on any other row. Signed
 * out it keeps the channel on this device; signed in it edits the account's list.
 * @returns {{ channel: string, item: { label: string, fn: () => void } } | null}
 */
function followEventHideMenu(row) {
  const channel = row?.dataset?.hsEvtChannel
  const platform = row?.dataset?.hsEvtPlatform
  if (!channel || !platform) return null
  const words = { act: 'hide_events', ...hsCtxNamed('mc_ctx_hide_events', channel) }
  if (hsAuthToken === false) {
    return {
      channel,
      item: {
        ...words,
        fn: () => {
          if (!hsFollowDeviceHide(platform, channel)) return showToast(t('mc_feed_action_failed'), 'error')
          hsFollowRowsOut(platform, channel)
          showToast(t('mc_toast_follow_events_hidden_device', [channel]))
        },
      },
    }
  }
  return {
    channel,
    item: {
      ...words,
      fn: async () => {
        const r = await apiFetch('/api/follow-events/hide', { method: 'POST', body: { platform, channel } })
        if (!r?.ok) {
          showToast(t('mc_feed_action_failed'), 'error')
          return
        }
        hsFollowHidden.set(hsFollowKey(platform, channel), Date.now())
        hsFollowHiddenSave()
        hsFollowRowsOut(platform, channel)
        showToast(`${t('mc_toast_follow_events_hidden', [channel])} · heatsync.org`)
      },
    },
  }
}

/** the row's whole menu (one item) at the pointer, for a click that is not on the streamer's name; true = opened */
function followEventHideOpen(e, hide) {
  e.preventDefault()
  e.stopPropagation()
  showHsCtxMenu(e.clientX, e.clientY, hide.channel, [hide.item], { keyboard: e.hsKeyboard === true })
  return true
}
