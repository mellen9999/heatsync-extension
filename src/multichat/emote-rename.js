// Rename an emote of yours, from the emote's right-click menu. The server owns the rule (a name
// that is taken answers 409, a bad one 400); the line the viewer reads comes from the shared
// emote notice (src/lib/emote-notice.js), never from the server's own words.

const EMOTE_NAME_MAX = 32
// the list kept on this device takes any one word up to 50 characters (shared/emote-list.ts NAME_MAX): the server's is shorter
const DEVICE_NAME_MAX = 50

// A small name box in the pane panel (the same place a mod's warn reason is asked).
// Resolves the trimmed new name, or null when cancelled / unchanged / empty.
function emoteRenamePrompt(oldName) {
  const max = viewerPersonalEmotes.get(oldName)?.device ? DEVICE_NAME_MAX : EMOTE_NAME_MAX
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'text'
    input.className = 'hs-ms-input'
    input.maxLength = max
    input.autocomplete = 'off'
    input.value = oldName
    input.setAttribute('aria-label', t('hsbtn_rename'))
    const cancel = document.createElement('button')
    cancel.type = 'button'
    cancel.className = 'hs-mc-confirm-cancel'
    cancel.textContent = t('mc_ms_cancel')
    const save = document.createElement('button')
    save.type = 'button'
    save.className = 'hs-mc-confirm-ok'
    save.textContent = t('mc_mr_save')
    let finishRef = null
    cancel.addEventListener('click', () => finishRef?.(false, true))
    save.addEventListener('click', () => finishRef?.(true, true))
    const panel = hsPanePanelOpenWith({
      label: `${t('hsbtn_rename')} :${oldName}:`,
      body: input,
      buttons: [cancel, save],
      onKey: (e) => {
        if (e.key !== 'Enter') return
        e.preventDefault()
        e.stopPropagation()
        finishRef?.(true, true)
      },
      onDone: (ok) => {
        const next = input.value.trim()
        resolve(ok && next && next !== oldName && !/\s/.test(next) ? next.slice(0, max) : null)
      },
    })
    if (!panel) return resolve(null)
    finishRef = activePanePanel.finish
    input.focus()
    input.select()
  })
}

/**
 * Rename an emote of yours. Says the shared notice line either way; on success the local
 * inventory maps follow the new name, so the picker and the next line sent use it.
 * @returns {Promise<boolean>} whether the server renamed it
 */
async function renameEmoteInInventory(oldName, newName) {
  const slot = viewerPersonalEmotes.get(oldName)?.slot
  const onDevice = !!viewerPersonalEmotes.get(oldName)?.device
  if (!oldName || !newName || (!onDevice && !Number.isInteger(slot))) {
    const n = emoteNotice('rename', 0, newName || oldName)
    showToast(n.text, n.kind)
    return false
  }
  pendingEmoteOps.add(oldName)
  try {
    // a name of your own for a picture kept on this device is the device's to change: the account never hears it
    const resp = await new Promise((resolve) => {
      chrome.runtime.sendMessage(
        onDevice
          ? { type: 'emote_list', op: 'rename', oldName, word: newName }
          : {
              type: 'api_fetch',
              path: `/api/user/emotes/${slot}/rename`,
              method: 'PUT',
              auth: true,
              body: { newName },
            },
        (r) => resolve(chrome.runtime.lastError ? undefined : r),
      )
    })
    const ok = !!resp && resp.ok !== false
    // the device's answers: taken is the server's 409, a word that is no word the server's 400
    const status = onDevice
      ? ({ taken: 409, bad: 400 }[resp?.result] ?? (resp?.result === 'same' ? 200 : 0))
      : (resp?.status ?? 0)
    const n =
      onDevice && resp?.result === 'bad'
        ? { text: t('mc_yours_name_bad'), kind: 'error' }
        : emoteNotice('rename', ok || resp?.result === 'same' ? 200 : status, newName)
    showToast(n.text, n.kind)
    if (!ok) return false
    const entry = viewerPersonalEmotes.get(oldName)
    viewerPersonalEmotes.delete(oldName)
    if (entry) viewerPersonalEmotes.set(newName, entry)
    inventoryEmotes.delete(oldName)
    inventoryEmotes.add(newName)
    const hash = inventoryHashes.get(oldName)
    inventoryHashes.delete(oldName)
    if (hash) {
      inventoryHashes.set(newName, hash)
      emoteHashes.set(newName, hash)
      hashToName.set(hash, newName)
    }
    return true
  } catch (_) {
    const n = emoteNotice('rename', 0, newName)
    showToast(n.text, n.kind)
    return false
  } finally {
    pendingEmoteOps.delete(oldName)
  }
}
