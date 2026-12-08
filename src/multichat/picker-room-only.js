// picker-room-only.js — the emote picker's "here" switch.
//
// The picker's "here" switch (setting pickerRoomOnly, off by default): only what works in this room without a pick,
// the room's emotes, the globals and yours. Search results from 7tv/bttv/ffz/hs are neither asked for nor drawn, and
// their chips go. Typing still filters the local emotes. Tab completion does not read it.
function mcRoomOnly() {
  return getSetting('pickerRoomOnly') === true
}
function mcToggleRoomOnly() {
  setSetting('pickerRoomOnly', !mcRoomOnly()) // its applier (mcApplyRoomOnly) redraws
}
/** The switch's look on the chip bar: the button lit, the provider chips gone. */
function mcPaintRoomOnly(bar) {
  const on = mcRoomOnly()
  bar.classList.toggle('hs-mc-room-only', on)
  const btn = bar.querySelector('.hs-mc-here-chip')
  btn?.classList.toggle('active', on)
  btn?.setAttribute('aria-pressed', String(on))
}
/** The setting changed (the button, the key, the settings panel, another device): repaint, stop or resume the searches. */
function mcApplyRoomOnly() {
  const bar = document.querySelector('.hs-mc-src-chips')
  if (!bar) return
  mcPaintRoomOnly(bar)
  const box = /** @type {HTMLInputElement|null} */ (document.getElementById('hs-mc-emote-search'))
  const q = (box?.value || '').toLowerCase().trim()
  if (!q) return
  // @ts-expect-error — emotes.js globals
  mcTriggerProviderSearches(mcHasExternalSource() ? q : '')
  // @ts-expect-error — emotes.js global
  mcRerenderSearch(q)
}
