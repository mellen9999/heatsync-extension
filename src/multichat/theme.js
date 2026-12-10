// theme.js — setting `theme`: the colour theme (a preset id or an hs1: code, shared/theme.js is the engine).
//
// A theme is eight colours over the house slots; the engine derives every other colour from them. This puts
// the result where the css reads it: the --brand-* vars on <html> (styles/00-slots.css and the synced brand
// tokens read those, so every --hs-* colour in the chrome follows) and the name-lift ratio. The default theme
// sets NOTHING: the stylesheet's own values are heatsync's, to the byte, so a person who never picks one gets
// exactly the look they had.
//
// Two mirrors keep the first paint right: localStorage `hs_theme_vars` for early-layout.js (document_start,
// sync, same origin as the page) and storage.local for the popup and welcome page (theme-boot.js).
// hs_page_bg ("use the page's background") is a different job and is untouched: it only drops the backdrop.

const HS_THEME_VARS_KEY = 'hs_theme_vars'

/** @type {*} the Theme in force (null until the setting loads) */
let hsThemeNow = null

/** The vars a theme sets on <html>: just the --brand-* ones, the tokens the whole chrome reads. @returns {Record<string, string>} */
function hsThemeBrandVars(theme) {
  /** @type {Record<string, string>} */
  const out = {}
  const all = hsTheme.themeVars(theme)
  for (const k of Object.keys(all)) if (k.startsWith('--brand-')) out[k] = all[k]
  return out
}

/** The names a theme can set, the same for every theme. Taking a theme off removes only these: other --brand-*
 *  vars on <html> (--brand-row-pad-y, the density gutter) belong to other code. @returns {string[]} */
function hsThemeVarNames() {
  return Object.keys(hsThemeBrandVars(hsTheme.presetTheme(hsTheme.DEFAULT_THEME_ID)))
}

/** @returns {boolean} is this the theme the stylesheet already is */
function hsThemeIsDefault(theme) {
  return theme.id === hsTheme.DEFAULT_THEME_ID
}

/** Put a theme on the page and in the mirrors. `code` is the stored setting; anything unreadable is heatsync. */
function hsThemeApply(code) {
  const theme = hsTheme.decodeTheme(code)
  hsThemeNow = theme
  const root = document.documentElement
  for (const k of hsThemeVarNames()) root.style.removeProperty(k)
  const vars = hsThemeIsDefault(theme) ? {} : hsThemeBrandVars(theme)
  for (const k of Object.keys(vars)) root.style.setProperty(k, vars[k])
  setNameMinRatio(hsThemeIsDefault(theme) ? undefined : theme.nameRatio)
  try {
    if (Object.keys(vars).length) localStorage.setItem(HS_THEME_VARS_KEY, JSON.stringify(vars))
    else localStorage.removeItem(HS_THEME_VARS_KEY)
  } catch {}
  try {
    const st = (globalThis.browser || globalThis.chrome)?.storage?.local
    if (Object.keys(vars).length) st?.set({ [HS_THEME_VARS_KEY]: vars })
    else st?.remove(HS_THEME_VARS_KEY)
  } catch {}
  return theme
}

/** @returns {*} the Theme in force (heatsync until the setting loads) */
function hsThemeCurrent() {
  return hsThemeNow || hsTheme.presetTheme(hsTheme.DEFAULT_THEME_ID)
}
