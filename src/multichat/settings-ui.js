// settings tab UI — split out of main.js (2026-07-04).
// Sub-tab bar, search/filter rows, category panes, help overlay,
// backup block, and the settings-tab-only keyboard nav. The settings
// ENGINE (getSetting/setSetting, schema wiring, storage sync/broadcast) lives in
// main-settings.js — this file only builds and drives the tab's DOM.

// Active settings sub-tab — persisted across re-renders
let _settingsSubtab = 'display'

// ─── settings sub-tab helpers ────────────────────────────────────────────

// unicode glyphs for the settings sub-tabs (icons are text, never svg)
const _SET_SUBTAB_ICONS = {
  display: '<span class="hs-glyph" aria-hidden="true">▭</span>',
  chat: '<span class="hs-glyph" aria-hidden="true">☰</span>',
  notifs: '<span class="hs-glyph" aria-hidden="true">!</span>',
  mod: '<span class="hs-glyph" aria-hidden="true">⛨</span>',
  help: '<span class="hs-glyph" aria-hidden="true">?</span>',
  filters: '<span class="hs-glyph" aria-hidden="true">▿</span>',
  system: '<span class="hs-glyph" aria-hidden="true">⚙︎</span>',
}
// One list: the registry's settings cells (tab-registry.js), `help` last.
const _SET_SUBTAB_ORDER = mcSubCells('settings').map((c) => c.id)
let _setHelpFrom = 'display' // cell Esc returns to from help

// Land on a settings cell. True when it changed; remembers where help was
// opened from.
function _setSettingsSubtab(id) {
  if (id === 'help' && _settingsSubtab !== 'help') _setHelpFrom = _settingsSubtab
  const changed = id !== _settingsSubtab
  _settingsSubtab = id
  return changed
}

// Every way of changing cell goes through switchTab, like any other tab's.
function _gotoSetSubtab(id) {
  if (typeof switchTab === 'function') switchTab('settings', id)
  else if (_setSettingsSubtab(id)) renderSettingsTab()
}

// display name of a settings category (the id stays the machine key)
function _setCatLabel(id) {
  const c = mcSubCells('settings').find((x) => x.id === id)
  return c?.labelKey ? t(c.labelKey) : id
}
function _renderSetSubtabBar() {
  return (
    '<div class="hs-mc-set-subtabs">' +
    _SET_SUBTAB_ORDER
      .map(
        (id) =>
          '<button class="hs-mc-set-subtab' +
          (_settingsSubtab === id ? ' active' : '') +
          '" data-set-subtab="' +
          escapeHtml(id) +
          '" title="' +
          escapeHtml(_setCatLabel(id)) +
          '">' +
          _SET_SUBTAB_ICONS[id] +
          '</button>',
      )
      .join('') +
    '</div>'
  )
}

// ─── registry-driven settings renderer ───────────────────────────────
// Every registry entry renders through one emitter per control type,
// reusing the existing DOM/CSS vocabulary (setting-row, toggle-pill,
// size-btns, locale-select, textarea). Categories compose registry
// sections with the few hand-rendered islands (mod toolbar, language,
// muted users, backup, defaults).

let _setQuery = ''
const _setCollapsed = new Set() // '<category>|<section title>'
let _setFocusRow = null // data-set-row id of keyboard focus
let _setLabelTips = null // the dotted labels' tap tip (lib/label-tip.js), armed after every draw
let _setPaneCtx = '' // pane identity for scroll preservation
// Opening ~90 settings at once is the single loudest thing a new user meets
// ("very confusing and a lot to learn" — first external tester, 2026-07-25).
// The catalog stays whole; the default VIEW is the dozen rows that actually
// change day one, with everything else one click away. Per-device UI state,
// not a synced setting — it's a view preference, and it must never travel to
// a device where someone already expanded it.
let _setShowAll = false
;(function _loadCollapsedSections() {
  try {
    chrome.storage.local.get(['hs_set_collapsed', 'hs_set_show_all'], (d) => {
      if (Array.isArray(d?.hs_set_collapsed)) {
        for (const id of d.hs_set_collapsed) _setCollapsed.add(String(id))
      }
      if (d?.hs_set_show_all) {
        _setShowAll = true
        // Storage reads land after the first paint on a warm tab — repaint so
        // an expanded view doesn't silently collapse back to basic.
        if (typeof _settingsSubtab !== 'undefined' && document.querySelector('.hs-mc-settings-panel')) {
          try {
            renderSettingsTab()
          } catch (_) {}
        }
      }
    })
  } catch (_) {}
})()
function _saveCollapsedSections() {
  try {
    chrome.storage.local.set({ hs_set_collapsed: [..._setCollapsed] })
  } catch (_) {}
}
function _saveShowAll() {
  try {
    chrome.storage.local.set({ hs_set_show_all: _setShowAll })
  } catch (_) {}
}

function _setLabel(def) {
  return def.labelKey ? t(def.labelKey) : def.label || def.key
}
function _setTip(def) {
  return def.tipKey ? t(def.tipKey) : def.tip || ''
}
function _setSectionTitle(def) {
  return def.sectionKey ? t(def.sectionKey) : def.section || ''
}
function _optLabel(o) {
  return o.labelKey ? t(o.labelKey) : o.label !== undefined ? o.label : String(o.value)
}

function _setLabelSpan(def, extraHtml) {
  var tip = _setTip(def)
  var tipAttr = tip ? ` data-tip="${escapeHtml(tip)}"` : ''
  return `<span class="hs-mc-setting-label"${tipAttr}>${extraHtml || ''}${escapeHtml(_setLabel(def))}</span>`
}

// Is the row shown at all? Only on the sites it affects, and only while the
// setting it depends on allows it.
// push needs a service worker: chrome only (firefox's background page has no push api)
function _hasPushWorker() {
  try {
    return !!browser.runtime.getManifest().background?.service_worker
  } catch {
    return false
  }
}

function _rowApplies(def) {
  return (
    !def.noRow &&
    (!def.chromeOnly || _hasPushWorker()) &&
    settingShowsOnHost(def, typeof hostPlatform !== 'undefined' ? hostPlatform : undefined) &&
    _depSatisfied(def)
  )
}

function _depSatisfied(def) {
  if (!def.dependsOn) return true
  var v = getSetting(def.dependsOn.key)
  return 'equals' in def.dependsOn ? v === def.dependsOn.equals : !!v
}

// A switch map's or a list's options in the order the page draws them (def.rowOrder, then the rest as stored)
function _rowOptions(def) {
  const order = def.rowOrder
  if (!order) return def.options
  const at = (o) => {
    const i = order.indexOf(o.value)
    return i < 0 ? order.length : i
  }
  return def.options
    .map((o, i) => ({ o, i }))
    .sort((a, b) => at(a.o) - at(b.o) || a.i - b.i)
    .map((x) => x.o)
}

// A choice with this many answers or fewer shows every answer on the row as a strip of buttons (one tap picks it); more
// than that is one list on the right of the row, so a row stays one line tall whatever the number of answers
const _SET_STRIP_MAX = 4

// One renderable row = {id, html, hay}. boolmap/multiselect entries
// expand to one row per option so search and keyboard nav see each.
// Boot-time values for entries that need a reload to apply (reloadApply
// schema field) — snapshot in loadAllSettings, drives the [reload] chip.
const _bootVals = {}

// Does this row's current value differ from its default? (noReset entries
// never show modified — they have no working reset.)
function _rowModified(def, opt) {
  if (def.noReset) return false
  const cur = getSetting(def.key)
  if (def.type === 'boolmap' && opt) return (cur[opt.value] !== false) !== (opt.default !== false)
  if (def.type === 'multiselect' && opt) return cur.includes(opt.value) !== def.default.includes(opt.value)
  return JSON.stringify(cur) !== JSON.stringify(def.default)
}

// Does this row need a page reload before its current value takes effect?
function _reloadPending(def, opt) {
  if (def.reloadApply && def.key in _bootVals) {
    return JSON.stringify(getSetting(def.key)) !== JSON.stringify(_bootVals[def.key])
  }
  return false
}

// In-place update of the modified edge + the section's white counter
// after a control change (no full re-render needed for plain pills).
function _syncRowModEdge(el, def, opt, modified) {
  const row = el.closest('.hs-mc-setting-row')
  if (!row) return
  row.classList.toggle('hs-mc-set-mod', modified ?? _rowModified(def, opt))
  const group = row.closest('.hs-mc-settings-group')
  const title = group?.querySelector('[data-set-fold]')
  if (!title) return
  const count = group.querySelectorAll('.hs-mc-setting-row.hs-mc-set-mod').length
  let cnt = title.querySelector('.hs-mc-set-modcnt')
  if (!count) {
    if (cnt) cnt.remove()
    return
  }
  if (!cnt) {
    cnt = document.createElement('span')
    cnt.className = 'hs-mc-set-modcnt'
    title.appendChild(document.createTextNode(' '))
    title.appendChild(cnt)
  }
  cnt.textContent = `${count}*`
}

// A merged row (MERGED_ROWS): one switch or pick over several stored keys, drawn where its carrier is.
function _mergedRowOf(id, def) {
  var m = MERGED_ROWS[id]
  var val = getMerged(id)
  var mod = !mergedIsDefault(id)
  var label = t(m.labelKey)
  var tip = t(m.tipKey)
  var labelSpan =
    '<span class="hs-mc-setting-label"' +
    (tip ? ` data-tip="${escapeHtml(tip)}"` : '') +
    '>' +
    (m.color ? `<span style="color:${m.color}">◆</span> ` : '') +
    escapeHtml(label) +
    '</span>'
  var inner
  if (m.type === 'bool') {
    inner =
      labelSpan +
      '<button class="hs-mc-toggle-pill' +
      (val ? ' active' : '') +
      '" data-set-merged="' +
      id +
      '"><span class="hs-mc-toggle-knob"></span></button>'
  } else {
    inner =
      labelSpan +
      '<div class="hs-mc-size-btns">' +
      (m.options || [])
        .map(
          (o) =>
            '<button class="hs-mc-size-btn' +
            (o.value === val ? ' active' : '') +
            '" data-set-merged="' +
            id +
            '" data-set-value="' +
            escapeHtml(String(o.value)) +
            '">' +
            escapeHtml(_optLabel(o)) +
            '</button>',
        )
        .join('') +
      '</div>'
  }
  var optWords = (m.options || []).map((o) => `${_optLabel(o)} ${o.value}`).join(' ')
  return {
    id: id,
    mod: mod,
    hay: `${label} ${tip} ${m.alias || ''} ${def.category} ${id} ${optWords}`.toLowerCase(),
    html:
      '<div class="hs-mc-setting-row' +
      (m.type === 'enum' ? ' hs-mc-setting-row-split' : '') +
      (mod ? ' hs-mc-set-mod' : '') +
      '" data-set-row="' +
      id +
      '">' +
      inner +
      '</div>',
  }
}

function _rowsForDef(def) {
  var rows = []
  if (def.merged) return [_mergedRowOf(def.merged, def)]
  // Custom-rendered entries (e.g. filter rules editor) skip auto-row generation;
  // the one exception hand-renders its own row (sound-ui.js).
  if (def.control === 'custom') {
    if (def.key === 'mentionSoundName') rows.push(sfxMentionRow(def))
    if (def.key === 'theme') rows.push(themeRow(def))
    if (def.key === 'hs_push_test') rows.push(pushTestRow(def))
    return rows
  }
  var base = (
    _setLabel(def) +
    ' ' +
    _setTip(def) +
    ' ' +
    _setSectionTitle(def) +
    ' ' +
    def.category +
    ' ' +
    def.key +
    ' ' +
    (def.alias || '')
  ).toLowerCase()
  var child = def.dependsOn ? ' hs-mc-set-child' : ''
  var glyph = def.dependsOn ? '<span class="hs-mc-set-child-glyph">└ </span>' : ''

  if (def.type === 'boolmap') {
    for (const o of _rowOptions(def)) {
      if (o.noRow) continue // its switch is another row's (a merged row writes it)
      if (o.merged) {
        rows.push(_mergedRowOf(o.merged, def))
        continue
      }
      var on = !!getSetting(def.key)[o.value]
      var prefix = `<span style="color:${o.color}">${o.tag || '◆'}</span> `
      var lbl = _optLabel(o)
      if (o.tag) lbl = lbl.replace(o.tag, '').trim()
      var oTip = o.tipKey ? t(o.tipKey) : o.tip || ''
      var oMod = _rowModified(def, o)
      var oChip = _reloadPending(def, o)
        ? '<button class="hs-mc-set-reload" data-set-reload>' + t('mc_set_reload') + '</button>'
        : ''
      rows.push({
        id: `${def.key}:${o.value}`,
        mod: oMod,
        hay: `${base} ${lbl} ${oTip} ${o.value}`.toLowerCase(),
        html:
          '<div class="hs-mc-setting-row' +
          child +
          (oMod ? ' hs-mc-set-mod' : '') +
          '" data-set-row="' +
          def.key +
          ':' +
          o.value +
          '">' +
          glyph +
          '<span class="hs-mc-setting-label"' +
          (oTip ? ` data-tip="${escapeHtml(oTip)}"` : '') +
          '>' +
          prefix +
          escapeHtml(lbl) +
          '</span>' +
          oChip +
          '<button class="hs-mc-toggle-pill' +
          (on ? ' active' : '') +
          '" data-set-key="' +
          def.key +
          '" data-set-sub="' +
          o.value +
          '"><span class="hs-mc-toggle-knob"></span></button>' +
          '</div>',
      })
    }
    return rows
  }

  if (def.type === 'multiselect') {
    for (const o of _rowOptions(def)) {
      var member = getSetting(def.key).includes(o.value)
      var active = def.invertDisplay ? !member : member
      var mMod = _rowModified(def, o)
      // the button's face: a glyph/short code as is, or a word that is translated (tagKey)
      var mFace = o.tagKey ? t(o.tagKey) : o.tag
      var mTag = mFace
        ? '<span style="font-family:monospace;color:var(--hs-fg);margin-right:6px;min-width:34px;display:inline-block">' +
          escapeHtml(mFace) +
          '</span>'
        : ''
      rows.push({
        id: `${def.key}:${o.value}`,
        mod: mMod,
        hay: `${base} ${_optLabel(o)} ${o.value}`.toLowerCase(),
        html:
          '<div class="hs-mc-setting-row' +
          child +
          (mMod ? ' hs-mc-set-mod' : '') +
          '" data-set-row="' +
          def.key +
          ':' +
          o.value +
          '">' +
          glyph +
          '<span class="hs-mc-setting-label">' +
          mTag +
          escapeHtml(_optLabel(o)) +
          '</span>' +
          '<button class="hs-mc-toggle-pill' +
          (active ? ' active' : '') +
          '" data-set-key="' +
          def.key +
          '" data-set-value="' +
          escapeHtml(String(o.value)) +
          '"><span class="hs-mc-toggle-knob"></span></button>' +
          '</div>',
      })
    }
    return rows
  }

  var inner = ''
  var split = true
  var block = false
  var val = getSetting(def.key)

  if (def.type === 'bool') {
    split = false
    // the push switch outlives a lapsed session: shown on but disabled until they sign back in
    var signedOut = typeof hsAuthToken !== 'undefined' && hsAuthToken === false
    var lapsed = def.key === 'hs_push_on' && val && signedOut
    // what the push says it tells you about is the account's: signed out the four kinds are shown, not clickable (the
    // line that says why sits on the switch above them)
    var kindShut = def.apply === 'pushPref' && signedOut
    inner =
      _setLabelSpan(def) +
      (lapsed ? '<span class="hs-mc-set-note-inline">' + escapeHtml(t('mc_set_push_signin')) + '</span>' : '') +
      '<button class="hs-mc-toggle-pill' +
      (val ? ' active' : '') +
      '" data-set-key="' +
      def.key +
      '"' +
      (lapsed || kindShut ? ' disabled' : '') +
      '><span class="hs-mc-toggle-knob"></span></button>'
  } else if (def.type === 'enum' && resolveOptions(def, getSetting).length <= _SET_STRIP_MAX) {
    var sizeOpts = resolveOptions(def, getSetting)
    inner =
      _setLabelSpan(def) +
      '<div class="hs-mc-size-btns">' +
      sizeOpts
        .map(
          (o) =>
            '<button class="hs-mc-size-btn' +
            (o.value === val ? ' active' : '') +
            '" data-set-key="' +
            def.key +
            '" data-set-value="' +
            escapeHtml(String(o.value)) +
            '">' +
            escapeHtml(_optLabel(o)) +
            '</button>',
        )
        .join('') +
      '</div>'
  } else if (def.type === 'enum') {
    inner =
      _setLabelSpan(def) +
      '<select class="hs-mc-locale-select" data-set-key="' +
      def.key +
      '">' +
      resolveOptions(def, getSetting)
        .map(
          (o) =>
            '<option value="' +
            escapeHtml(String(o.value)) +
            '"' +
            (o.value === val ? ' selected' : '') +
            '>' +
            escapeHtml(_optLabel(o)) +
            '</option>',
        )
        .join('') +
      '</select>'
  } else if (def.type === 'range') {
    var scale = def.displayScale || 1
    inner =
      _setLabelSpan(def) +
      '<div style="display:flex;align-items:center;gap:6px">' +
      '<input class="hs-mc-set-range" type="range" min="' +
      def.options.min * scale +
      '" max="' +
      def.options.max * scale +
      '" step="' +
      def.options.step * scale +
      '" value="' +
      Math.round(val * scale) +
      '" data-set-key="' +
      def.key +
      '">' +
      '<span class="hs-mc-set-range-val">' +
      Math.round(val * scale) +
      '</span>' +
      '</div>'
  } else if (def.control === 'textarea') {
    block = true
    split = false
    var ph = def.placeholderKey ? t(def.placeholderKey) : def.placeholder || ''
    inner =
      _setLabelSpan(def) +
      '<textarea class="hs-mc-setting-textarea" data-set-key="' +
      def.key +
      '" placeholder="' +
      escapeHtml(ph) +
      '" rows="3">' +
      escapeHtml(val) +
      '</textarea>'
  } else {
    // text
    inner =
      _setLabelSpan(def) +
      '<input class="hs-mc-set-text-input" data-set-key="' +
      def.key +
      '" type="text" value="' +
      escapeHtml(val) +
      '" style="width:140px">'
  }

  var sMod = _rowModified(def)
  var sChip = _reloadPending(def)
    ? '<button class="hs-mc-set-reload" data-set-reload>' + t('mc_set_reload') + '</button>'
    : ''
  rows.push({
    id: def.key,
    mod: sMod,
    hay:
      base +
      ' ' +
      (def.type === 'enum'
        ? def.options
            .map((o) => `${_optLabel(o)} ${o.value}`)
            .join(' ')
            .toLowerCase()
        : ''),
    html:
      '<div class="hs-mc-setting-row' +
      (split ? ' hs-mc-setting-row-split' : '') +
      (block ? ' hs-mc-setting-row-block' : '') +
      child +
      (sMod ? ' hs-mc-set-mod' : '') +
      '" data-set-row="' +
      def.key +
      '">' +
      glyph +
      inner +
      sChip +
      '</div>',
  })
  return rows
}

function _setQueryTokens() {
  return _setQuery.toLowerCase().split(/\s+/).filter(Boolean)
}
function _rowMatches(hay, tokens) {
  return tokens.every((tk) => hay.indexOf(tk) !== -1)
}

// Render the registry sections of one category. opts.only limits to the
// named sections (lets system interleave hand-rendered islands).
function _regSections(cat, only) {
  var sections = []
  var byTitle = new Map()
  for (const def of SETTINGS_SHOWN) {
    if (def.category !== cat || !_rowApplies(def)) continue
    // Basic view: only the day-one rows. Search always searches EVERYTHING
    // (_renderSearchResults has its own path) — hiding a setting from a
    // search for its own name would be the bad kind of simple.
    if (!_setShowAll && !def.basic) continue
    var title = _setSectionTitle(def)
    if (only && only.indexOf(def.section) === -1) continue
    var s = byTitle.get(title)
    if (!s) {
      s = { title: title, id: def.section, rows: [] }
      byTitle.set(title, s)
      sections.push(s)
    }
    s.rows.push.apply(s.rows, _rowsForDef(def))
    // the clear button lives under the switch that decides whether anything is kept
    if (def.key === 'hs_remember_sent') s.rows.push(_sentClearRow())
    // the paint builder is a page of the site, not a setting: one line under the paint switches points there
    if (def.key === 'showNamePaints') s.rows.push(_paintBuilderRow())
  }
  // …and the pages that hold your data: in the privacy section, there even when no privacy switch is in this view
  if (cat === 'system' && (!only || only.indexOf('privacy') !== -1)) {
    var priv = sections.find((s) => s.id === 'privacy')
    if (!priv) {
      priv = { title: t('lib_sec_privacy'), id: 'privacy', rows: [] }
      sections.unshift(priv)
    }
    priv.rows.push.apply(priv.rows, _siteDoorRows())
  }
  return sections
    .filter((s) => s.rows.length) // a section with no row (state, the hand-drawn ones) has no title to show
    .map((s) => {
      var fold = _setCollapsed.has(`${_settingsSubtab}|${s.title}`)
      var modCount = s.rows.filter((r) => r.mod).length
      var counts = fold
        ? ' <span class="hs-mc-set-cnt">(' +
          s.rows.length +
          (modCount ? ` · <span class="hs-mc-set-modcnt">${modCount}*</span>` : '') +
          ')</span>'
        : modCount
          ? ` <span class="hs-mc-set-modcnt">${modCount}*</span>`
          : ''
      return (
        '<div class="hs-mc-settings-group">' +
        '<div class="hs-mc-settings-group-title" data-set-fold="' +
        escapeHtml(s.title) +
        '">' +
        (fold ? '▸ ' : '▾ ') +
        escapeHtml(s.title) +
        counts +
        '</div>' +
        (fold ? '' : s.rows.map((r) => r.html).join('')) +
        '</div>' +
        // your own slash commands (user-commands-ui.js) sit right under the input section they belong to
        (cat === 'chat' && s.id === 'input' ? ucGroupHtml() : '')
      )
    })
    .join('')
}

// Search across ALL categories — matched rows grouped under clickable
// "category · section" headers (click = jump to that pane + section).
// Current-category groups list first.
function _renderSearchResults() {
  var tokens = _setQueryTokens()
  var groups = []
  var byKey = new Map()
  var total = 0
  var count = 0
  for (const def of SETTINGS_SHOWN) {
    if (!_rowApplies(def)) continue
    var rows = _rowsForDef(def)
    total += rows.length
    var matched = rows.filter((r) => _rowMatches(r.hay, tokens))
    if (!matched.length) continue
    count += matched.length
    var section = _setSectionTitle(def)
    var gk = `${def.category}|${section}`
    var g = byKey.get(gk)
    if (!g) {
      g = { cat: def.category, section: section, rows: [] }
      byKey.set(gk, g)
      groups.push(g)
    }
    g.rows.push.apply(g.rows, matched)
  }
  groups.sort((a, b) => (a.cat === _settingsSubtab ? 0 : 1) - (b.cat === _settingsSubtab ? 0 : 1))
  var html = groups
    .map(
      (g) =>
        '<div class="hs-mc-settings-group">' +
        '<div class="hs-mc-set-search-hdr" data-set-jump="' +
        escapeHtml(`${g.cat}|${g.section}`) +
        '">' +
        escapeHtml(`${_setCatLabel(g.cat)} · ${g.section}`) +
        '</div>' +
        g.rows.map((r) => r.html).join('') +
        '</div>',
    )
    .join('')
  // action rows (export/import/defaults) — searchable buttons
  var actions = _SET_ACTION_ROWS.filter((a) => _rowMatches(a.hay, tokens))
  total += _SET_ACTION_ROWS.length
  var backup = actions.filter((a) => a !== _SET_ACTION_ROWS[2])
  count += actions.length
  if (backup.length) {
    html +=
      '<div class="hs-mc-settings-group">' +
      '<div class="hs-mc-set-search-hdr" data-set-jump="system|backup / restore">' +
      escapeHtml(t('mc_set_system_backup')) +
      '</div>' +
      backup.map((a) => a.html).join('') +
      '</div>'
  }
  // the reset keeps its place above everything in the results too
  if (actions.includes(_SET_ACTION_ROWS[2])) html = _renderResetAllGroup() + html
  var helpActions = _setHelpActionRows()
  var helpHits = helpActions.filter((a) => _rowMatches(a.hay, tokens))
  total += helpActions.length
  if (helpHits.length) {
    count += helpHits.length
    html +=
      '<div class="hs-mc-settings-group">' +
      '<div class="hs-mc-set-search-hdr" data-set-jump="help|">' +
      escapeHtml(_setCatLabel('help')) +
      '</div>' +
      helpHits.map((a) => a.html).join('') +
      '</div>'
  }
  var clearRow = _sentClearRow()
  total += 1
  if (_rowMatches(clearRow.hay, tokens)) {
    count += 1
    html +=
      '<div class="hs-mc-settings-group">' +
      '<div class="hs-mc-set-search-hdr" data-set-jump="chat|' +
      escapeHtml(t('btn_settings_input')) +
      '">' +
      escapeHtml(`${_setCatLabel('chat')} · ${t('btn_settings_input')}`) +
      '</div>' +
      clearRow.html +
      '</div>'
  }
  var paintRow = _paintBuilderRow()
  total += 1
  if (_rowMatches(paintRow.hay, tokens)) {
    count += 1
    html +=
      '<div class="hs-mc-settings-group">' +
      '<div class="hs-mc-set-search-hdr" data-set-jump="display|' +
      escapeHtml(t('btn_settings_cosmetics')) +
      '">' +
      escapeHtml(`${_setCatLabel('display')} · ${t('btn_settings_cosmetics')}`) +
      '</div>' +
      paintRow.html +
      '</div>'
  }
  var doors = _siteDoorRows()
  total += doors.length
  var doorHits = doors.filter((d) => _rowMatches(d.hay, tokens))
  if (doorHits.length) {
    count += doorHits.length
    html +=
      '<div class="hs-mc-settings-group">' +
      '<div class="hs-mc-set-search-hdr" data-set-jump="system|' +
      escapeHtml(t('lib_sec_privacy')) +
      '">' +
      escapeHtml(`${_setCatLabel('system')} · ${t('lib_sec_privacy')}`) +
      '</div>' +
      doorHits.map((d) => d.html).join('') +
      '</div>'
  }
  // your own slash commands: the block is a form, so a hit jumps to it rather than drawing it twice
  total += 1
  if (_rowMatches(_UC_HAY, tokens)) {
    count += 1
    html +=
      '<div class="hs-mc-settings-group">' +
      '<div class="hs-mc-set-search-hdr" data-set-jump="chat|usercmds">' +
      escapeHtml(`${_setCatLabel('chat')} · ${t('mc_usercmd_title')}`) +
      '</div>' +
      '<div class="hs-mc-setting-row hs-mc-setting-note">' +
      escapeHtml(t('mc_usercmd_hint')) +
      '</div>' +
      '</div>'
  }
  // the follow event lines manager: a list and a form, so a hit jumps to it rather than drawing it twice
  total += 1
  if (_rowMatches(_FE_HAY, tokens)) {
    count += 1
    html +=
      '<div class="hs-mc-settings-group">' +
      '<div class="hs-mc-set-search-hdr" data-set-jump="notifs|followevents">' +
      escapeHtml(`${_setCatLabel('notifs')} · ${t('mc_fe_title')}`) +
      '</div>' +
      '<div class="hs-mc-setting-row hs-mc-setting-note">' +
      escapeHtml(t('mc_fe_channels_hint')) +
      '</div>' +
      '</div>'
  }
  if (!count)
    html =
      '<div class="hs-mc-setting-row hs-mc-setting-note" style="color:var(--hs-fg)">' +
      t('common_no_matches') +
      '</div>'
  return { html: html, count: count, total: total }
}

// ── hand-rendered islands ────────────────────────────────────────────

// what a search for your own slash commands looks for (the block itself is user-commands-ui.js)
const _UC_HAY = 'your own slash commands custom shortcuts macros text expansion command name chat input'
// and for the follow event lines manager (follow-events-ui.js)
const _FE_HAY =
  'follow event lines followed channels went live offline game switch only these games stream events notifications hide'

function _renderMutedGroup() {
  return (
    '<div class="hs-mc-settings-group" data-hs-muted-list>' +
    '<div class="hs-mc-settings-group-title">' +
    t('mc_settings_muted_users') +
    '</div>' +
    (mutedUsers.size === 0
      ? `<div class="hs-mc-setting-row hs-mc-setting-note" style="color:var(--hs-fg);font-size:13px">${t('mc_settings_no_muted')}</div>`
      : Array.from(mutedUsers)
          .sort()
          .map((u) => {
            // Display bare username; data-username keeps the full key for deletion.
            const displayU = u.includes(':') ? u.split(':')[1] : u
            return (
              '<div class="hs-mc-setting-row hs-mc-setting-row-split">' +
              '<span class="hs-mc-setting-label" style="font-size:13px">' +
              escapeHtml(displayU) +
              '</span>' +
              hsXButtonHtml(
                'hs-x-inline hs-mc-unmute-btn',
                t('mc_settings_unmute'),
                'data-username="' + escapeHtml(u) + '" title="' + t('mc_settings_unmute') + '"',
              ) +
              '</div>'
            )
          })
          .join('')) +
    '</div>'
  )
}

// blocked users: the same list the right-click block writes, one row per name with its platform when it has one
function _renderBlockedGroup() {
  return (
    '<div class="hs-mc-settings-group" data-hs-blocked-list>' +
    '<div class="hs-mc-settings-group-title" tabindex="-1">' +
    escapeHtml(t('mc_settings_blocked_users')) +
    '</div>' +
    (blockedUsers.size === 0
      ? `<div class="hs-mc-setting-row hs-mc-setting-note" style="color:var(--hs-fg);font-size:13px">${escapeHtml(t('mc_settings_no_blocked'))}</div>`
      : Array.from(blockedUsers)
          .sort()
          .map((k) => {
            const [plat, name] = k.includes(':') ? k.split(':') : ['', k]
            return (
              '<div class="hs-mc-setting-row hs-mc-setting-row-split">' +
              '<span class="hs-mc-setting-label" style="font-size:13px">' +
              escapeHtml(name) +
              (plat ? ' · ' + escapeHtml(plat) : '') +
              '</span>' +
              hsXButtonHtml(
                'hs-x-inline hs-mc-unblock-btn',
                escapeHtml(t('mc_input_unblock')),
                'data-key="' + escapeHtml(k) + '" title="' + escapeHtml(t('mc_input_unblock')) + '"',
              ) +
              '</div>'
            )
          })
          .join('')) +
    '</div>'
  )
}

// a mute or block came in from the site or another device while this tab is open: the two lists of people are drawn
// again where they stand. no other row, box or scroll moves, and a button the keyboard was on keeps it
function refreshPeopleLists() {
  if (typeof currentTab === 'undefined' || currentTab !== 'settings' || hsPaneTaken()) return
  const root = document.getElementById('hs-mc-messages')
  if (!root) return
  for (const sel of ['[data-hs-muted-list]', '[data-hs-blocked-list]']) {
    const old = root.querySelector(sel)
    if (!old) continue
    const held = old.contains(document.activeElement) ? document.activeElement : null
    const attr = held?.hasAttribute('data-username') ? 'data-username' : 'data-key'
    const was = held?.getAttribute(attr)
    const tpl = document.createElement('template')
    tpl.innerHTML = sel === '[data-hs-muted-list]' ? _renderMutedGroup() : _renderBlockedGroup()
    const next = tpl.content.firstElementChild
    if (!next) continue
    old.replaceWith(next)
    if (was != null) {
      for (const b of /** @type {NodeListOf<HTMLElement>} */ (next.querySelectorAll(`[${attr}]`)))
        if (b.getAttribute(attr) === was) {
          b.focus({ preventScroll: true })
          break
        }
    }
  }
}

// land on the blocked list: scroll it into view and put the keyboard on its first unblock button (its heading when empty)
function focusBlockedList() {
  const group = document.getElementById('hs-mc-messages')?.querySelector('[data-hs-blocked-list]')
  if (!group) return false
  group.scrollIntoView({ block: 'start' })
  const first = group.querySelector('.hs-mc-unblock-btn') || group.querySelector('.hs-mc-settings-group-title')
  first?.focus({ preventScroll: true })
  return true
}

// /blocks: settings › filters, and the list under the keyboard (a pane drawn a frame later is asked once more)
function openBlockedList() {
  switchTab('settings', 'filters')
  if (!focusBlockedList()) requestAnimationFrame(focusBlockedList)
}

// no pings: people whose lines show but never ping you (ping-gate.js). One row per login, with its platform.
function _renderPingIgnoreGroup() {
  return (
    '<div class="hs-mc-settings-group">' +
    '<div class="hs-mc-settings-group-title">' +
    t('mc_settings_ping_ignores') +
    '</div>' +
    (pingIgnores.size === 0
      ? `<div class="hs-mc-setting-row hs-mc-setting-note" style="color:var(--hs-fg);font-size:13px">${t('mc_settings_no_ping_ignores')}</div>`
      : Array.from(pingIgnores)
          .sort()
          .map(
            (k) =>
              '<div class="hs-mc-setting-row hs-mc-setting-row-split">' +
              '<span class="hs-mc-setting-label" style="font-size:13px">' +
              escapeHtml(k.split(':')[1]) +
              ' · ' +
              escapeHtml(k.split(':')[0]) +
              '</span>' +
              hsXButtonHtml(
                'hs-x-inline hs-mc-ping-allow-btn',
                t('mc_settings_ping_allow'),
                'data-key="' + escapeHtml(k) + '" title="' + t('mc_settings_ping_allow') + '"',
              ) +
              '</div>',
          )
          .join('')) +
    '</div>'
  )
}

// Action rows — buttons, not settings, but people search for them.
// Shared between the system pane (_renderBackupGroup) and search results.
const _SET_ACTION_ROWS = [
  {
    hay: 'export settings backup download json save system',
    html:
      '<div class="hs-mc-setting-row hs-mc-setting-row-split">' +
      '<span class="hs-mc-setting-label" data-tip="' +
      escapeHtml(t('mc_set_export_tip')) +
      '">' +
      t('mc_set_export') +
      '</span>' +
      '<button class="hs-mc-settings-btn" data-action="export-settings">' +
      t('mc_set_export_btn') +
      '</button>' +
      '</div>',
  },
  {
    hay: 'import settings restore load json system',
    html:
      '<div class="hs-mc-setting-row hs-mc-setting-row-split">' +
      '<span class="hs-mc-setting-label" data-tip="' +
      escapeHtml(t('mc_set_import_tip')) +
      '">' +
      t('mc_set_import') +
      '</span>' +
      '<button class="hs-mc-settings-btn" data-action="import-settings">' +
      t('mc_set_import_btn') +
      '</button>' +
      '</div>',
  },
  {
    hay: 'default reset all settings factory system',
    html:
      '<div class="hs-mc-setting-row" style="justify-content:flex-end">' +
      '<button class="hs-mc-defaults-btn" title="' +
      escapeHtml(t('mc_set_reset_all_title')) +
      '">' +
      t('mc_set_all_defaults') +
      '</button>' +
      '</div>',
  },
]

// The two getting-started rows of settings › ? (and of search): the first-run tour's way back —
// a person who closed the card by accident, or wants it again, looks for help — and the
// "sending" checklist (send-status.js): which of twitch / kick / youtube are signed in.
function _setHelpActionRows() {
  return [
    {
      hay: 'tour welcome intro introduction first run start guide help show again replay',
      html:
        '<div class="hs-mc-setting-row hs-mc-setting-row-split">' +
        '<span class="hs-mc-setting-label" data-tip="' +
        escapeHtml(t('mc_set_tour_tip')) +
        '">' +
        t('mc_set_tour') +
        '</span>' +
        '<button class="hs-mc-settings-btn" data-action="show-tour">' +
        t('mc_set_tour_btn') +
        '</button>' +
        '</div>',
    },
    {
      hay: 'sending send sign in signed log in login account twitch kick youtube checklist chat help',
      html: sendStatusGroupHtml(),
    },
  ]
}

// "clear sent history" — a button, not a setting. _regSections puts it in chat > input, under
// "remember sent messages"; search finds it like the backup buttons.
function _sentClearRow() {
  return {
    hay: 'clear sent history messages up down arrow recall forget privacy chat input',
    html:
      '<div class="hs-mc-setting-row hs-mc-setting-row-split">' +
      '<span class="hs-mc-setting-label" data-tip="' +
      escapeHtml(t('mc_set_clear_sent_tip')) +
      '">' +
      t('mc_set_clear_sent') +
      '</span>' +
      '<button class="hs-mc-settings-btn" data-action="clear-sent-history">' +
      t('mc_set_clear_sent_btn') +
      '</button>' +
      '</div>',
  }
}

// "design your own name paint": the builder lives on the site's plus settings page, so the panel says so in one plain
// line and links there. A row of its own in the keyboard walk (j/k), Enter opens it. The url is fixed, never from data.
const _PAINT_BUILDER_URL = 'https://heatsync.org/settings/plus'
const _PAINT_BUILDER_ROW = 'plus_paint_builder'
function _paintBuilderRow() {
  const line = t('mc_set_paint_builder')
  return {
    hay: `${line} name paint paints builder design custom plus heatsync.org cosmetics display`.toLowerCase(),
    html:
      `<div class="hs-mc-setting-row hs-mc-paint-link" data-set-row="${_PAINT_BUILDER_ROW}">` +
      `<a href="${_PAINT_BUILDER_URL}" target="_blank" rel="noopener noreferrer">${escapeHtml(line)} \u2197\uFE0E</a>` +
      '</div>',
  }
}

// "your data": erasing your chat lines, exporting your data and deleting the account are pages of the site, not
// settings, so the privacy section says where they live in one plain line each and links there (the same row and
// look as the paint builder's), and so does the account's privacy switches. The urls are fixed, never from data.
// /erase needs no account; the account page asks for the sign-in itself.
const _SITE_DOORS = [
  // the account's privacy switches (settings › safety › privacy) are the site's, not copied here: signed out there is
  // no account to hold them, so this line is not drawn
  {
    id: 'door_privacy',
    url: 'https://heatsync.org/settings/safety',
    key: 'mc_set_door_privacy',
    account: true,
    hay: 'privacy safety public identity chatter stats chat logs delist channel own name',
  },
  {
    id: 'door_erase',
    url: 'https://heatsync.org/erase',
    key: 'mc_set_door_erase',
    hay: 'erase remove delete my messages chat lines logs archive public forget privacy rights',
  },
  {
    id: 'door_account',
    url: 'https://heatsync.org/settings',
    key: 'mc_set_door_account',
    hay: 'account export my data download delete account close gdpr privacy rights',
  },
]
function _siteDoorRows() {
  return _SITE_DOORS
    .filter((d) => !d.account || hsAuthToken)
    .map((d) => {
      const line = t(d.key)
      return {
        id: d.id,
        hay: `${line} ${d.hay} heatsync.org`.toLowerCase(),
        html:
          `<div class="hs-mc-setting-row hs-mc-paint-link" data-set-row="${d.id}">` +
          `<a href="${d.url}" target="_blank" rel="noopener noreferrer">${escapeHtml(line)} \u2197\uFE0E</a>` +
          '</div>',
      }
    })
}

function _renderBackupGroup() {
  return (
    '<div class="hs-mc-settings-group">' +
    '<div class="hs-mc-settings-group-title">' +
    t('mc_set_backup_restore') +
    '</div>' +
    _SET_ACTION_ROWS[0].html +
    _SET_ACTION_ROWS[1].html +
    '</div>'
  )
}

// reset everything: the first thing on the system page, above its first section
function _renderResetAllGroup() {
  return '<div class="hs-mc-settings-group">' + _SET_ACTION_ROWS[2].html + '</div>'
}

// The filter rules editor (rows, add/edit form, live count) is filter-rules-ui.js.

// Compose one category pane: registry sections + that category's islands.
// Per-page reset — mirrors the site's per-section-header `default` button so
// one click restores THIS page's registry settings without touching the rest.
// (System keeps the all-settings button in _SET_ACTION_ROWS; this one is
// page-scoped.)
function _renderPageDefaultsRow(cat) {
  return (
    '<div class="hs-mc-setting-row" style="justify-content:flex-end;padding-top:6px">' +
    '<button class="hs-mc-pagedefaults-btn" data-set-cat="' +
    escapeHtml(cat) +
    '" title="' +
    escapeHtml(t('mc_set_page_reset_title')) +
    '">' +
    t('mc_set_default') +
    '</button>' +
    '</div>'
  )
}

// Basic view must never look like the whole product — a pane that quietly
// drops two-thirds of its rows reads as "that setting is gone". Say what's
// hidden and where it went, every pane, every time.
function _basicHint(cat) {
  if (_setShowAll) return ''
  var hidden = SETTINGS.filter((d) => d.category === cat && !d.basic && _rowApplies(d)).length
  if (!hidden) return ''
  return (
    '<div class="hs-mc-set-keyhint" data-set-scope-hint="1">' +
    t(hidden === 1 ? 'mc_set_basic_hint_one' : 'mc_set_basic_hint_many', [
      String(hidden),
      '<button class="hs-mc-set-scope-btn hs-mc-set-scope-inline">' + t('mc_set_show_all') + '</button>',
    ]) +
    '</div>'
  )
}

function _renderCategoryPane(cat) {
  return _renderCategoryPaneInner(cat) + _basicHint(cat)
}

function _renderCategoryPaneInner(cat) {
  if (cat === 'help') return _renderHelpPane()
  if (cat === 'mod') return _renderPageDefaultsRow(cat) + _regSections(cat)
  if (cat === 'filters') {
    // messages, rules, people, content: the rules form and the lists of people are hand-drawn, so each sits where
    // its section would
    return (
      _renderPageDefaultsRow(cat) +
      _regSections(cat, ['messages']) +
      _renderFilterRulesGroup() +
      _regSections(cat, ['people']) +
      _renderMutedGroup() +
      _renderBlockedGroup() +
      _renderPingIgnoreGroup() +
      _regSections(cat, ['content'])
    )
  }
  if (cat === 'notifs') {
    // the rules of what pings you sit with the sound that pings you, the followed channels with the stream events
    return (
      _renderPageDefaultsRow(cat) +
      _regSections(cat, ['when you get @mentioned']) +
      mrGroupHtml() +
      _regSections(cat, ['when the window is away', 'streamer mode']) +
      _regSections(cat, ['stream events']) +
      feGroupHtml() +
      _regSections(cat, ['inline notifications', 'alerts', 'cross-platform follow'])
    )
  }
  if (cat === 'system') {
    return _renderResetAllGroup() + _regSections(cat) + _renderBackupGroup()
  }
  return _renderPageDefaultsRow(cat) + _regSections(cat)
}

// ─── settings export / import ────────────────────────────────────────────
// Export: dumps ui_settings (sync) + all hs_*/viewer_* keys and registry
// local-mirror keys (local) into a single JSON. Import: file picker → JSON parse → schema-validate → merge into
// storage. Both areas restored. Errors toast, don't throw.
// Private stores that must NEVER ride an export: mention/chat buffers, per-user notes, whispers, crash
// ring ("captured locally only"), and the picked sound files (hs_sfx_*: up to
// 256 kb each, per device by design — rules and the mention sound export only
// the file's name), and the sent-message history (hs_sent_history: what you typed, this device only). Import skips the same set so a crafted file can't overwrite
// them either. (hs_modlog_v1 — who was banned where, and by whom — is private too.)
var _SETTINGS_PRIVATE_KEY_RE = /^hs_(mentions_v2|user_notes|errors|irc_|kick_|yt_|whisper|sfx_|sent_history|modlog)/
// local-mirror settings (keyword highlights, filter rules) live under
// unprefixed mirror keys — allowlist them alongside the hs_/viewer_ namespaces
// or the export silently drops them (derived from the registry, never hand-listed)
var _SETTINGS_MIRROR_KEYS = new Set(SETTINGS.filter((d) => d.mirrorKey).map((d) => d.mirrorKey))
async function _exportAllSettings() {
  try {
    var syncObj = await browser.storage.sync.get(null)
    var localObj = await browser.storage.local.get(null)
    var hsLocal = {}
    Object.keys(localObj).forEach((k) => {
      if (k.indexOf('hs_') !== 0 && k.indexOf('viewer_') !== 0 && !_SETTINGS_MIRROR_KEYS.has(k)) return
      if (_SETTINGS_PRIVATE_KEY_RE.test(k)) return
      hsLocal[k] = localObj[k]
    })
    var bundle = {
      kind: 'heatsync-settings',
      version: 1,
      exportedAt: new Date().toISOString(),
      sync: { ui_settings: syncObj.ui_settings || {} },
      local: hsLocal,
    }
    var blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' })
    var url = URL.createObjectURL(blob)
    var a = document.createElement('a')
    a.href = url
    a.download = `heatsync-settings-${new Date().toISOString().slice(0, 10)}.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => {
      URL.revokeObjectURL(url)
    }, 1000)
    showToast(t('mc_settingsui_export_ok'), 'info')
  } catch (err) {
    showToast(t('mc_settingsui_export_failed', [err?.message ? err.message : t('mc_common_unknown')]), 'error')
  }
}

// A value a file carries for a setting has to be one that setting can hold. Reading falls
// back to the default for anything else, so a wrong one never showed: it sat in storage,
// synced to every device, and the import said it had worked. Keys the registry does not
// know (tab order, panel sizes) pass through to the store's own sanitizer as before.
// `sync` = the ui_settings bag, else the local one (a mirrored setting lives under its mirror key).
function _importFit(bag, sync) {
  var out = {}
  var left = 0
  Object.keys(bag).forEach((k) => {
    var def = SETTINGS.find((d) =>
      sync ? d.key === k && d.scope !== 'local' : d.scope === 'local' ? d.key === k : d.mirrorKey === k,
    )
    if (!def) {
      out[k] = bag[k]
      return
    }
    var v = coerceSettingValue(def, bag[k])
    // a switch takes true or false: coercion alone would read any text as "on"
    var fits =
      v !== undefined &&
      validateSettingValue(def, v) &&
      (def.type !== 'bool' || typeof bag[k] === 'boolean' || !!def.coerce)
    if (fits) out[k] = v
    else left++
  })
  return { out, left }
}

async function _importAllSettings() {
  return new Promise((resolve) => {
    var input = document.createElement('input')
    input.type = 'file'
    input.accept = 'application/json,.json'
    input.style.display = 'none'
    input.onchange = async () => {
      var file = input.files?.[0]
      input.remove()
      if (!file) {
        resolve(false)
        return
      }
      if (file.size > 2 * 1024 * 1024) {
        showToast(t('mc_settingsui_file_too_large'), 'error')
        resolve(false)
        return
      }
      try {
        var txt = await file.text()
        var data = JSON.parse(txt)
        if (data?.kind !== 'heatsync-settings') {
          showToast(t('mc_settingsui_not_heatsync_file'), 'error')
          resolve(false)
          return
        }
        var writes = []
        var left = 0
        var ui = data.sync?.ui_settings
        if (ui && typeof ui === 'object' && !Array.isArray(ui)) {
          var fitUi = _importFit(ui, true)
          left += fitUi.left
          // Merge — preserve any keys absent from the import. The SW's serialized
          // rmw chain owns the write (and sanitizes it, so corrupt fields don't
          // leak in); a local get→merge→set would race concurrent writes.
          if (Object.keys(fitUi.out).length)
            writes.push(
              writeUiSettings(fitUi.out).then((ok) => {
                if (!ok) throw new Error('ui_settings write failed')
              }),
            )
        }
        if (data.local && typeof data.local === 'object' && !Array.isArray(data.local)) {
          var safeLocal = {}
          Object.keys(data.local).forEach((k) => {
            if (k.length < 1 || k.length > 128) return
            if (k.indexOf('hs_') !== 0 && k.indexOf('viewer_') !== 0 && !_SETTINGS_MIRROR_KEYS.has(k)) return
            if (_SETTINGS_PRIVATE_KEY_RE.test(k)) return
            safeLocal[k] = data.local[k]
          })
          var fitLocal = _importFit(safeLocal, false)
          left += fitLocal.left
          if (Object.keys(fitLocal.out).length) writes.push(browser.storage.local.set(fitLocal.out))
        }
        // nothing in the file could be used: say so, change nothing, stay on the page.
        // (an export of an untouched profile holds nothing at all, and is a good file)
        if (!writes.length && left) {
          showToast(t('mc_settingsui_not_heatsync_file'), 'error')
          resolve(false)
          return
        }
        await Promise.all(writes)
        showToast(left ? t('mc_settingsui_import_partial', [String(left)]) : t('mc_settingsui_import_ok'), 'info')
        setTimeout(() => {
          try {
            location.reload()
          } catch (_) {}
        }, 800)
        resolve(true)
      } catch (err) {
        showToast(
          t('mc_settingsui_import_failed', [err?.message ? err.message : t('mc_settingsui_parse_error')]),
          'error',
        )
        resolve(false)
      }
    }
    document.body.appendChild(input)
    input.click()
  })
}

// settings › help — the one help: keys for this pane, then the slash commands.
// Esc (or ?) goes back to the cell it was opened from.
const _SET_HELP_KEYS = [
  ['/', 'mc_set_h_search'],
  ['1-7', 'mc_set_h_category'],
  ['↑ ↓', 'mc_set_h_move'],
  ['← →', 'mc_set_h_adjust'],
  ['enter', 'mc_set_h_toggle'],
  ['bksp', 'mc_set_h_reset_row'],
  ['esc', 'mc_set_h_close_clear'],
  ['?', 'mc_set_h_this_help'],
]
const _SET_HELP_VIM = [
  ['j k', 'mc_set_h_move'],
  ['h l', 'mc_set_h_adjust'],
  ['gg G', 'mc_set_h_first_last'],
  ['za', 'mc_set_h_fold'],
  ['d', 'mc_set_h_reset_row'],
  ['H L', 'mc_set_h_prev_next'],
  ['spc r', 'mc_set_h_rows'],
  ['spc l', 'mc_set_h_readline'],
]
// The chat's own keys, anywhere on the page — what no pane's key list said. alt combos always work
// (vi mode or not). Every global key the overlay binds belongs here: main-overlay.js (alt+digit,
// alt+bracket, alt+r) names this list, and tests/key-help.test.js holds the two together.
const _SET_HELP_CHAT = [
  ['alt 1-9', 'mc_set_h_nth_tab'],
  ['alt [ ]', 'mc_set_h_tab_cycle'],
  ['alt r', 'mc_set_h_rows'],
  ['alt l', 'mc_set_h_readline'],
  ['ctrl f /', 'mc_set_h_filter_chat'],
  ['alt t', 'mc_set_h_send_next'],
  ['alt shift 1-6', 'mc_set_h_send_switch'],
  ['? ctrl / f1', 'mc_set_h_this_help'],
]
// row mode (row-mode.js): the keys once you are in it
const _SET_HELP_ROWS = [
  ['j k', 'mc_set_h_move'],
  ['g G', 'mc_set_h_first_last'],
  ['enter', 'mc_set_h_row_menu'],
  ['enter', 'mc_set_h_row_mention'],
  ['r', 'mc_set_h_row_reply'],
  ['esc', 'mc_set_h_row_leave'],
]
/** the commands of the help pane: per section its title, then one row per command (usage in bold, its words after) */
function _helpCmdRows() {
  const cmds = slashCommandsFor('ext')
  return SLASH_SECTIONS.map((sec) => {
    const rows = sec.cmds
      .flatMap((n) => cmds.find((c) => c.cmd === n) ?? [])
      .map(
        (c) =>
          `<div class="hs-mc-set-help-cmd"><b>${escapeHtml(`/${c.cmd}${c.args ? ` ${c.args}` : ''}`)}</b> ${escapeHtml(slashDesc(c))}</div>`,
      )
    return rows.length
      ? `<div class="hs-mc-set-help-title">${escapeHtml(t(`slash_sec_${sec.key}`))}</div>${rows.join('')}`
      : ''
  }).join('')
}

function _renderHelpPane() {
  function grid(pairs) {
    return pairs
      .map((kv) => `<span class="hs-mc-set-help-key">${escapeHtml(kv[0])}</span><span>${escapeHtml(t(kv[1]))}</span>`)
      .join('')
  }
  return (
    '<div class="hs-mc-set-help-pane">' +
    _setHelpActionRows()
      .map((a) => a.html)
      .join('') +
    '<div class="hs-mc-set-help-title">' +
    t('mc_set_h_keys') +
    '</div>' +
    `<div class="hs-mc-set-help-grid">${grid(_SET_HELP_KEYS)}</div>` +
    '<div class="hs-mc-set-help-title">' +
    t('mc_set_h_chat') +
    '</div>' +
    `<div class="hs-mc-set-help-grid">${grid(_SET_HELP_CHAT)}</div>` +
    '<div class="hs-mc-set-help-title">' +
    t('mc_set_h_rows') +
    '</div>' +
    `<div class="hs-mc-set-help-grid">${grid(_SET_HELP_ROWS)}</div>` +
    (viModeEnabled
      ? `<div class="hs-mc-set-help-title">vi</div><div class="hs-mc-set-help-grid">${grid(_SET_HELP_VIM)}</div>`
      : '') +
    '<div class="hs-mc-set-help-title">' +
    t('mc_set_h_commands') +
    '</div>' +
    `<div class="hs-mc-set-help-cmds">${_helpCmdRows()}<div class="hs-mc-set-help-cmd">${escapeHtml(t('mc_set_h_full_list'))}</div></div>` +
    '</div>'
  )
}

// ─── settings keyboard nav — roving focus, vim-first ────────────────
// One document-level listener (bound once). Bare-letter motions
// (j/k/h/l/g/G/d/z) gate on viModeEnabled; arrows, Enter, /, Esc and
// Backspace always work. Letters typed into the search box stay there.
let _setKeysBound = false
let _setPendingKey = ''
function _setVisibleRows() {
  const msgsEl = document.getElementById('hs-mc-messages')
  return msgsEl ? [...msgsEl.querySelectorAll('[data-set-row]')] : []
}
function _setFocusMove(rows, i) {
  if (!rows.length) return
  const next = Math.max(0, Math.min(rows.length - 1, i))
  rows.forEach((r) => {
    r.classList.remove('hs-mc-set-row-focus')
  })
  rows[next].classList.add('hs-mc-set-row-focus')
  _setFocusRow = rows[next].dataset.setRow
  rows[next].scrollIntoView({ block: 'nearest' })
}
function _setRowDef(row) {
  const key = (row.dataset.setRow || '').split(':')[0]
  // a merged row is no registry key: the row stands in for its def (merged: true), read and written through getMerged / setMerged
  return _SETTINGS_BY_KEY.get(key) || (MERGED_ROWS[key] ? { ...MERGED_ROWS[key], key, merged: true } : undefined)
}
function _setRowActivate(row) {
  if (ucRowKey(row, 'Enter') || feRowKey(row, 'Enter')) return // a command of yours: load it; the follow list: open it
  const pill = row.querySelector('button.hs-mc-toggle-pill[data-set-key], button.hs-mc-toggle-pill[data-set-merged]')
  if (pill) {
    pill.click()
    return
  }
  const seg = row.querySelector('.hs-mc-size-btn[data-set-key], .hs-mc-size-btn[data-set-merged]')
  if (seg) {
    _setRowAdjust(row, 1)
    return
  }
  const ctl = row.querySelector('select[data-set-key], input[data-set-key], textarea[data-set-key]')
  if (ctl) {
    ctl.focus()
    return
  }
  row.querySelector('[data-sfx-action="pick"]')?.click() // the sound-file row: Enter opens the dialog
  if (row.dataset.setRow === _PAINT_BUILDER_ROW) row.querySelector('a[href]')?.click() // the paint builder link
  if (_SITE_DOORS.some((d) => d.id === row.dataset.setRow)) row.querySelector('a[href]')?.click() // erase / export / delete
}
function _setRowAdjust(row, dir) {
  const def = _setRowDef(row)
  if (!def) return
  if (def.type === 'enum') {
    // what the row shows, not the static union: a bitmap face has only some sizes
    const opts = (def.merged ? def.options : resolveOptions(/** @type {SettingDef} */ (def), getSetting)) || []
    if (!opts.length) return
    const i = opts.findIndex((o) => o.value === (def.merged ? getMerged(def.key) : getSetting(def.key)))
    const o = opts[(i + dir + opts.length) % opts.length]
    if (def.merged) setMerged(def.key, o.value)
    else setSetting(def.key, o.value)
    renderSettingsTab()
  } else if (def.type === 'range') {
    const v = getSetting(def.key) + dir * def.options.step
    setSetting(def.key, v)
    renderSettingsTab()
  }
}
function _setRowReset(row) {
  const def = _setRowDef(row)
  if (!def || ('noReset' in def && def.noReset)) return
  if (def.merged) {
    setMerged(def.key, def.default)
    renderSettingsTab()
    return
  }
  // sub-rows (boolmap/multiselect options) reset exactly that option,
  // not the whole map
  const sub = (row.dataset.setRow || '').split(':')[1]
  if (def.type === 'boolmap' && sub !== undefined) {
    const opt = def.options.find((o) => String(o.value) === sub)
    if (opt) {
      const map = Object.assign({}, getSetting(def.key))
      map[opt.value] = opt.default
      setSetting(def.key, map)
    }
  } else if (def.type === 'multiselect' && sub !== undefined) {
    const cur = getSetting(def.key)
    const inDefault = def.default.includes(sub)
    setSetting(def.key, inDefault ? (cur.includes(sub) ? cur : cur.concat(sub)) : cur.filter((x) => x !== sub))
  } else {
    setSetting(def.key, def.default)
  }
  renderSettingsTab()
}
function _bindSettingsKeyboard() {
  if (_setKeysBound) return
  _setKeysBound = true
  document.addEventListener(
    'keydown',
    (e) => {
      if (currentTab !== 'settings') return
      const msgsEl = document.getElementById('hs-mc-messages')
      if (!msgsEl?.querySelector('.hs-mc-settings-panel')) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const searchEl = msgsEl.querySelector('input.hs-mc-set-search')
      const t = e.target
      const inSearch = t === searchEl
      const typing = t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))
      const rows = _setVisibleRows()
      const idx = rows.findIndex((r) => r.dataset.setRow === _setFocusRow)

      if (inSearch) {
        if (e.key === 'Escape') {
          e.preventDefault()
          _setQuery = ''
          renderSettingsTab()
        } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
          e.preventDefault()
          searchEl.blur()
          _setFocusMove(rows, 0)
        }
        return // everything else is query text
      }
      // enter in a mention rule's pattern box previews it, as on the site
      if (e.key === 'Enter' && !e.isComposing && t.dataset?.mrField === 'pattern') {
        e.preventDefault()
        mrPreview(t.closest('.hs-mc-mr-form'))
        return
      }
      if (typing) return // free typing in textareas / inputs / selects

      const vim = viModeEnabled
      const k = e.key
      if (k === '/') {
        e.preventDefault()
        if (searchEl) searchEl.focus()
        return
      }
      if (k === '?') {
        e.preventDefault()
        _gotoSetSubtab(_settingsSubtab === 'help' ? _setHelpFrom : 'help')
        return
      }
      if (k === 'Escape') {
        if (_settingsSubtab === 'help') {
          _gotoSetSubtab(_setHelpFrom)
          return
        }
        if (_setQuery) {
          _setQuery = ''
          renderSettingsTab()
          return
        }
        rows.forEach((r) => {
          r.classList.remove('hs-mc-set-row-focus')
        })
        _setFocusRow = null
        return
      }
      // 1-7 jump straight to a category
      if (k.length === 1 && k >= '1' && k <= '7') {
        e.preventDefault()
        _setFocusRow = null
        _gotoSetSubtab(_SET_SUBTAB_ORDER[+k - 1])
        return
      }
      if (k === 'ArrowLeft' && idx >= 0) {
        e.preventDefault()
        _setRowAdjust(rows[idx], -1)
        return
      }
      if (k === 'ArrowRight' && idx >= 0) {
        e.preventDefault()
        _setRowAdjust(rows[idx], 1)
        return
      }
      if (k === 'ArrowDown' || (vim && k === 'j')) {
        e.preventDefault()
        _setFocusMove(rows, idx + 1)
        _setPendingKey = ''
        return
      }
      if (k === 'ArrowUp' || (vim && k === 'k')) {
        e.preventDefault()
        _setFocusMove(rows, idx - 1)
        _setPendingKey = ''
        return
      }
      if ((k === 'Enter' || k === ' ') && idx >= 0) {
        e.preventDefault()
        _setRowActivate(rows[idx])
        return
      }
      if (k === 'Delete' && idx >= 0 && (ucRowKey(rows[idx], k) || feRowKey(rows[idx], k))) {
        e.preventDefault()
        return
      }
      if (k === 'Backspace' && idx >= 0) {
        e.preventDefault()
        _setRowReset(rows[idx])
        return
      }
      if (!vim) return
      if (k === 'g') {
        if (_setPendingKey === 'g') {
          _setPendingKey = ''
          e.preventDefault()
          _setFocusMove(rows, 0)
        } else _setPendingKey = 'g'
        return
      }
      if (k === 'G') {
        e.preventDefault()
        _setPendingKey = ''
        _setFocusMove(rows, rows.length - 1)
        return
      }
      if (k === 'h' && idx >= 0) {
        e.preventDefault()
        _setRowAdjust(rows[idx], -1)
        return
      }
      if (k === 'l' && idx >= 0) {
        e.preventDefault()
        _setRowAdjust(rows[idx], 1)
        return
      }
      if (k === 'H' || k === 'L') {
        e.preventDefault()
        const cur = _SET_SUBTAB_ORDER.indexOf(_settingsSubtab)
        const len = _SET_SUBTAB_ORDER.length
        _setFocusRow = null
        _gotoSetSubtab(_SET_SUBTAB_ORDER[(cur + (k === 'L' ? 1 : len - 1)) % len])
        return
      }
      if (k === 'd' && idx >= 0) {
        e.preventDefault()
        _setRowReset(rows[idx])
        return
      }
      if (k === 'z') {
        _setPendingKey = 'z'
        return
      }
      if (k === 'a' && _setPendingKey === 'z') {
        _setPendingKey = ''
        if (idx >= 0) {
          const fold = rows[idx].closest('.hs-mc-settings-group')
          const title = fold?.querySelector('[data-set-fold]')
          if (title) {
            e.preventDefault()
            title.click()
          }
        }
        return
      }
      _setPendingKey = ''
    },
    { signal: mcSignal },
  )
}

function renderSettingsTab() {
  // a setting echoed back from storage redraws this tab: not over a confirm it opened itself
  if (hsPaneTaken()) return
  var msgsEl = document.getElementById('hs-mc-messages')
  if (!msgsEl) return

  _clearMessageIndices()

  // Scroll preservation — #hs-mc-messages is the actual scroll parent
  // (the panel grows inside it); keep its scroll across re-renders of
  // the same logical pane (toggle/applier-triggered rebuilds)
  var hadPanel = !!msgsEl.querySelector('.hs-mc-settings-panel')
  var paneCtx = `${_settingsSubtab}|${_setQuery}`
  // The panel is position:absolute inset:0 and ONLY .hs-mc-set-subtab-body
  // scrolls — #hs-mc-messages itself never does, so preserving its scrollTop was
  // always 0 and every toggle reset the view to the top. Capture the inner body.
  var oldBody = msgsEl.querySelector('.hs-mc-set-subtab-body')
  var keepScroll = hadPanel && paneCtx === _setPaneCtx && oldBody ? oldBody.scrollTop : 0

  var searchActive = _setQueryTokens().length > 0
  var bodyContent
  var countLabel = ''
  if (searchActive) {
    var res = _renderSearchResults()
    bodyContent = res.html
    countLabel = `${res.count}/${res.total}`
  } else {
    bodyContent = _renderCategoryPane(_settingsSubtab)
  }

  // All values in the template are from module state or escapeHtml'd -- no raw user input
  msgsEl.innerHTML =
    '<div class="hs-mc-settings-panel">' +
    _renderSetSubtabBar() +
    '<div class="hs-mc-set-searchbar">' +
    '<input class="hs-mc-set-search" type="search" placeholder="' +
    escapeHtml(t('mc_set_search_ph')) +
    '" value="' +
    escapeHtml(_setQuery) +
    '">' +
    '<span class="hs-mc-set-search-count">' +
    countLabel +
    '</span>' +
    '<button class="hs-mc-set-scope-btn" title="' +
    (_setShowAll ? t('mc_set_scope_all_tip') : t('mc_set_scope_basic_tip')) +
    '">' +
    (_setShowAll ? t('mc_set_scope_all') : t('mc_set_scope_basic')) +
    '</button>' +
    '</div>' +
    '<div class="hs-mc-set-subtab-body">' +
    bodyContent +
    '</div>' +
    '</div>'

  // the sending checklist (settings › ? and search) answers after the pane is drawn
  sendStatusFill(msgsEl)

  // Controls render with live values inline (getSetting); only keyboard
  // focus needs restoring.
  if (_setFocusRow) {
    var fr = msgsEl.querySelector(`[data-set-row="${CSS.escape(_setFocusRow)}"]`)
    if (fr) fr.classList.add('hs-mc-set-row-focus')
    else _setFocusRow = null
  }
  _setPaneCtx = paneCtx
  // Restore onto the freshly-rebuilt inner body (innerHTML replaced the old one).
  if (keepScroll) {
    var newBody = msgsEl.querySelector('.hs-mc-set-subtab-body')
    if (newBody) newBody.scrollTop = keepScroll
  }

  // Wire up toggles via event delegation
  if (msgsEl._hsSettingsClick) msgsEl.removeEventListener('click', msgsEl._hsSettingsClick)
  msgsEl._hsSettingsClick = function settingsClick(e) {
    // Sub-tab navigation
    var subtabBtn = e.target.closest('.hs-mc-set-subtab[data-set-subtab]')
    if (subtabBtn) {
      var next = subtabBtn.dataset.setSubtab
      if (next && next !== _settingsSubtab) _gotoSetSubtab(next)
      return
    }

    // Settings export / import buttons
    var settingsActionBtn = e.target.closest('.hs-mc-settings-btn[data-action]')
    if (settingsActionBtn) {
      var action = settingsActionBtn.dataset.action
      if (action === 'export-settings') {
        _exportAllSettings()
      } else if (action === 'import-settings') {
        _importAllSettings()
      } else if (action === 'show-tour' && typeof tourReopen === 'function') {
        tourReopen()
      } else if (action === 'send-login') {
        sendStatusLogin(settingsActionBtn.dataset.plat)
      } else if (action === 'clear-sent-history') {
        hsSentHistoryClear().then(() => showToast(t('mc_set_clear_sent_done'), 'info'))
      }
      return
    }

    // [reload] chip — value differs from the boot snapshot; apply it now
    if (e.target.closest('[data-set-reload]')) {
      location.reload()
      return
    }

    // search result header — jump to that category + section
    var jumpHdr = e.target.closest('[data-set-jump]')
    if (jumpHdr) {
      var jump = jumpHdr.dataset.setJump.split('|')
      _setQuery = ''
      _setFocusRow = null
      _setSettingsSubtab(jump[0])
      renderSettingsTab()
      var tgt = [...msgsEl.querySelectorAll('[data-set-fold]')].find((el2) => el2.dataset.setFold === jump[1])
      if (tgt) tgt.scrollIntoView({ block: 'start' })
      return
    }

    // basic ⇄ all
    var scopeBtn = e.target.closest('.hs-mc-set-scope-btn')
    if (scopeBtn) {
      _setShowAll = !_setShowAll
      _saveShowAll()
      renderSettingsTab()
      return
    }

    // Section fold/unfold
    var foldTitle = e.target.closest('.hs-mc-settings-group-title[data-set-fold]')
    if (foldTitle) {
      var foldId = `${_settingsSubtab}|${foldTitle.dataset.setFold}`
      if (_setCollapsed.has(foldId)) _setCollapsed.delete(foldId)
      else _setCollapsed.add(foldId)
      _saveCollapsedSections()
      renderSettingsTab()
      return
    }

    // Filter rule actions (toggle/delete/add) — data-fr-action
    var frEl = e.target.closest('[data-fr-action]')
    if (frEl && !/^(SELECT|INPUT|TEXTAREA)$/.test(frEl.tagName)) {
      _handleFilterRuleAction(frEl, msgsEl)
      return
    }

    // Your own slash commands (save / edit / remove) — data-uc-action
    var ucEl = e.target.closest('[data-uc-action]')
    if (ucEl) {
      ucHandleAction(ucEl)
      return
    }

    // Chat sound file controls (@mention sound row) — data-sfx-action
    var sfxEl = e.target.closest('[data-sfx-action]')
    if (sfxEl) {
      sfxHandleAction(sfxEl)
      return
    }

    // Push test button — data-push-test
    var ptEl = e.target.closest('[data-push-test]')
    if (ptEl) {
      pushTestClick(ptEl)
      return
    }

    // Theme row (preset tiles, copy, paste) — data-th-action
    var thEl = e.target.closest('[data-th-action]')
    if (thEl) {
      themeHandleAction(thEl)
      return
    }

    // Mention rule editor (server-side rules) — data-mr-action
    var mrEl = e.target.closest('[data-mr-action]')
    if (mrEl && !/^(SELECT|INPUT|TEXTAREA)$/.test(mrEl.tagName)) {
      mrHandleAction(mrEl)
      return
    }

    // Registry controls — data-set-key (registry-rendered) covers every
    // pill, size button, and multiselect chip; selects/inputs/textareas
    // are handled by the change/input listeners below.
    var mergedCtl = e.target.closest('[data-set-merged]')
    if (mergedCtl) {
      handleMergedControl(mergedCtl)
      return
    }
    var regCtl = e.target.closest('[data-set-key]')
    if (regCtl && !/^(SELECT|INPUT|TEXTAREA)$/.test(regCtl.tagName)) {
      handleRegistryControl(regCtl)
      return
    }

    var unmuteBtn = e.target.closest('.hs-mc-unmute-btn[data-username]')
    if (unmuteBtn) {
      var username = unmuteBtn.dataset.username
      if (username) {
        // data-username stores the full namespaced key (e.g. twitch:alice); also
        // clear legacy bare form so old storage entries don't linger.
        var unmuteBare = username.includes(':') ? username.split(':')[1] : username
        mutedUsers.delete(username)
        if (unmuteBare !== username) mutedUsers.delete(unmuteBare)
        safeSendMessage({ type: 'unmute_user', username: username })
        restoreMcUnmutedDom(unmuteBare)
        renderMessages(currentTab)
        renderSettingsTab()
      }
      return
    }

    var unblockBtn = e.target.closest('.hs-mc-unblock-btn[data-key]')
    if (unblockBtn) {
      unblockListed(unblockBtn.dataset.key).then(renderSettingsTab)
      return
    }

    var pingAllowBtn = e.target.closest('.hs-mc-ping-allow-btn[data-key]')
    if (pingAllowBtn) {
      var _pk = pingAllowBtn.dataset.key.split(':')
      if (_pk.length === 2) setPingIgnore(_pk[1], _pk[0], false) // the list redraws when the background writes it
      return
    }

    var defaultsBtn = e.target.closest('.hs-mc-defaults-btn')
    if (defaultsBtn) {
      resetSettingsToDefaults()
      if (typeof showToast === 'function') showToast(t('mc_settingsui_reset_all'), 'success')
      return
    }
    var pageDefaultsBtn = e.target.closest('.hs-mc-pagedefaults-btn')
    if (pageDefaultsBtn) {
      var _pdCat = pageDefaultsBtn.dataset.setCat
      resetSettingsToDefaults(_pdCat)
      if (typeof showToast === 'function') showToast(t('mc_settingsui_reset_category', [_pdCat]), 'success')
      return
    }
  }
  msgsEl.addEventListener('click', msgsEl._hsSettingsClick)

  // Input handler — search box, registry text/textarea (debounced) + range
  if (msgsEl._hsSettingsInput) msgsEl.removeEventListener('input', msgsEl._hsSettingsInput)
  var _setInputDebounce = {}
  var _setSearchDebounce = null
  msgsEl._hsSettingsInput = function settingsInput(e) {
    var search = e.target.closest('input.hs-mc-set-search')
    if (search) {
      if (_setSearchDebounce) cleanup.clearTimeout(_setSearchDebounce)
      _setSearchDebounce = cleanup.setTimeout(() => {
        _setQuery = search.value
        renderSettingsTab()
        // re-render replaced the input — restore focus + caret
        var fresh = msgsEl.querySelector('input.hs-mc-set-search')
        if (fresh) {
          fresh.focus()
          fresh.setSelectionRange(fresh.value.length, fresh.value.length)
        }
      }, 150)
      return
    }
    var regInput = e.target.closest('[data-set-key]')
    if (regInput) {
      var def = _SETTINGS_BY_KEY.get(regInput.dataset.setKey)
      if (!def) return
      if (def.type === 'range') {
        var scale = def.displayScale || 1
        setSetting(def.key, parseFloat(regInput.value) / scale)
        var valEl = regInput.parentElement.querySelector('.hs-mc-set-range-val')
        if (valEl) valEl.textContent = regInput.value
        _syncRowModEdge(regInput, def)
        return
      }
      if (def.type === 'text') {
        if (_setInputDebounce[def.key]) cleanup.clearTimeout(_setInputDebounce[def.key])
        _setInputDebounce[def.key] = cleanup.setTimeout(() => {
          setSetting(def.key, regInput.value)
          _syncRowModEdge(regInput, def)
        }, 400)
        return
      }
    }
  }
  msgsEl.addEventListener('input', msgsEl._hsSettingsInput)

  // Change handler — registry selects
  if (msgsEl._hsSettingsChange) msgsEl.removeEventListener('change', msgsEl._hsSettingsChange)
  msgsEl._hsSettingsChange = function settingsChange(e) {
    var thIn = e.target.closest('[data-th-slot], [data-th-code]')
    if (thIn) {
      themeHandleChange(thIn)
      return
    }
    var regSel = e.target.closest('select[data-set-key]')
    if (regSel) {
      var selKey = regSel.dataset.setKey
      if (selKey === 'fontFamily') {
        var fam = regSel.value
        var snapped = snapSize(fam, getSetting('fontSize'))
        if (snapped !== getSetting('fontSize')) setSetting('fontSize', snapped, { silent: true })
        setSetting('fontFamily', fam) // fonts applier + settings re-render
        return
      }
      setSetting(selKey, regSel.value)
      return
    }
  }
  msgsEl.addEventListener('change', msgsEl._hsSettingsChange)

  frBindForm(msgsEl) // filter-rules-ui.js: the rule form's input / change / keydown
  ucBind(msgsEl) // user-commands-ui.js: the commands form's input / keydown
  feBind(msgsEl) // follow-events-ui.js: the follow lists' clicks and keys, and the checklist's first paint

  _bindSettingsKeyboard()

  // Custom tooltip for settings labels (native title attribute blocked in content scripts)
  var tip = document.getElementById('hs-settings-tip')
  if (!tip) {
    tip = document.createElement('div')
    tip.id = 'hs-settings-tip'
    document.body.appendChild(cleanup.trackNode(tip))
  }
  if (!msgsEl._hsSettingsTipBound) {
    msgsEl._hsSettingsTipBound = true
    msgsEl.addEventListener(
      'mouseenter',
      (e) => {
        // a finger never hovers: the browser fakes this on a tap and never fakes the leave
        if (hsPointerKind.lastPointerWasTouch()) return
        var label = e.target.closest('.hs-mc-setting-label[data-tip]')
        if (!label) return
        var tipEl = document.getElementById('hs-settings-tip')
        if (!tipEl) return
        tipEl.textContent = label.dataset.tip
        var rect = label.getBoundingClientRect()
        tipEl.style.left = `${rect.left}px`
        tipEl.style.top = `${rect.bottom + 4}px`
        tipEl.classList.add('visible')
      },
      { capture: true, signal: mcSignal },
    )
    msgsEl.addEventListener(
      'mouseleave',
      (e) => {
        var label = e.target.closest('.hs-mc-setting-label[data-tip]')
        if (label) {
          var tipEl = document.getElementById('hs-settings-tip')
          if (tipEl) tipEl.classList.remove('visible')
        }
      },
      { capture: true, signal: mcSignal },
    )
    // a finger has no hover: a tap on the dotted label opens the same text inside its row
    _setLabelTips = hsLabelTip.labelTips(msgsEl, {
      label: '.hs-mc-setting-label[data-tip]',
      text: (el) => el.dataset.tip || '',
      place: (el, node) => {
        document.getElementById('hs-settings-tip')?.classList.remove('visible')
        return (el.closest('.hs-mc-setting-row') || el.parentElement).appendChild(node)
      },
    })
    const tipsHere = _setLabelTips
    mcSignal.addEventListener('abort', () => tipsHere.destroy())
  }
  _setLabelTips?.arm()
}
