// plus-notice.js — "your plus is in trouble" as a toast that opens the plus page. The background (05-ws.js,
// tellPlusNotice) sends { code, until } for a payment that failed, a plus that ends within days, or one that just
// ended: the live `notification:new` frame of kind plus, or the unread payload's plus_notice for someone who was away.
// The words are ours, in the reader's language (the same three the site shows); the date is formatted here; the link
// is fixed, never taken from the message. The toast type is registered in notifs.js.
//
//   hsPlusNoticeText(code, until)   the sentence, or '' for a code that is not one of the three
//   hsPlusNoticeIn(msg)             a `plus_notice` message from the background → the toast; true when one was shown

const HS_PLUS_URL = 'https://heatsync.org/plus'

function hsPlusNoticeText(code, until) {
  const stamp = until ? Date.parse(until) : Number.NaN
  const date = Number.isFinite(stamp)
    ? new Date(stamp).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    : ''
  if (code === 'payment_failed') return t('mc_plus_payment_failed')
  if (code === 'ending') return t('mc_plus_ending', [date])
  if (code === 'ended') return t('mc_plus_ended', [date])
  return ''
}

function hsPlusNoticeIn(msg) {
  const text = hsPlusNoticeText(msg?.code, msg?.until)
  if (!text) return false
  HsNotifs.emit('plus-notice', { text, key: `${msg.code}|${msg.until || ''}` })
  return true
}
