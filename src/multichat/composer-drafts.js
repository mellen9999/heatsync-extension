/**
 * composer-drafts.js — one draft per tab in the panel's message box. Split out of input.js; part of the
 * multichat bundle (build.js MULTICHAT_MODULES, after input.js), so it shares the box's helpers by name.
 */

// One draft per tab (the site's tab-drafts.js): what is typed in one room stays with that room. Leaving the
// tab puts the box away (text, the emote copies picked in it, the line it answers) and the box is empty for the
// next tab; coming back puts it all back, into an empty box only (what is there now is newer). Kept in memory
// for the page's life, never written to disk; gone with the tab when it is closed.
const _tabDrafts = new Map()
function hsTabDraftStash(tabId) {
  const input = document.getElementById('hs-mc-input')
  if (!tabId || !input) return
  const text = getInputText()
  const reply = typeof replyState !== 'undefined' && replyState ? { ...replyState } : null
  if (!text.trim() && !reply) {
    _tabDrafts.delete(tabId)
    return
  }
  _tabDrafts.set(tabId, { text, picks: draftPicks(input), reply })
  if (reply) clearReplyState()
  if (text) clearInput(input)
}
function hsTabDraftRestore(tabId) {
  const d = _tabDrafts.get(tabId)
  if (!d) return
  _tabDrafts.delete(tabId)
  const input = document.getElementById('hs-mc-input')
  if (!input || getInputText().trim()) return
  if (d.text) {
    showInputBar()
    resumeDraftPicks(d.picks, input)
    if (wysiwygEnabled) restoreWysiwygText(input, d.text)
    else input.value = d.text
    updateCharCount()
  }
  // the line it answers, when that line is still in the room
  const r = d.reply
  if (r && window.__hsMcLookupMsg?.(r.channel, r.platform, r.msgId)) setReplyState(r)
}
function hsTabDraftDrop(tabId) {
  _tabDrafts.delete(tabId)
}
