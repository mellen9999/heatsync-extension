// Streamer mode: "my browser is on stream, nothing private shows". The one place that decides;
// every surface asks it (the site's client/utils/streamer.js, the desktop's app/streamer.rs).
// Held while on: whisper and dm words (who and when stay), link and picture previews, popup
// body text, and sounds unless hs_streamer_sounds. This browser only: both settings are
// scope:'local', never synced, never in a vectors file. Holding changes what is drawn or
// sounded, never what is kept: rows, the mentions list and unread counts stay complete.

// "show" was pressed: words stay on screen until the mode goes off and on again
let streamerShown = false

// Until the local settings have hydrated the switch is unknown, and unknown = on: a whisper replayed
// at a reload on stream must not draw once before the answer lands. Hydration then repaints
// (streamerApply), so a mode that turns out off reveals by itself and a mode that is on stays held.
function streamerOn() {
  if (typeof _settingsHydrated !== 'undefined' && !_settingsHydrated) return true
  return getSetting('hs_streamer_mode') === true
}
function streamerHidesWords() {
  return streamerOn() && !streamerShown
}
function streamerSoundMuted() {
  return streamerOn() && getSetting('hs_streamer_sounds') !== true
}
/** a popup's body text: nothing while on (its title says who and where) */
function streamerPopupBody(body) {
  return streamerOn() ? '' : body
}
function streamerHeldText() {
  return t('mc_streamer_held')
}
/** the line in place of held words; `show` is a real button, so the keyboard reaches it */
function streamerHeldHtml(withShow = true) {
  const btn = withShow
    ? ` · <button type="button" class="hs-streamer-show hs-mc-held-show">${escapeHtml(t('mc_streamer_show'))}</button>`
    : ''
  return `<span class="hs-streamer-held">${escapeHtml(streamerHeldText())}${btn}</span>`
}

function streamerRepaint() {
  if (currentTab === 'whispers') renderWhispersTab()
  else {
    bumpRenderEpoch() // insert-only diff: drawn rows keep their old words without it
    renderMessages(currentTab)
  }
}

/** "show": the held words draw until the mode is switched off and on again */
function streamerReveal() {
  if (!streamerOn() || streamerShown) return
  streamerShown = true
  streamerRepaint()
}

function setStreamer(on) {
  return setSetting('hs_streamer_mode', on === true)
}

/** the green ● streamer mark in the panel's status strip: shown while on, a click or enter switches it off */
function streamerRenderMark() {
  const el = document.getElementById('hs-mc-streamer-mark')
  if (!el) return
  el.hidden = getSetting('hs_streamer_mode') !== true
  el.textContent = `● ${t('mc_streamer_mark')}`
  el.title = t('mc_streamer_mark_tip')
}

/** the setting's applier: a new mode starts held again, and every drawn row follows */
function streamerApply() {
  streamerShown = false
  streamerRenderMark()
  streamerRepaint()
}

// one delegated door for every `show` button, wherever held words were drawn
if (typeof document !== 'undefined') {
  document.addEventListener(
    'click',
    (e) => {
      const el = /** @type {Element | null} */ (e.target)
      if (el?.closest?.('.hs-streamer-show')) streamerReveal()
      else if (el?.closest?.('#hs-mc-streamer-mark')) setStreamer(false)
    },
    { signal: mcSignal },
  )
}
