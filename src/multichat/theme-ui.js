// theme-ui.js — the settings row for `theme` (settings › display): eight preset tiles drawn as three lines of
// chat in the theme's own colours, a custom row of eight swatches (type a hex), the plain note when a pick had
// to be adjusted, and the theme code (copy it, paste one in). The engine is shared/theme.js (hsTheme); this
// only draws and reads. Everything a person types goes through hsTheme.clampTheme, so no pick can make the
// chat unreadable, and what is stored is the clamped code, the same string every other app reads.

/** the one shape a typed or pasted code must have (a preset id or hs1: + eight hex slots) */
const HS_THEME_CODE_RE = /^(?:hs1:(?:[0-9a-f]{6}\.){7}[0-9a-f]{6})$/

/** what the last custom pick was adjusted for, shown until the next change (plain lines, already localised) */
let hsThemeNotes = []

/** @returns {string} the localised label of a slot */
function hsThemeSlotLabel(slot) {
  return t(`mc_theme_${slot}`)
}

/** An engine note in the person's language: its code picks the string, the engine's english line is the fallback for a code this build does not know. */
function hsThemeNoteText(note, code) {
  switch (code?.code) {
    case 'bg-darkened':
      return t('mc_theme_note_bg')
    case 'fg-lightened':
      return t('mc_theme_note_fg')
    case 'accent-lightened':
      return t('mc_theme_note_accent', [hsThemeSlotLabel(code.slot)])
    case 'slot-bad':
      return t('mc_theme_note_bad', [hsThemeSlotLabel(code.slot)])
    default:
      return note
  }
}

/** One tile: three lines of chat in the theme's colours. Colours are inline: they are the theme's, not the panel's. */
function hsThemeTileHtml(id, active) {
  const th = hsTheme.presetTheme(id)
  const name = hsTheme.PRESETS[id].name
  const line = (bg, nameColour, who) =>
    `<span class="hs-th-line" style="background:${bg}"><span style="color:${nameColour}">${who}</span> <span style="color:${th.fg}">hi</span></span>`
  return (
    `<button type="button" class="hs-th-tile${active ? ' active' : ''}" data-th-action="preset" data-th-id="${id}" aria-pressed="${active}" title="${escapeHtml(name)}">` +
    `<span class="hs-th-prev" style="background:${th.bg};border-color:${th.fg}">` +
    line(th.bg, th.blue, 'ann') +
    line(th.zebra, th.green, 'bob') +
    `<span class="hs-th-line" style="background:${th.mention.bg}"><span style="color:${th.red}">cat</span> <span style="color:${th.fg}">@you</span></span>` +
    '</span>' +
    `<span class="hs-th-name">${escapeHtml(name)}</span>` +
    '</button>'
  )
}

/** The theme settings row. @returns {{id: string, mod: boolean, hay: string, html: string}} */
function themeRow(def) {
  const cur = hsThemeCurrent()
  const mod = _rowModified(def)
  const label = _setLabel(def)
  const code = hsTheme.encodeTheme(cur)
  const tiles = hsTheme.PRESET_IDS.map((id) => hsThemeTileHtml(id, cur.id === id)).join('')
  const swatches = hsTheme.SLOTS.map(
    (s) =>
      `<label class="hs-th-slot"><span class="hs-th-sw" style="background:${cur[s]}"></span>` +
      `<span class="hs-th-slot-name">${escapeHtml(hsThemeSlotLabel(s))}</span>` +
      `<input type="text" class="hs-th-hex" data-th-slot="${s}" value="${cur[s]}" maxlength="7" spellcheck="false" autocomplete="off" aria-label="${escapeHtml(hsThemeSlotLabel(s))}"></label>`,
  ).join('')
  const notes = hsThemeNotes.map((n) => `<div class="hs-th-note" role="status">${escapeHtml(n)}</div>`).join('')
  return {
    id: def.key,
    mod,
    hay: `${label} ${_setTip(def)} ${_setSectionTitle(def)} ${def.category} theme colour color palette dark preset ${hsTheme.PRESET_IDS.join(' ')} custom code ${t('mc_theme_custom')} ${t('mc_theme_code')}`.toLowerCase(),
    html:
      `<div class="hs-mc-setting-row hs-th-row${mod ? ' hs-mc-set-mod' : ''}" data-set-row="${def.key}">` +
      `<span class="hs-mc-setting-label">${escapeHtml(label)}</span>` +
      `<div class="hs-th-tiles">${tiles}</div>` +
      `<div class="hs-th-title">${escapeHtml(t('mc_theme_custom'))}</div>` +
      `<div class="hs-th-slots">${swatches}</div>` +
      notes +
      `<div class="hs-th-title">${escapeHtml(t('mc_theme_code'))}</div>` +
      '<div class="hs-th-codebar">' +
      `<input type="text" class="hs-th-code" data-th-code value="${escapeHtml(code)}" maxlength="${hsTheme.CODE_MAX_LEN}" spellcheck="false" autocomplete="off" aria-label="${escapeHtml(t('mc_theme_code'))}">` +
      `<button type="button" class="hs-th-btn" data-th-action="copy">${escapeHtml(t('mc_theme_copy'))}</button>` +
      `<button type="button" class="hs-th-btn" data-th-action="paste">${escapeHtml(t('mc_theme_paste'))}</button>` +
      '</div>' +
      '</div>',
  }
}

/** Store a theme (as its code) and redraw. `notes` + `noteCodes` are the engine's lines for a pick that was adjusted. */
function hsThemeSet(code, notes = [], noteCodes = []) {
  hsThemeNotes = notes.map((n, i) => hsThemeNoteText(n, noteCodes[i]))
  setSetting('theme', code)
  renderSettingsTab()
}

/** A typed or pasted code → the theme, or a toast when it is not one. */
function hsThemeFromText(text) {
  const s = String(text || '')
    .trim()
    .toLowerCase()
  if (!Object.hasOwn(hsTheme.PRESETS, s) && !HS_THEME_CODE_RE.test(s)) {
    showToast(t('mc_theme_bad'), 'error')
    renderSettingsTab()
    return
  }
  const { theme, notes, noteCodes } = hsTheme.clampTheme(hsTheme.decodeTheme(s))
  hsThemeSet(hsTheme.encodeTheme(theme), notes, noteCodes)
}

/** A click inside the row (data-th-action). */
function themeHandleAction(el) {
  const action = el.dataset.thAction
  if (action === 'preset') {
    hsThemeSet(el.dataset.thId)
  } else if (action === 'copy') {
    window.HS.copyText(hsTheme.encodeTheme(hsThemeCurrent())).then((ok) =>
      showToast(t(ok ? 'mc_logs_copied' : 'common_clipboard_blocked'), ok ? 'info' : 'error'),
    )
  } else if (action === 'paste') {
    navigator.clipboard
      ?.readText()
      .then(hsThemeFromText)
      .catch(() => showToast(t('common_clipboard_blocked'), 'error'))
  }
}

/** A swatch or the code box was committed (change: blur or enter, never per keystroke). */
function themeHandleChange(el) {
  if (el.dataset.thCode !== undefined) return hsThemeFromText(el.value)
  const slot = el.dataset.thSlot
  const hex = hsTheme.normHex(el.value.trim().startsWith('#') ? el.value : `#${el.value}`)
  if (!hex) {
    showToast(t('mc_theme_bad'), 'error')
    renderSettingsTab()
    return
  }
  const cur = hsThemeCurrent()
  const next = Object.fromEntries(hsTheme.SLOTS.map((s) => [s, s === slot ? hex : cur[s]]))
  const { theme, notes, noteCodes } = hsTheme.clampTheme(next)
  hsThemeSet(hsTheme.encodeTheme(theme), notes, noteCodes)
}
