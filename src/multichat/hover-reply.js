// hover actions — ⧉ copy and ↪ reply on the hovered chat row (setting hoverReply, default ON since 12-06; the one
// switch in settings turns both off).
//
//   rowReplyState(msg, fallbackUser)   the reply target of a row, or null — the
//                                      ONE definition the row menu and the reply
//                                      button both read, so they reach the same rows
//   inlinePostMenuLead(target)         the row menu's reply for an inline feed row ([OP] / [RE]): answers that post
//   initHoverReply()                   document-wide listeners (once)
//   hoverReplyOff()                    the setting went off: drop both buttons now
//
// Two buttons, moved into the row a MOUSE is over, so off means none in any row. Absolute at the row's right
// edge (see 08-message-rows.css), [⧉][↪︎] with reply on the far right: the row never shifts. Copy sits on every row
// with message text, reply only on rows the menu can reply to (a row with no reply target keeps copy alone on
// the far right). Touch keeps the long-press menu. Copy is the menu's "copy message" (copyRowMessage in input.js),
// reply is the menu's reply.

let _hoverReplyBtn = null
let _hoverCopyBtn = null
let _hoverReplyWired = false

function rowReplyState(msg, fallbackUser = '') {
  const d = msg?.dataset
  if (!d?.msgId || d.hsReplay) return null // a replay row (vod tab) has nobody to reply to
  return {
    msgId: d.msgId,
    user: d.msgUser || fallbackUser,
    channel: d.msgChannel || '',
    platform: d.msgPlatform || '',
    ...(d.msgLeg ? { leg: d.msgLeg } : null),
  }
}

// Reply on an inline feed row ([OP] / [RE] from someone you follow): answers that post's thread. A feed
// reply is posted to the feed, not to the room, so it is the /re command the box starts with — what /re
// answers becomes this row's thread, then the box holds the command. Leads the row's name menu; [] for
// any other row.
function inlinePostMenuLead(target) {
  const thread = target?.closest?.('.hs-mc-feed-inline')?.dataset.msgThread
  if (!thread) return []
  return [
    {
      act: 'reply',
      label: t('mc_input_reply'),
      fn: () => {
        lastInlineFeedOpId = thread
        _prefillMcInput('/re ')
      },
    },
    'sep',
  ]
}

function hoverReplyOff() {
  _hoverCopyBtn?.parentElement?.removeAttribute('data-hs-hover')
  _hoverReplyBtn?.parentElement?.removeAttribute('data-hs-hover')
  _hoverCopyBtn?.remove()
  _hoverReplyBtn?.remove()
}

function hoverButton(cls, glyph, labelKey) {
  const b = document.createElement('button')
  b.className = cls
  b.type = 'button'
  b.tabIndex = -1
  b.textContent = glyph
  b.title = t(labelKey)
  b.setAttribute('aria-label', t(labelKey))
  return b
}

function initHoverReply() {
  if (_hoverReplyWired) return
  _hoverReplyWired = true
  const opts = { signal: mcSignal, capture: true }
  document.addEventListener(
    'pointerover',
    (e) => {
      if (e.pointerType !== 'mouse' || !hoverReplyEnabled) return
      const row = e.target.closest?.('.hs-mc-msg')
      if (!row || row.closest('#hs-mc-reply-stack, #hs-mc-reply-stack-down')) return
      if (_hoverCopyBtn?.parentElement === row) return
      // a mentions line is one big "go to it" click; its reply stays in the row menu, copy still works
      const canReply = currentTab !== 'mentions' && !!rowReplyState(row)
      if (!canReply && !_extractMcMsgText(row)) return
      _hoverCopyBtn ||= hoverButton('hs-mc-hover-copy', '⧉', 'mc_input_copy_message')
      if (canReply) _hoverReplyBtn ||= hoverButton('hs-mc-hover-reply', '↪︎', 'mc_input_reply')
      hoverReplyOff()
      row.dataset.hsHover = canReply ? '2' : '1'
      row.appendChild(_hoverCopyBtn)
      if (canReply) row.appendChild(_hoverReplyBtn)
    },
    opts,
  )
  document.addEventListener(
    'pointerout',
    (e) => {
      const row = _hoverCopyBtn?.parentElement
      if (e.pointerType !== 'mouse' || !row) return
      if (e.relatedTarget && row.contains(e.relatedTarget)) return
      hoverReplyOff()
    },
    opts,
  )
  document.addEventListener(
    'click',
    (e) => {
      const btn = e.target.closest?.('.hs-mc-hover-reply, .hs-mc-hover-copy')
      if (!btn) return
      e.preventDefault()
      e.stopPropagation()
      const row = btn.closest('.hs-mc-msg')
      if (btn.classList.contains('hs-mc-hover-copy')) return void copyRowMessage(row)
      const state = rowReplyState(row)
      if (state) setReplyState(state)
    },
    opts,
  )
}
