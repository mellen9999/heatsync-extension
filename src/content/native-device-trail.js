// native-device-trail.js — the native picker's undo, redo, history (removed) and sets tabs with no heatsync login.
// The account's versions need the account; the list on this device has its own (src/lib/emote-list-store.js keeps the
// list and its trail in the service worker, shared/emote-history.ts is the rule). This file is only the picker's side:
// it asks the worker (the `emote_list` message) and says what happened in plain words. Nothing here asks a network.
//
// Self-contained: embedded by build.js (ENTRY_MODULES). Needs the globals `t` and `browser`.

/** ask the worker about the device list; null when it did not answer */
async function hsDeviceTrail(msg) {
  try {
    const r = await browser.runtime.sendMessage({ type: 'emote_list', ...msg })
    return r && typeof r === 'object' ? r : null
  } catch (_) {
    return null
  }
}

/** the words for an undo or a redo's answer */
function hsDeviceStepWords(r, again) {
  if (r?.ok) return t(again ? 'hsbtn_dev_redone' : 'hsbtn_dev_undone')
  return r?.result === 'nothing' ? t('hsbtn_dev_nothing') : t('hsbtn_failed')
}

/** the words for a restore's answer: `word` is the word the picture had */
function hsDeviceRestoreWords(r, word) {
  if (!r?.ok) return t('hsbtn_failed')
  return r.renamed ? t('hsbtn_dev_restored_as', [word, r.word]) : t('hsbtn_restored')
}

/** the words for a set save's answer */
function hsDeviceSetSaveWords(r) {
  if (r?.ok) return t('hsbtn_set_saved')
  if (r?.result === 'exists') return t('hsbtn_set_already')
  if (r?.result === 'full') return t('hsbtn_dev_set_full')
  if (r?.result === 'empty' || r?.result === 'name') return t('hsbtn_dev_set_bad')
  return t('hsbtn_failed')
}

/** the words for a set apply's answer */
function hsDeviceSetApplyWords(r, name) {
  return r?.ok ? t('hsbtn_dev_set_applied', [name, String(r.added), String(r.have)]) : t('hsbtn_failed')
}

/** the removed pictures as the picker's history list reads them (the account's rows have an id and a url) */
function hsDeviceRemovedRows(state) {
  return (state?.removed || []).map((r) => ({ id: r.key, name: r.word, custom_name: r.word, url: r.item?.url || '' }))
}

/** the device's sets as the picker's sets list reads them (the name is the id: one set a name, in any case) */
function hsDeviceSetRows(state) {
  return (state?.sets || []).map((s) => ({ id: s.name, name: s.name, starred: false, emote_count: s.count }))
}
