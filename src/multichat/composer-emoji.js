// composer-emoji.js — an emoji put in the box as a bare glyph becomes the chat row's chip.
//
// The picker's emoji tab, the system emoji keyboard and a paste all hand the box a bare glyph, and a bare
// glyph is text: drawn at the box's 15px, half the height of an emote beside it, while the line it
// becomes in chat draws that same word as a .hs-mc-emoji chip at the emoji size (2x by default, an emote's
// height). So a word that is nothing but emoji (the rule chat uses, UNICODE_EMOJI_RE) is made that chip as soon
// as it lands, the way a :shortcode: is. A glyph glued to a letter stays text, as it does in a chat row.
//
// Only an insert that carried a non-ASCII character comes here (one short test on what was inserted), so a typed
// letter, a delete or an undo costs nothing.

const HS_NON_ASCII = /[^\x00-\x7f]/

/** A word that is nothing but emoji: the rule chat uses to draw it as a chip. */
function hsEmojiWord(w) {
  // @ts-expect-error — emotes.js's const, a bare global in the bundle (guarded: absent in a rig that loads this file alone)
  return typeof UNICODE_EMOJI_RE !== 'undefined' && HS_NON_ASCII.test(w) && UNICODE_EMOJI_RE.test(w)
}

/** The chip for a word that is emoji: atomic, the caret never enters it. */
function hsEmojiChip(glyph) {
  const span = document.createElement('span')
  span.className = 'hs-mc-emoji'
  span.textContent = glyph
  span.setAttribute('contenteditable', 'false')
  return span
}

/** True where the node before a text node is a chip the text would fuse with (a space goes between). */
function hsEmojiAfterChip(prev) {
  const c = prev?.classList
  return (
    !!c &&
    (prev.tagName === 'IMG' || c.contains('hs-input-stack') || c.contains('hs-mc-emoji') || c.contains('hs-mc-user'))
  )
}

/**
 * Turn each emoji-only word of the text node the caret is in into a chip, the caret after the last one.
 * `e` is the input event (data = what was inserted). Returns true when the box changed.
 */
function hsChipRawEmoji(e) {
  const data = e?.data
  if (typeof data !== 'string' || e.isComposing || !HS_NON_ASCII.test(data)) return false
  const sel = window.getSelection()
  if (!sel?.rangeCount) return false
  const range = sel.getRangeAt(0)
  const node = range.startContainer
  if (!range.collapsed || node?.nodeType !== Node.TEXT_NODE || !node.parentElement?.closest('#hs-mc-input'))
    return false
  const text = node.textContent ?? ''
  const cursor = range.startOffset
  const parts = text.split(/(\s+)/)
  if (!parts.some((p) => p && !/^\s/.test(p) && hsEmojiWord(p))) return false

  const out = []
  let pos = 0
  let run = ''
  let runAt = 0
  let caret = null
  const flush = () => {
    if (!run) return
    const n = document.createTextNode(run)
    out.push(n)
    if (cursor >= runAt && cursor <= runAt + run.length) caret = { node: n, off: cursor - runAt }
    run = ''
  }
  parts.forEach((p, i) => {
    const end = pos + p.length
    if (p && !/^\s/.test(p) && hsEmojiWord(p)) {
      flush()
      const span = hsEmojiChip(p)
      if (!out.length && hsEmojiAfterChip(node.previousSibling)) out.push(document.createTextNode(' '))
      out.push(span)
      // a space after it keeps it a word of its own on the wire (the :shortcode: path does the same)
      const spaced = i < parts.length - 1
      run = spaced ? '' : ' '
      runAt = end
      if (!spaced && cursor === end) {
        flush()
        caret = { node: out[out.length - 1], off: 1 } // after the space it gained
      }
    } else {
      if (!run) runAt = pos
      run += p
    }
    pos = end
  })
  flush()
  const last = out[out.length - 1]
  if (!caret && last.nodeType === Node.TEXT_NODE) caret = { node: last, off: last.length }
  const parent = node.parentNode
  if (!parent) return false
  for (const n of out) parent.insertBefore(n, node)
  parent.removeChild(node)
  if (caret?.node?.nodeType === Node.TEXT_NODE) {
    const r = document.createRange()
    r.setStart(caret.node, Math.min(caret.off, caret.node.length))
    r.collapse(true)
    sel.removeAllRanges()
    sel.addRange(r)
  }
  return true
}
