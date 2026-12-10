// The theme where the panel is not: the extension's own pages (popup, welcome) and the documents the content
// scripts run in that early-layout.js does not (the youtube live chat frame, heatsync.org). Those read the same
// `--hs-*` slot colours, so they get the same two things early-layout gives a host page: the base palette (when
// nothing wrote it yet, here or by an inline copy) and the person's theme vars, which the panel keeps in
// storage.local (hs_theme_vars, src/multichat/theme.js) and this follows live.
// Only --brand-* names with #rrggbb values are accepted — anything else is ignored, never half-applied — and only
// the names it put there are ever taken off again (--brand-row-pad-y and the rest are other code's).
;(() => {
  const api = globalThis.browser || globalThis.chrome
  const root = document.documentElement
  if (!document.getElementById('hs-theme-base')) {
    const base = document.createElement('style')
    base.id = 'hs-theme-base'
    base.textContent = '__HS_THEME_BASE__'
    ;(document.head || root).appendChild(base)
  }
  if (!api?.storage?.local) return
  /** @type {string[]} */
  let worn = []
  const wear = (vars) => {
    for (const k of worn) root.style.removeProperty(k)
    worn = []
    const names = vars && typeof vars === 'object' ? Object.keys(vars) : []
    if (!names.length || names.length > 64) return
    if (!names.every((k) => /^--brand-[a-z-]+$/.test(k) && /^#[0-9a-f]{6}$/.test(vars[k]))) return
    for (const k of names) root.style.setProperty(k, vars[k])
    worn = names
  }
  api.storage.local.get('hs_theme_vars', (r) => wear(r?.hs_theme_vars))
  api.storage.onChanged?.addListener((ch, area) => {
    if (area === 'local' && ch.hs_theme_vars) wear(ch.hs_theme_vars.newValue)
  })
})()
