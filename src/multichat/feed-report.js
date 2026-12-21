// feed-report — report someone else's feed post, the way heatsync.org's report menu does
// (client/components/message-actions.js openReportMenu → POST /api/report, reportSchema).
// The row menu's "report" opens the seven reasons; picking one is the ask and sends it. The answer
// is one plain line, and "reported" shows only once the site took it, so a reporter never sees a
// confirmation that is not true. One report per post per session: the site keeps its own record
// of the rest. Signed out it goes through the site's no-account door (POST /api/report/csam, no
// token: the route every deployed site has, /anon is the same handler once deployed). Today's door
// takes only csam and ncii, so signed out those two are the reasons offered; any other reason is a
// 400 and an error toast. Rides apiFetch like every feed call.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).

// the site's own reasons, in its order; the english word is what the route receives
const FEED_REPORT_REASONS = ['spam', 'harassment', 'csam', 'ncii', 'impersonation', 'doxxing', 'other']
// the two reasons the live no-account door takes; widen when the site's every-reason door is deployed
const FEED_REPORT_REASONS_OUT = ['csam', 'ncii']
const feedReported = new Set() // post ids the site took a report for, this session
const feedReporting = new Set() // post ids with a report in flight

/** can this post be reported by this person: a real post, not their own; signed in or signed out (undecided yet is neither) */
function feedReportable(m) {
  return !!(hsAuthToken != null && m?.base36_id && !m.removed && !isOwnFeedPost(m))
}

/**
 * the row-menu item: the reasons list, or a settled "reported" once this post has one
 * @returns {HsCtxItem}
 */
function feedReportItem(m, x, y, keyboard, open = showHsCtxMenu) {
  if (feedReported.has(m.base36_id)) return { act: 'report', label: t('mc_feed_reported'), disabled: true }
  return { act: 'report', label: t('mc_feed_report'), fn: () => feedReportMenu(m, x, y, keyboard, open) }
}

/** the reasons this viewer can send: all seven signed in, the two the no-account door takes signed out */
function feedReportReasons() {
  return hsAuthToken ? FEED_REPORT_REASONS : FEED_REPORT_REASONS_OUT
}

function feedReportMenu(m, x, y, keyboard, open = showHsCtxMenu) {
  if (!feedReportable(m)) return
  const id = m.base36_id
  const items = feedReportReasons().map((r) => ({
    label: t(`mc_feed_report_${r}`),
    fn: () => feedReportSend(id, r),
  }))
  open(x, y, t('mc_feed_report'), items, { keyboard: keyboard === true })
}

async function feedReportSend(id, reason) {
  if (feedReported.has(id) || feedReporting.has(id) || !feedReportReasons().includes(reason)) return
  feedReporting.add(id)
  try {
    // no token: the no-account door, the same body, no Authorization header
    const out = !hsAuthToken
    const r = await apiFetch(out ? '/api/report/csam' : '/api/report', {
      method: 'POST',
      auth: !out,
      body: { content_id: id, content_type: 'message', reason },
    })
    if (r?.ok) {
      feedReported.add(id)
      return showToast(t('mc_feed_reported'), 'success')
    }
    if (hsNeedsAccount(r)) return
    showToast(t(r?.status === 429 ? 'mc_feed_report_slow' : 'mc_feed_report_failed'), 'error')
  } finally {
    feedReporting.delete(id)
  }
}
