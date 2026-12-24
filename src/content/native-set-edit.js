// native-set-edit.js — the native picker's sets tab: apply a set, save the current set, star one, delete one
// (the site's emote-set-manager: POST /api/user/sets, PUT .../:id/star, DELETE .../:id). The list itself, the
// tab and the server's list read stay in heatsync-button.js; it hands this file the few things it owns
// (hsSetEditBind). A server's words are shown as text, bounded.
//
// Self-contained: embedded by build.js (ENTRY_MODULES). Needs the globals `t` and `browser`.

const HS_SET_EDIT_CSS = `
      .heatsync-set-save {
        display: flex;
        gap: 4px;
        padding: 2px 8px;
      }
      .heatsync-set-save-input {
        flex: 1;
        min-width: 0;
        background: var(--hs-bg);
        color: var(--hs-fg);
        border: 1px solid var(--hs-fg);
        border-radius: 0;
        padding: 0 6px;
        font: inherit;
        font-size: 13px;
        line-height: 1.4;
      }
      .heatsync-set-save-btn,
      .heatsync-set-icon {
        background: transparent;
        color: var(--hs-fg);
        border: 1px solid var(--hs-fg);
        border-radius: 0;
        padding: 0 6px;
        font: inherit;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
        text-transform: lowercase;
        flex-shrink: 0;
        line-height: 1.4;
      }
      .heatsync-set-icon {
        border-color: transparent;
        font-size: 15px;
      }
      .heatsync-set-del {
        font-size: 13px;
      }
      .heatsync-set-save-btn:hover,
      .heatsync-set-icon:hover,
      .heatsync-set-icon.on,
      .heatsync-set-icon.confirming {
        background: var(--hs-fg);
        color: var(--hs-bg);
        border-color: var(--hs-fg);
      }
      .heatsync-set-save-btn:disabled,
      .heatsync-set-icon:disabled {
        opacity: 0.6;
        cursor: wait;
      }
`

/** @type {{device?: () => boolean, toast: (msg: string) => void, acctErr: (resp: any, key?: string) => string | undefined, reload: () => Promise<void>, redraw: () => void, apply: (id: string) => Promise<boolean>}} */
let hsSetEdit

/** the picker hands over what only it owns: its toast, its error words, the list reload, the redraw, the apply call */
function hsSetEditBind(hooks) {
  hsSetEdit = hooks
}

/** the name half typed in the save box: a redraw (a refresh from another tab, a star) must not eat it */
function hsSetEditTyped(grid) {
  return grid.querySelector('.heatsync-set-save-input')?.value || ''
}

/** the set's name box and save button: the account's current emotes, kept as a set (the site's "save current set") */
function hsSetEditSaveRow(typed) {
  const row = document.createElement('div')
  row.className = 'heatsync-set-save'
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'heatsync-set-save-input'
  input.maxLength = 100 // the server's own limit
  input.autocomplete = 'off'
  input.value = typed
  input.placeholder = t('hsbtn_set_name_ph')
  input.setAttribute('aria-label', t('hsbtn_set_name_ph'))
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'heatsync-set-save-btn'
  btn.textContent = t('mc_mr_save')
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    e.stopPropagation()
    btn.click()
  })
  row.append(input, btn)
  return row
}

/** the star and delete buttons at the end of a set's row */
function hsSetEditButtons(item, s) {
  // a set kept on this device has no star: the star is the account's
  if (!hsSetEdit.device?.()) {
    const star = document.createElement('button')
    star.className = `heatsync-set-icon heatsync-set-star${s.starred ? ' on' : ''}`
    star.type = 'button'
    star.textContent = s.starred ? '★' : '☆'
    star.title = t('hsbtn_set_star')
    star.setAttribute('aria-label', t('hsbtn_set_star'))
    star.setAttribute('aria-pressed', s.starred ? 'true' : 'false')
    star.dataset.setId = String(s.id)
    item.appendChild(star)
  }

  const del = document.createElement('button')
  del.className = 'heatsync-set-icon heatsync-set-del'
  del.type = 'button'
  del.textContent = t('mc_input_delete')
  del.title = t('mc_input_delete')
  del.setAttribute('aria-label', t('mc_input_delete'))
  del.dataset.setId = String(s.id)
  item.appendChild(del)
}

async function hsSetEditCall(path, method, body) {
  const resp = await browser.runtime.sendMessage({ type: 'api_fetch', path, method, auth: true, ...(body && { body }) })
  if (!resp || resp.ok === false) {
    hsSetEdit.toast(String(hsSetEdit.acctErr(resp, 'hsbtn_failed') || t('hsbtn_failed')).slice(0, 120))
    return null
  }
  return resp
}

async function hsSetEditSave(input) {
  const name = input.value.trim()
  if (!name) return input.focus()
  if (hsSetEdit.device?.()) {
    const r = await hsDeviceTrail({ op: 'set_save', name })
    hsSetEdit.toast(hsDeviceSetSaveWords(r))
    if (r?.ok) input.value = ''
    return r?.ok ? hsSetEdit.reload() : undefined
  }
  const resp = await hsSetEditCall('/api/user/sets', 'POST', { name, sourceType: 'snapshot' })
  if (!resp) return
  input.value = ''
  hsSetEdit.toast(t((resp.data || resp)?.alreadyExists ? 'hsbtn_set_already' : 'hsbtn_set_saved'))
  await hsSetEdit.reload()
}

// save / star / delete on the sets list; delete asks a second click (4s), as apply does
async function hsSetEditClick(e) {
  const save = e.target.closest('.heatsync-set-save-btn')
  if (save) {
    e.stopPropagation()
    if (save.disabled) return
    save.disabled = true
    try {
      await hsSetEditSave(save.parentNode.querySelector('.heatsync-set-save-input'))
    } finally {
      save.disabled = false
    }
    return
  }
  const star = e.target.closest('.heatsync-set-star')
  if (star) {
    e.stopPropagation()
    if (star.disabled) return
    star.disabled = true
    if (await hsSetEditCall(`/api/user/sets/${encodeURIComponent(star.dataset.setId)}/star`, 'PUT'))
      await hsSetEdit.reload()
    star.disabled = false
    return
  }
  const del = e.target.closest('.heatsync-set-del')
  if (!del) return
  e.stopPropagation()
  if (del.disabled) return
  if (!del.classList.contains('confirming')) {
    del.classList.add('confirming')
    del.textContent = t('hsbtn_set_delete_sure')
    del.dataset.confirmTimer = String(
      setTimeout(() => {
        del.classList.remove('confirming')
        del.textContent = t('mc_input_delete')
      }, 4000),
    )
    return
  }
  clearTimeout(parseInt(del.dataset.confirmTimer || '0', 10))
  del.disabled = true
  if (hsSetEdit.device?.()) {
    const r = await hsDeviceTrail({ op: 'set_delete', name: del.dataset.setId })
    if (r?.ok) await hsSetEdit.reload()
    else hsSetEdit.toast(t('hsbtn_failed'))
    del.disabled = false
    return
  }
  if (await hsSetEditCall(`/api/user/sets/${encodeURIComponent(del.dataset.setId)}`, 'DELETE')) await hsSetEdit.reload()
  del.disabled = false
}

async function hsSetApplyClick(e) {
  const btn = e.target.closest('.heatsync-set-apply-btn')
  if (!btn) return
  e.stopPropagation()
  if (btn.disabled) return

  if (!btn.classList.contains('confirming')) {
    btn.classList.add('confirming')
    btn.textContent = t('hsbtn_apply_confirm', [btn.dataset.setCount])
    const timer = setTimeout(() => {
      btn.classList.remove('confirming')
      btn.textContent = t('hsbtn_apply')
    }, 4000)
    btn.dataset.confirmTimer = String(timer)
    return
  }

  clearTimeout(parseInt(btn.dataset.confirmTimer || '0', 10))
  btn.classList.remove('confirming')
  btn.classList.add('applying')
  btn.disabled = true
  btn.textContent = t('hsbtn_applying')
  const ok = await hsSetEdit.apply(btn.dataset.setId)
  if (ok) {
    btn.classList.remove('applying')
    btn.classList.add('applied')
    btn.textContent = t('hsbtn_applied')
    // Show success state for ~1.5s, then refresh the list
    setTimeout(() => hsSetEdit.redraw(), 1500)
  } else {
    btn.classList.remove('applying')
    btn.classList.add('failed')
    btn.textContent = t('hsbtn_failed')
    setTimeout(() => {
      btn.classList.remove('failed')
      btn.disabled = false
      btn.textContent = t('hsbtn_apply')
    }, 2000)
  }
}
