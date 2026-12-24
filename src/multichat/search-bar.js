// Chat filter box — out of the way until asked for.
//
// The box over the message list (#hs-mc-search-bar: a word, /regex/, @name; the server search on
// mentions) takes a row on every tab and is used now and then, so it ships hidden. ctrl+f in the chat,
// a bare / (composer blurred) or the vi <Space> / leader open it with focus in it. It stays up while it
// holds a query (nobody loses rows to a filter they cannot see) or has focus; Escape on an empty box, or
// leaving it with nothing typed, puts it away. The query is per tab (a tab switch clears it), so a tab
// switch puts the box away too. The setting `chatFilterBar` keeps it showing on every tab, as it always was.
//
//   syncSearchBar(id)     show or hide to match the setting, the open state and the query
//   openSearchBar()       the keys' one way in: show it and focus it (false when this tab has none)
//   searchBarTabChanged() a tab switch: forget the open state, then sync
//   initFindKey(signal)   ctrl+f (cmd+f) inside the chat opens it instead of the browser's find

let _searchBarOpen = false

const searchBarOn = () => getSetting('chatFilterBar') === true

/** A tab the box works on: mentions (server search) and every live or channel tab (local filter). */
function searchBarTab(id) {
  return id === 'mentions' || isLiveSearchTab(id)
}

/** Class `visible` is the one switch (css shows the bar on it, layout and notices read it). */
function syncSearchBar(id = currentTab) {
  const bar = document.getElementById('hs-mc-search-bar')
  if (!bar) return
  const input = /** @type {HTMLInputElement | null} */ (document.getElementById('hs-mc-search-input'))
  // focus counts: a name filtered from a row menu lands focused, and emptying it must not pull the box away mid-edit
  const held = !!input && (document.activeElement === input || !!input.value.trim())
  const show = searchBarTab(id) && (searchBarOn() || _searchBarOpen || held)
  if (bar.classList.contains('visible') === show) return
  bar.classList.toggle('visible', show)
  // the notice strip sits under the box: its offset moves with it
  _updateMcLayout?.()
}

function searchBarTabChanged(id) {
  _searchBarOpen = false
  // focus held it up; the query is gone with the tab, so let go (setting on: it stays, as it always did)
  const input = document.getElementById('hs-mc-search-input')
  if (!searchBarOn() && input && document.activeElement === input) input.blur()
  syncSearchBar(id)
}

function openSearchBar() {
  if (!searchBarTab(currentTab)) return false
  const input = /** @type {HTMLInputElement | null} */ (document.getElementById('hs-mc-search-input'))
  if (!input) return false
  _searchBarOpen = true
  syncSearchBar()
  input.focus()
  input.select()
  return true
}

/** Focus left the box (or Escape): with nothing typed it has done its job. */
function searchBarLeft() {
  _searchBarOpen = false
  syncSearchBar()
}

// Capture on the root, like n / N and ?: the host page's own find shortcuts must not get the press
// first. Only inside the chat (its panel, or a popout, which is all chat) and only on a tab that has a
// box; anywhere else ctrl+f stays the browser's find.
function initFindKey(signal) {
  document.documentElement.addEventListener(
    'keydown',
    (e) => {
      if (e.defaultPrevented || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey)) return
      if (String(e.key).toLowerCase() !== 'f') return
      const t = /** @type {Element | null} */ (e.target)
      const inChat = document.body.classList.contains('hs-popout') || !!t?.closest?.('#hs-mc-container')
      if (!inChat || !openSearchBar()) return
      e.preventDefault()
      e.stopImmediatePropagation()
      ownKeyup(e)
    },
    { capture: true, signal },
  )
}
