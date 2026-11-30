// feed-report — report someone else's feed post, the way heatsync.org's report menu does
// (client/components/message-actions.js openReportMenu → POST /api/report, reportSchema).
// The row menu's "report" opens the seven reasons; picking one is the ask and sends it. The answer
// is one plain line, and "reported" shows only once the site took it, so a reporter never sees a
// confirmation that is not true. One report per post per session: the site keeps its own record
// of the rest. Signed out: the one login line, nothing sent. Rides apiFetch like every feed call.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).

// the site's own reasons, in its order; the english word is what the route receives
const FEED_REPORT_REASONS = ['spam', 'harassment', 'csam', 'ncii', 'impersonation', 'doxxing', 'other']
const feedReported = new Set() // post ids the site took a report for, this session
const feedReporting = new Set() // post ids with a report in flight

/** can this post be reported by this person: signed in, a real post, not their own */
function feedReportable(m) {
  return !!(hsAuthToken && m?.base36_id && !m.removed && !isOwnFeedPost(m))
}

/**
 * the row-menu item: the reasons list, or a settled "reported" once this post has one
 * @returns {HsCtxItem}
 */
function feedReportItem(m, x, y, keyboard, open = showHsCtxMenu) {
  if (feedReported.has(m.base36_id)) return { label: t('mc_feed_reported'), disabled: true }
  return { label: t('mc_feed_report'), fn: () => feedReportMenu(m, x, y, keyboard, open) }
}

function feedReportMenu(m, x, y, keyboard, open = showHsCtxMenu) {
  if (!feedReportable(m)) return
  const id = m.base36_id
  const items = FEED_REPORT_REASONS.map((r) => ({
    label: t(`mc_feed_report_${r}`),
    fn: () => feedReportSend(id, r),
  }))
  open(x, y, t('mc_feed_report'), items, { keyboard: keyboard === true })
}

async function feedReportSend(id, reason) {
  if (!hsAuthToken) return showToast(t('mc_social_login_first'), 'error')
  if (feedReported.has(id) || feedReporting.has(id) || !FEED_REPORT_REASONS.includes(reason)) return
  feedReporting.add(id)
  try {
    const r = await apiFetch('/api/report', {
      method: 'POST',
      body: { content_id: id, content_type: 'message', reason },
    })
    if (r?.ok) {
      feedReported.add(id)
      return showToast(t('mc_feed_reported'), 'success')
    }
    if (r?.status === 401) showToast(t('mc_social_login_first'), 'error')
    else showToast(t(r?.status === 429 ? 'mc_feed_report_slow' : 'mc_feed_report_failed'), 'error')
  } finally {
    feedReporting.delete(id)
  }
}
