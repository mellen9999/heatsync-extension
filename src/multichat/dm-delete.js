// Delete your own heatsync dm from the whispers tab, as the site's dm view does (client/views/dm-view.js
// _deleteMessage): DELETE /api/dm/threads/:thread/messages/:id, which removes it for both sides. The
// row's menu has "delete"; using it asks once, in a menu, never a browser dialog. The row leaves at
// once and comes back where it was, with the site's words, if the server says no.
//
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES).

/** the menu of one of your own sent dm rows (e: its contextmenu event), or null for any other row */
function dmDeleteMenu(row, e, open = showHsCtxMenu) {
  const id = row?.dataset?.dmId
  if (!id || !whisperTimeline.some((w) => w.id === id && w.self && w.platform === 'heatsync')) return null
  const yes = { act: 'delete', label: t('mc_bt_yes'), fn: () => deleteOwnDm(id) }
  const no = { act: 'cancel', label: t('mc_bt_no'), fn: () => {} }
  return {
    header: '',
    items: [
      {
        act: 'delete',
        label: t('mc_input_delete'),
        fn: () => open(e.clientX, e.clientY, t('mc_dm_delete_ask'), [yes, no], { keyboard: e.hsKeyboard === true }),
      },
    ],
  }
}

/**
 * The menu of a whisper or dm row in the chat (e: its contextmenu event): reply puts `/w name ` (or `/dm name `) in
 * the box on the whispers tab, copy takes the words. Null for any other row, or one with no name.
 */
function dmRowMenu(e) {
  const row = /** @type {Element} */ (e.target).closest('.hs-mc-dm-inline')
  const who = row instanceof HTMLElement ? row.dataset.hsDmWho : ''
  if (!who || !(row instanceof HTMLElement)) return null
  const platform = row.dataset.hsDmPlatform || 'twitch'
  const words = row.querySelector('.hs-whisper-text')?.textContent?.trim() || ''
  /** @type {Array<{ act: string, label: string, fn: () => unknown }>} */
  const items = [
    {
      act: 'reply',
      label: t('mc_input_reply'),
      fn: () => (platform === 'twitch' ? _openWhisperFor(who, 'twitch') : _openDmFor(who, 'heatsync')),
    },
  ]
  if (words) {
    items.push({
      act: 'copy_message',
      label: t('mc_input_copy_message'),
      fn: () => {
        mcCopyToClipboard(words, t('mc_input_message_copied'))
      },
    })
  }
  return { header: '', items }
}

/** take the dm out of the timeline now, ask the site to delete it, put it back if that fails */
async function deleteOwnDm(id) {
  const at = !id ? -1 : whisperTimeline.findIndex((w) => w.id === id && w.self && w.platform === 'heatsync')
  if (at < 0) return false
  const [w] = whisperTimeline.splice(at, 1)
  const redraw = () => {
    if (currentTab === 'whispers') renderWhispersTab()
    whisperSaveDebounced()
  }
  redraw()
  let ok = false
  try {
    const gid = dmGroupId(w.key)
    if (gid) {
      // a line of yours in a group: the group's own route (the server lets the sender delete it)
      if (/^\d+$/.test(gid))
        ok = !!(await apiFetch(`/api/dm/threads/${gid}/messages/${encodeURIComponent(id)}`, { method: 'DELETE' })).ok
    } else {
      const uid = String(w.key).slice(3)
      const list = await apiFetch('/api/dm/threads')
      // the 1:1 thread with this person (a group they are in is not it)
      const th = (list.data?.threads || []).find(
        (x) => !x.is_group && x.members?.some((m) => String(m.user_id) === uid),
      )
      if (th)
        ok = !!(
          await apiFetch(`/api/dm/threads/${encodeURIComponent(th.id)}/messages/${encodeURIComponent(id)}`, {
            method: 'DELETE',
          })
        ).ok
    }
  } catch {}
  if (!ok) {
    const next = whisperTimeline.findIndex((x) => x.time > w.time)
    whisperTimeline.splice(next < 0 ? whisperTimeline.length : next, 0, w)
    redraw()
    showToast(t('mc_dm_delete_failed'), 'error')
  }
  return ok
}
