// feed-quote — repost and quote a feed post, and the quoted post's card on a row. Same wire as
// heatsync.org (client/components/quote-post.js): POST /api/messages with quoted_message_id, and
// is_repost + empty content for a repost. Both work with no account (the post goes out anonymous,
// the server's pace is the only wall), like every other post made from here.
//
// The server answers a post it quotes with `quoted_message` (a preview: id, name, content, emotes).
// It is the server's text, so it is clipped and escaped here before it touches the dom, exactly as
// the row's own body is (renderFeedContent).
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).

const FEED_QUOTE_MAX = 500 // the site's quote box
const FEED_QUOTE_CARD_CHARS = 150 // the site's quote composer preview

/** the preview of a quoted post, or null when the answer is not one a card can be made from */
function feedQuotedOf(m) {
  const q = m?.quoted_message
  if (!q || typeof q !== 'object' || typeof q.base36_id !== 'string' || !FEED_POST_ID_RE.test(q.base36_id)) return null
  if (typeof q.content !== 'string') return null
  return q
}

/** the first n characters of text the server already escaped, never cutting an entity in half */
function feedQuoteClip(s, n = FEED_QUOTE_CARD_CHARS) {
  if (s.length <= n) return s
  let out = s.slice(0, n)
  const amp = out.lastIndexOf('&')
  if (amp !== -1 && !/^&(?:[a-z]+|#\d+);/i.test(out.slice(amp))) out = out.slice(0, amp)
  return `${out}...`
}

/** the card for a row that quotes (or reposts) a post: who, its >>id (opens it), the first words; '' for no quote */
function feedQuotedHtml(m) {
  const q = feedQuotedOf(m)
  if (!q) return ''
  const who = typeof q.username === 'string' && q.username ? q.username.slice(0, 40) : t('mc_social_anonymous')
  const id = escapeHtml(q.base36_id)
  const shown = escapeHtml(q.base36_id.replace(/^0+/, '') || '0')
  const body = renderFeedContent(feedQuoteClip(q.content), q.emote_refs)
  return `<div class="hs-feed-quoted"><span class="hs-feed-quoted-who">@${escapeHtml(who)}</span> <span class="hs-post-link" data-id="${id}" style="cursor:pointer">&gt;&gt;${shown}</span> ${body}</div>`
}

/** send a repost (isRepost, no words) or a quote (words) of post `id`; the answer is apiFetch's */
function feedPostQuoted(id, words, isRepost) {
  const body = { content: isRepost ? '' : words, quoted_message_id: id, is_repost: !!isRepost }
  const refs = isRepost ? null : buildFeedEmoteRefs(words, lawBox())
  if (refs) body.emote_refs = refs
  return apiFetch('/api/messages', { method: 'POST', auth: true, body })
}

/** the new post is on the list at once (the socket's echo comes later and is deduped by id) */
function feedQuoteLanded(posted) {
  if (!posted || typeof posted.base36_id !== 'string') return
  if (isOpMsg(posted) && !feedMessages.some((f) => f.base36_id === posted.base36_id)) {
    feedMessages.unshift(posted)
    if (feedMessages.length > 150) feedMessages.pop()
  }
  if (currentTab === 'feed') renderFeed()
}

/** one send; true when it landed, else the reason is on screen */
async function feedQuoteSend(id, words, isRepost) {
  const resp = await feedPostQuoted(id, words, isRepost)
  if (resp?.ok) {
    feedQuoteLanded(resp.data?.message)
    return true
  }
  if (hsNeedsAccount(resp)) return false
  showToast(feedPostFailText(resp, 'mc_social_failed_post'), 'error')
  return false
}

async function feedRepost(m) {
  if (await feedQuoteSend(m.base36_id, '', true)) showToast(t('mc_feed_reposted'), 'success')
}

/** words about the post, in the pane panel: enter sends, esc cancels, the words stay if the send fails */
function feedQuoteOpen(m) {
  const body = document.createElement('div')
  // the post being quoted, as plain text (the server's text is escaped once: undone, then set as text)
  const card = document.createElement('div')
  card.className = 'hs-feed-quoted'
  const who = document.createElement('span')
  who.className = 'hs-feed-quoted-who'
  who.textContent = `@${m.username || t('mc_social_anonymous')}`
  card.append(who, ` ${unescapeHtml(feedQuoteClip(String(m.content ?? '')))}`)
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'hs-ms-input'
  input.maxLength = FEED_QUOTE_MAX
  input.autocomplete = 'off'
  input.placeholder = t('mc_feed_quote_ph')
  input.setAttribute('aria-label', t('mc_feed_quote_ph'))
  body.append(card, input)
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.className = 'hs-mc-confirm-cancel'
  cancel.textContent = t('mc_mr_cancel')
  const send = document.createElement('button')
  send.type = 'button'
  send.className = 'hs-mc-confirm-ok'
  send.textContent = t('mc_feed_quote')
  let finishRef = null
  let sending = false
  const submit = async () => {
    const words = input.value.trim()
    if (!words) return input.focus()
    if (sending) return
    sending = true
    send.disabled = true
    const ok = await feedQuoteSend(m.base36_id, words, false)
    sending = false
    send.disabled = false
    if (ok) {
      showToast(t('mc_msg_quote_posted'), 'success')
      finishRef?.(true, true)
    } else input.focus()
  }
  cancel.addEventListener('click', () => finishRef?.(false, true))
  send.addEventListener('click', submit)
  const panel = hsPanePanelOpenWith({
    label: t('mc_feed_quote'),
    body,
    buttons: [cancel, send],
    onKey: (e) => {
      if (e.key !== 'Enter') return
      e.preventDefault()
      e.stopPropagation()
      submit()
    },
  })
  if (!panel) return
  finishRef = activePanePanel.finish
  input.focus()
}

/**
 * the row-menu items: repost and quote, on a post that is not removed
 * @returns {HsCtxItem[]}
 */
function feedQuoteItems(m) {
  if (!feedLinkable(m)) return []
  return [
    { act: 'repost', label: t('mc_feed_repost'), fn: () => feedRepost(m) },
    { act: 'quote', label: t('mc_feed_quote'), fn: () => feedQuoteOpen(m) },
  ]
}
