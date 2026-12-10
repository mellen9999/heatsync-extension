// The theme on the extension's own pages (popup, welcome): the panel keeps the computed theme vars in
// storage.local (hs_theme_vars, src/multichat/theme.js) and this puts them on <html>, then follows changes.
// Only --brand-* names with #rrggbb values are accepted — anything else is ignored, never half-applied.
;(() => {
  const api = globalThis.browser || globalThis.chrome
  if (!api?.storage?.local) return
  const root = document.documentElement
  const wear = (vars) => {
    for (const k of [...root.style]) if (k.startsWith('--brand-')) root.style.removeProperty(k)
    const names = vars && typeof vars === 'object' ? Object.keys(vars) : []
    if (!names.length || names.length > 64) return
    if (!names.every((k) => /^--brand-[a-z-]+$/.test(k) && /^#[0-9a-f]{6}$/.test(vars[k]))) return
    for (const k of names) root.style.setProperty(k, vars[k])
  }
  api.storage.local.get('hs_theme_vars', (r) => wear(r?.hs_theme_vars))
  api.storage.onChanged?.addListener((ch, area) => {
    if (area === 'local' && ch.hs_theme_vars) wear(ch.hs_theme_vars.newValue)
  })
})()
