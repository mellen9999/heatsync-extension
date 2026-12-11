// user-commands-ui.js — the settings block for your own slash commands (chat › input): a name, the text it
// sends, and the list to edit or remove from. Every rule is the site's (user-commands.js asks hsUserCmds); this
// file only draws and listens. Keyboard: Enter in either box saves; j/k move over the list, Enter on a row loads
// it for editing, Delete on it removes it.
//
//   ucGroupHtml()          the group (settings-ui drops it under chat › input)
//   ucHandleAction(el)     click dispatcher for [data-uc-action]
//   ucRowKey(row, key)     a key pressed on a focused list row: true when it was ours
//   ucBind(msgsEl)         the form's input / keydown listeners, once per paint
//
// What was typed is kept in `ucDraft`, so a redraw of the panel (a setting echoed from another device) never eats
// a half-written command.

const ucDraft = { name: '', text: '', err: '' }
const UC_FOLD = 'usercmds'

const ucFail = (fail, name) =>
  fail === 'taken'
    ? t('mc_usercmd_taken', [`/${String(name).trim().replace(/^\//, '').toLowerCase()}`])
    : t(fail === 'name' ? 'mc_usercmd_bad_name' : fail === 'full' ? 'mc_usercmd_full' : 'mc_usercmd_bad_text')

function ucRowHtml(name, text) {
  const n = escapeHtml(name)
  return (
    `<div class="hs-mc-setting-row hs-mc-uc-row" data-set-row="hs_user_commands:${n}" data-uc-name="${n}">` +
    `<button type="button" class="hs-mc-settings-btn" data-uc-action="edit" data-uc-name="${n}">/${n}</button>` +
    `<span class="hs-mc-uc-text">${escapeHtml(text)}</span>` +
    hsXButtonHtml(
      'hs-x-inline',
      t('mc_usercmd_remove'),
      `data-uc-action="remove" data-uc-name="${n}" title="${escapeHtml(t('mc_usercmd_remove'))}"`,
    ) +
    '</div>'
  )
}

function ucGroupHtml() {
  const list = hsUserCmdList()
  const names = Object.keys(list).sort()
  const fold = _setCollapsed.has(`chat|${UC_FOLD}`)
  const title =
    `<div class="hs-mc-settings-group-title" data-set-fold="${UC_FOLD}">${fold ? '▸ ' : '▾ '}${escapeHtml(t('mc_usercmd_title'))}` +
    (names.length ? ` <span class="hs-mc-set-cnt">(${names.length})</span>` : '') +
    '</div>'
  if (fold) return `<div class="hs-mc-settings-group">${title}</div>`
  return (
    `<div class="hs-mc-settings-group">${title}` +
    names.map((n) => ucRowHtml(n, list[n])).join('') +
    '<div class="hs-mc-setting-row hs-mc-setting-row-block hs-mc-uc-form">' +
    '<div class="hs-mc-uc-fields">' +
    `<input type="text" class="hs-mc-uc-in hs-mc-uc-name" data-uc-field="name" maxlength="${hsUserCmds.MAX_NAME}" autocomplete="off" spellcheck="false" value="${escapeHtml(ucDraft.name)}" placeholder="${escapeHtml(t('mc_usercmd_name'))}" aria-label="${escapeHtml(t('mc_usercmd_name'))}">` +
    `<input type="text" class="hs-mc-uc-in hs-mc-uc-body" data-uc-field="text" maxlength="${hsUserCmds.MAX_EXP}" autocomplete="off" value="${escapeHtml(ucDraft.text)}" placeholder="${escapeHtml(t('mc_usercmd_text'))}" aria-label="${escapeHtml(t('mc_usercmd_text'))}">` +
    `<button type="button" class="hs-mc-settings-btn" data-uc-action="save">${escapeHtml(t('mc_usercmd_save'))}</button>` +
    '</div>' +
    `<div class="hs-mc-uc-hint">${escapeHtml(t('mc_usercmd_hint'))}</div>` +
    (ucDraft.err ? `<div class="hs-mc-uc-err" role="alert">${escapeHtml(ucDraft.err)}</div>` : '') +
    '</div>' +
    '</div>'
  )
}

/** a redraw that leaves the cursor where the person was working */
function ucRedraw(focusField) {
  renderSettingsTab()
  const box = focusField ? document.querySelector(`#hs-mc-messages [data-uc-field="${focusField}"]`) : null
  if (box instanceof HTMLElement) box.focus()
}

function ucSave() {
  const r = hsUserCmdSave(ucDraft.name, ucDraft.text)
  if ('fail' in r) {
    ucDraft.err = ucFail(r.fail, ucDraft.name)
    return ucRedraw(r.fail === 'name' || r.fail === 'taken' ? 'name' : 'text')
  }
  ucDraft.name = ''
  ucDraft.text = ''
  ucDraft.err = ''
  ucRedraw('name')
}

function ucHandleAction(el) {
  const act = el.dataset.ucAction
  const name = el.dataset.ucName || ''
  if (act === 'save') return ucSave()
  if (act === 'remove') {
    hsUserCmdRemove(name)
    ucDraft.err = ''
    return ucRedraw()
  }
  if (act === 'edit') {
    const list = hsUserCmdList()
    if (!(name in list)) return
    ucDraft.name = name
    ucDraft.text = list[name]
    ucDraft.err = ''
    ucRedraw('text')
  }
}

/** Enter on a listed command loads it, Delete removes it. @returns {boolean} the key was ours */
function ucRowKey(row, key) {
  const name = row?.dataset?.ucName
  if (!name) return false
  if (key === 'Enter' || key === ' ') {
    ucHandleAction({ dataset: { ucAction: 'edit', ucName: name } })
    return true
  }
  if (key === 'Delete') {
    hsUserCmdRemove(name)
    ucRedraw()
    return true
  }
  return false
}

// Called once per panel paint; replaces the listeners it left on the last one.
function ucBind(msgsEl) {
  if (msgsEl._hsUcInput) msgsEl.removeEventListener('input', msgsEl._hsUcInput)
  if (msgsEl._hsUcKey) msgsEl.removeEventListener('keydown', msgsEl._hsUcKey)
  msgsEl._hsUcInput = (e) => {
    const f = e.target?.dataset?.ucField
    if (f === 'name' || f === 'text') ucDraft[f] = e.target.value
  }
  msgsEl._hsUcKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
    if (!e.target?.dataset?.ucField || e.key !== 'Enter') return
    e.preventDefault()
    ucSave()
  }
  msgsEl.addEventListener('input', msgsEl._hsUcInput)
  msgsEl.addEventListener('keydown', msgsEl._hsUcKey)
}
