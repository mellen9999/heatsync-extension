// omni-search.js — ctrl+k: the site's search box, in the pane panel. Type a name; people, channels, posts, emotes
// and chat logs come back ranked by the server (omni-rows.js reads them); enter opens the top hit or the picked
// row on heatsync.org, in a new tab. Reads the site's public route with no login: signed out works the same.
//
// Keys: ↑↓ move from the box; tab leaves it for the list (j k g G move, / or i or tab come back); enter opens;
// esc closes. The box asks 300ms after the last keystroke, one answer at a time (a late answer is dropped).
//
// No import/export: concatenated into the multichat bundle (build.js).

const OMNI_DEBOUNCE_MS = 300
const OMNI_QUERY_MAX = 200

// what ctrl+k may start from: the page itself, the overlay (its composer included), or this panel's own box.
// A host page's own input (twitch's, kick's, youtube's chat and search boxes) keeps its keys.
function omniTargetOk(el) {
  if (!el || el === document.body || el === document.documentElement) return true
  if (el.closest?.('#hs-mc-overlay, .hs-pane-panel')) return true
  const editable = el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName || '')
  return !editable
}

const omniGroupLabel = (kind) =>
  t(
    {
      channels: 'mc_omni_g_channels',
      profiles: 'mc_omni_g_profiles',
      posts: 'mc_omni_g_posts',
      emotes: 'mc_omni_g_emotes',
      logs: 'mc_omni_g_logs',
    }[kind],
  )

// the dim words after a row's name
function omniMeta(r) {
  if (r.kind === 'channels') {
    if (r.live) return t('mc_omni_watching', [r.viewers.toLocaleString()])
    return r.ago ? t('mc_omni_active', [r.ago]) : t('mc_omni_archived')
  }
  if (r.kind === 'emotes') return r.uses ? t('mc_omni_uses', [r.uses.toLocaleString()]) : ''
  return r.sub || r.line
}

function omniRowEl(r, onOpen) {
  const el = document.createElement('div')
  el.className = 'hs-fl-row'
  el.append(hsListCell(`hs-fl-plat hs-fl-${r.plat}`, r.plat === 'youtube' ? 'y' : r.plat ? r.plat[0] : ' '))
  el.append(hsListCell('hs-fl-name', r.name))
  if (r.live) el.append(hsListCell('hs-fl-dim', t('mc_omni_live')))
  el.append(hsListCell('hs-fl-game', omniMeta(r)))
  el.addEventListener('click', () => onOpen(r))
  return el
}

function openOmniSearch() {
  if (!document.getElementById('hs-mc-messages')) return false
  const page = document.createElement('div')
  page.className = 'hs-fl hs-os'
  const head = document.createElement('div')
  head.className = 'hs-fl-head'
  head.append(hsListCell('hs-fl-title', t('mc_omni_title')))
  const box = document.createElement('input')
  box.type = 'text'
  box.className = 'hs-os-q'
  box.maxLength = OMNI_QUERY_MAX
  box.autocomplete = 'off'
  box.spellcheck = false
  box.setAttribute('aria-label', t('mc_omni_title'))
  const list = document.createElement('div')
  list.className = 'hs-fl-list'
  page.append(head, box, list, hsListCell('hs-fl-hint', t('mc_omni_hint')))

  let groups = []
  let flat = []
  let note = ''
  let st = { n: 0, at: -1, field: true, armedG: 0 }
  let gen = 0
  let timer = 0
  const close = () => activePanePanel?.finish(false, true)
  const open = (r) => {
    if (!r?.url) return
    close()
    window.open(r.url, '_blank', 'noopener,noreferrer')
  }
  const render = () => {
    const out = []
    if (note) out.push(hsListCell('hs-fl-note', note))
    let i = 0
    for (const g of groups) {
      const h = document.createElement('div')
      h.className = 'hs-os-head'
      h.append(hsListCell('', omniGroupLabel(g.kind)))
      if (g.degraded) h.append(hsListCell('hs-fl-dim', ` ${t('mc_omni_degraded')}`))
      out.push(h)
      if (!g.rows.length) out.push(hsListCell('hs-fl-note', g.hint || t('mc_omni_group_failed')))
      for (const r of g.rows) {
        const el = omniRowEl(r, open)
        if (i++ === st.at) el.classList.add('hs-fl-sel')
        out.push(el)
      }
    }
    list.replaceChildren(...out)
    list.querySelector('.hs-fl-sel')?.scrollIntoView?.({ block: 'nearest' })
  }
  const ask = async (q) => {
    const mine = ++gen
    const resp = await apiFetch(`/api/search?q=${encodeURIComponent(q)}&mode=all&limit=50`, { auth: false })
    if (mine !== gen || !page.isConnected) return
    const parsed = resp?.ok ? omniParse(resp.data ?? resp) : null
    groups = parsed || []
    flat = omniFlat(groups)
    st = { ...st, n: flat.length, at: -1 }
    note = !parsed ? t('mc_omni_failed') : flat.length || groups.length ? '' : t('mc_omni_none')
    render()
  }
  box.addEventListener('input', () => {
    clearTimeout(timer)
    const q = box.value.trim()
    if (!q) {
      gen++
      groups = []
      flat = []
      note = ''
      st = { ...st, n: 0, at: -1 }
      return render()
    }
    note = t('mc_omni_searching')
    render()
    timer = setTimeout(() => ask(q), OMNI_DEBOUNCE_MS)
  })
  const keys = (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing || e.keyCode === 229) return
    const r = omniKey({ ...st, q: !!box.value.trim() }, e.key, e.timeStamp, e.repeat)
    if (!r.took) return
    st = { ...st, at: r.at, field: r.field, armedG: r.armedG }
    if (r.open >= 0) open(flat[r.open])
    else {
      if (r.field) box.focus()
      else box.blur()
      render()
    }
    e.preventDefault()
    e.stopPropagation()
    ownKeyup(e)
  }
  // esc, one rule in every app: from the list back to the box; in the box a first esc clears the words, with none it
  // closes (the pane panel does that when this says it took nothing)
  const onEsc = (e) => {
    const r = omniKey({ ...st, q: !!box.value.trim() }, 'Escape')
    if (r.close) return false
    if (r.clear) {
      box.value = ''
      box.dispatchEvent(new Event('input'))
    }
    st = { ...st, field: true }
    box.focus()
    render()
    ownKeyup(e)
    return true
  }
  const el = hsPanePanelOpenWith({
    label: t('mc_omni_title'),
    body: page,
    buttons: [],
    onKey: keys,
    onEsc,
    onDone: () => clearTimeout(timer),
  })
  if (!el) return false
  box.focus()
  return true
}

function initOmniSearch(signal) {
  document.addEventListener(
    'keydown',
    (e) => {
      if (!omniOpensOn(e, omniTargetOk(e.target))) return
      if (!document.getElementById('hs-mc-messages')) return
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) openOmniSearch()
    },
    { capture: true, signal },
  )
}
