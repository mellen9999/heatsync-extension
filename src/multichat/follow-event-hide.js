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

const HS_FEH_KEY = 'hs_follow_hidden'
const HS_FEH_TTL_MS = 3 * 3600 * 1000
/** 'platform|channel' -> when it was hidden */
const hsFollowHidden = new Map()

const hsFollowKey = (platform, channel) => `${streamEventPlatform(platform)}|${String(channel || '').toLowerCase()}`
const hsIsFollowEvent = (m) => m?.type === 'stream-event' && /(^|\s)event-follow(\s|$)/.test(m.eventClass || '')

/** is this stream-event message a line from a channel the person hid (so it must not be drawn) */
function hsFollowEventHidden(m) {
  if (!hsFollowHidden.size || !hsIsFollowEvent(m)) return false
  const key = hsFollowKey(m.platform, m.channel)
  const at = hsFollowHidden.get(key)
  if (at === undefined) return false
  if (Date.now() - at > HS_FEH_TTL_MS) {
    hsFollowHidden.delete(key)
    return false
  }
  return true
}

try {
  api.storage.local
    .get(HS_FEH_KEY)
    .then((d) => {
      for (const [k, at] of Object.entries(d?.[HS_FEH_KEY] || {})) if (Number.isFinite(at)) hsFollowHidden.set(k, at)
    })
    .catch((e) => log('[follow-hide] read failed', e))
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
 * The row menu's item for a follow event row (the `.hs-mc-stream-event` div), or null on any other row or with
 * no account (hiding is an account setting).
 * @returns {{ channel: string, item: { label: string, fn: () => void } } | null}
 */
function followEventHideMenu(row) {
  const channel = row?.dataset?.hsEvtChannel
  const platform = row?.dataset?.hsEvtPlatform
  if (!channel || !platform || hsAuthToken === false) return null
  return {
    channel,
    item: {
      label: t('mc_ctx_hide_events', [channel]),
      fn: async () => {
        const r = await apiFetch('/api/follow-events/hide', { method: 'POST', body: { platform, channel } })
        if (!r?.ok) {
          showToast(t('mc_feed_action_failed'), 'error')
          return
        }
        hsFollowHidden.set(hsFollowKey(platform, channel), Date.now())
        hsFollowHiddenSave()
        for (const el of /** @type {HTMLElement[]} */ ([
          ...document.querySelectorAll('.hs-mc-stream-event[data-hs-evt-channel]'),
        ])) {
          if (el.dataset.hsEvtChannel === channel && el.dataset.hsEvtPlatform === platform) removeRow(el)
        }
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
