// picker-memory.js — the picker remembers where you were.
//
// Close it to look at chat, open it again: same tab, same search text, same scroll. Opened from the keyboard (Enter/Space on the button) the
// search box is also focused with its text selected — type to replace it, arrows/Enter pick from the
// restored results; a mouse open moves no focus.
// Kept in memory for the page session only (no storage). A pick does not clear it (people pick several
// in a row); only emptying the box does, because the box's value is what is remembered.
//
// No import/export: concatenated into the multichat bundle (build.js).

const HS_PICKER_MEM_BOXES = { emotes: 'hs-mc-emote-search', emoji: 'hs-mc-emoji-search', gifs: 'hs-mc-gif-search' }
const HS_PICKER_MEM_GRIDS = { emotes: 'hs-mc-emote-grid', emoji: 'hs-mc-emoji-grid', gifs: 'hs-mc-gif-grid' }
const hsPickerMem = { q: {}, scroll: {} }

/** Which tab a DOM id belongs to, for a map above. */
function hsPickerMemTabOf(map, id) {
  return Object.keys(map).find((k) => map[k] === id) || null
}

/** Take down what the reader just did: a typed query, a scroll. */
function hsPickerMemNote(e) {
  const el = e.target
  if (!el || !el.id) return
  if (e.type === 'scroll') {
    const tab = hsPickerMemTabOf(HS_PICKER_MEM_GRIDS, el.id)
    if (tab) hsPickerMem.scroll[tab] = el.scrollTop
    return
  }
  const tab = hsPickerMemTabOf(HS_PICKER_MEM_BOXES, el.id)
  if (tab) hsPickerMem.q[tab] = el.value
}

/** Once per panel element: its contents are swapped on a rebuild, the panel is not. */
function hsWirePickerMem(picker) {
  // @ts-expect-error — emotes.js globals
  if (picker._hsMemCtx === _HS_PICKER_CLICK_CTX) return
  // @ts-expect-error — emotes.js globals
  picker._hsMemCtx = _HS_PICKER_CLICK_CTX
  cleanup.addEventListener(picker, 'input', hsPickerMemNote, 'mc-picker-mem-input')
  // scroll does not bubble: capture
  cleanup.addEventListener(picker, 'scroll', hsPickerMemNote, 'mc-picker-mem-scroll', { capture: true, passive: true })
}

/**
 * The boxes get their text back, before anything renders from them. A rebuilt panel (a pick changes the
 * recents, so the cache key moves) is a blank page; a kept one already has it and is left alone.
 */
function hsPickerMemFill(picker) {
  const emotes = picker.querySelector(`#${HS_PICKER_MEM_BOXES.emotes}`)
  const typed = hsPickerMem.q.emotes || ''
  if (emotes && emotes.value !== typed) {
    emotes.value = typed
    // @ts-expect-error — emotes.js globals
    mcCurrentTyped = typed.trim()
    // @ts-expect-error — emotes.js globals
    mcCurrentQuery = mcCurrentTyped.toLowerCase()
    // @ts-expect-error — emotes.js globals
    mcRerenderSearch(mcCurrentQuery)
    // @ts-expect-error — emotes.js globals
    if (mcCurrentQuery && mcHasExternalSource()) mcTriggerProviderSearches(mcCurrentQuery)
  }
  for (const tab of ['emoji', 'gifs']) {
    const box = picker.querySelector(`#${HS_PICKER_MEM_BOXES[tab]}`)
    const q = hsPickerMem.q[tab] || ''
    if (box && box.value !== q) box.value = q
  }
}

/** Put the active tab's scroll back. */
function hsPickerMemScroll(picker) {
  // @ts-expect-error — emotes.js globals
  const grid = picker.querySelector(`#${HS_PICKER_MEM_GRIDS[pickerTab] || '_'}`)
  // @ts-expect-error — emotes.js globals
  const top = hsPickerMem.scroll[pickerTab]
  if (grid && top) grid.scrollTop = top
}

/** Everything that needs the picker laid out: scroll back. Focus is not moved: a mouse open leaves the reader mid-sentence. */
function hsPickerMemLand(picker) {
  hsPickerMemScroll(picker)
  // chunks and images settle a frame later and can move the clamp
  requestAnimationFrame(() => hsPickerMemScroll(picker))
  // @ts-expect-error — emotes.js globals
}

/** A keyboard open only: the active tab's search box takes focus, its remembered text selected (type to replace it). */
function hsPickerMemFocus(picker) {
  // @ts-expect-error — emotes.js globals
  const box = picker?.querySelector(`#${HS_PICKER_MEM_BOXES[pickerTab] || '_'}`)
  if (!box?.getClientRects().length) return
  box.focus()
  box.select()
}
