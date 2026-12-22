// your-emotes.js — your emotes, in one keyboard list, and the one question a sign-in asks.
//
// The list is yours on this device with no account (src/lib/emote-list-store.js keeps it in the service worker, and the
// worker is the one place it changes); signed in, the account's emotes sit in the same list and the device's rows are the
// ones you chose to keep here. Pin, order the pinned, rename, remove, copy the list as a code, paste one, and bring what is only on
// this device into the account. The site's panel (client/emotes/your-emotes.js) is the reference: the same words, keys and answers.
//
//   j k move · r rename · x remove · p pin · u d f order pins · c copy code · v paste code · b bring to account · esc closes
//
// The question: on the first load signed in with emotes on this device, ONE plain question per account: bring them into your
// account (they will show on your public emote page) or keep them here. Nothing is sent before "bring them to my account".
//
// No import/export: concatenated into the multichat bundle (build.js); hsListPanel, hsPanePanelOpenWith, safeSendMessage,
// viewerPersonalEmotes and the favorites (emote-favorites.js) are bundle globals.

let hsYoursPanel = null // the open list: { render, close }
let hsYoursAsking = false

/** ask the worker about the list; null when it did not answer */
async function hsYoursAsk(msg) {
  try {
    const r = await safeSendMessage({ type: 'emote_list', ...msg })
    return r && typeof r === 'object' ? r : null
  } catch (_) {
    return null
  }
}

/** the emote an overlay row or pin holds for a saved picture (so a pin can be made from the list) */
const hsYoursEmote = (row) => ({
  url: row.item.url,
  source: 'heatsync',
  ...(row.item.hash ? { hash: row.item.hash } : {}),
  zeroWidth: !!row.item.zero_width,
})

/** the account's rows: the emotes you hold in your account that this device's list does not name */
function hsYoursAccountRows(have) {
  const out = []
  for (const [name, e] of viewerPersonalEmotes) {
    if (e.device || e.subscription || e.source !== 'heatsync' || !e.url) continue
    if (have.has(name)) continue
    out.push({
      key: `a:${name}`,
      account: true,
      word: name,
      real: '',
      item: { url: e.url, hash: e.hash, zero_width: e.zeroWidth },
    })
  }
  return out
}

/** the rows of the list: this device's, then the account's; pinned ones lead, in pin order */
function hsYoursRows(state) {
  const rows = (state?.rows || [])
    .filter((r) => r.item)
    .map((r) => ({
      key: r.key,
      word: r.entry.a ?? r.entry.n,
      real: r.entry.a !== undefined ? r.entry.n : '',
      item: r.item,
    }))
  const have = new Set(rows.map((r) => r.word))
  rows.push(...hsYoursAccountRows(have))
  const pinned = (r) => hsIsFavorite(r.word, hsYoursEmote(r))
  const order = hsFavKeys().map((k) => k.toLowerCase())
  const at = (r) => {
    const i = order.indexOf(r.key.toLowerCase())
    return i < 0 ? Infinity : i
  }
  for (const r of rows) r.pinned = pinned(r)
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (a.r.pinned === b.r.pinned ? (a.r.pinned ? at(a.r) - at(b.r) : a.i - b.i) : a.r.pinned ? -1 : 1))
    .map((x) => x.r)
}

const HS_YOURS_CODE_WORDS = {
  cut: 'mc_yours_code_cut',
  not_code: 'mc_yours_code_not',
  newer: 'mc_yours_code_newer',
  big: 'mc_yours_code_big',
}

/** open the list. Returns false when the pane is not there to hold it */
async function hsYoursOpen() {
  if (hsYoursPanel) return true
  let state = await hsYoursAsk({ op: 'state' })
  if (!state?.ok) {
    showToast(t('mc_yours_load_failed'), 'error')
    return false
  }
  let rows = hsYoursRows(state)
  const refresh = () => {
    rows = hsYoursRows(state)
    hsYoursPanel?.render()
  }
  const reload = async () => {
    state = (await hsYoursAsk({ op: 'state' })) || state
    refresh()
  }
  const pin = (r) => {
    if (hsToggleFavorite(r.word, hsYoursEmote(r)) === 'full') showToast(t('mc_fav_full'), 'error')
    refresh()
  }
  const onDevice = () => rows.filter((r) => !r.account).length
  const home = () => (hsAuthToken ? t('mc_yours_home_account') : t('mc_yours_home_device'))

  // a change from another tab, or the account arriving, redraws the open list
  const redraw = (changes, area) => {
    if (area === 'local' && (changes.emote_list || changes.emote_inventory) && hsYoursPanel === panel) reload()
  }
  let panel = hsListPanel({
    title: t('mc_yours_title'),
    cls: 'hs-yours',
    hint: t('mc_yours_keys'),
    rows: () => rows,
    count: () => `${rows.length} · ${home()}`,
    note: () => t('mc_yours_empty'),
    row: (r) => {
      const cells = []
      const img = document.createElement('img')
      img.className = 'hs-yours-img'
      img.src = r.item.url
      img.alt = r.word
      img.loading = 'lazy'
      img.decoding = 'async'
      cells.push(img)
      cells.push(hsListCell('hs-fl-name', `${r.pinned ? '★ ' : ''}${r.word}`))
      if (r.real) cells.push(hsListCell('hs-fl-dim', r.real))
      if (r.account) cells.push(hsListCell('hs-fl-dim', t('mc_yours_in_account')))
      return cells
    },
    onEnter: (r) => pin(r),
    onKey: (e, r) => {
      if (e.key === 'c') {
        hsYoursCopy()
        return true
      }
      if (e.key === 'v') {
        hsYoursPaste(reload)
        return true
      }
      if (e.key === 'b') {
        hsYoursBring(reload, onDevice())
        return true
      }
      if (!r) return false
      if (e.key === 'p') {
        pin(r)
        return true
      }
      if ((e.key === 'u' || e.key === 'd' || e.key === 'f') && r.pinned) {
        hsMoveFavorite(r.word, hsYoursEmote(r), e.key === 'u' ? 'up' : e.key === 'd' ? 'down' : 'first')
        refresh()
        return true
      }
      if ((e.key === 'x' || e.key === 'Delete') && !r.account) {
        hsYoursRemove(r, reload)
        return true
      }
      if (e.key === 'r' && !r.account) {
        hsYoursRename(r, reload)
        return true
      }
      return false
    },
    onDone: () => {
      api.storage.onChanged.removeListener(redraw)
      if (hsYoursPanel === panel) hsYoursPanel = null
    },
  })
  if (!panel) return false
  hsYoursPanel = panel
  api.storage.onChanged.addListener(redraw)
  return true
}

async function hsYoursRemove(r, reload) {
  const resp = await hsYoursAsk({ op: 'remove', name: r.word, hash: r.item.hash })
  const n = emoteNoticeOf('remove', resp, r.word)
  showToast(n.text, n.kind)
  await reload()
}

async function hsYoursRename(r, reload) {
  const next = await emoteRenamePrompt(r.word)
  if (!next) return
  await renameEmoteInInventory(r.word, next)
  await reload()
}

async function hsYoursCopy() {
  const r = await hsYoursAsk({ op: 'code', favs: hsFavKeys() })
  if (!r?.ok) return void showToast(t('mc_yours_copy_failed'), 'error')
  const ok = await window.HS.copyText(r.code)
  if (ok) showToast(t('mc_yours_copied', [String(r.count)]), 'success')
  else showToast(t('mc_yours_copy_failed'), 'error')
}

/** the box a code is pasted into: what it holds is read as it is typed, and nothing is added until "add them" */
function hsYoursPaste(reload) {
  const area = document.createElement('textarea')
  area.rows = 4
  area.spellcheck = false
  area.className = 'hs-yours-code'
  area.placeholder = t('mc_yours_paste_hint')
  area.setAttribute('aria-label', t('mc_yours_paste'))
  const read = document.createElement('div')
  read.className = 'hs-yours-read'
  read.setAttribute('role', 'status')
  const body = document.createElement('div')
  body.append(area, read)
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.className = 'hs-mc-confirm-cancel'
  cancel.textContent = t('mc_ms_cancel')
  const take = document.createElement('button')
  take.type = 'button'
  take.className = 'hs-mc-confirm-ok'
  take.textContent = t('mc_yours_take')
  take.disabled = true
  let finishRef = null
  let seen = ''
  let ticket = 0
  const readIt = async () => {
    const text = area.value
    seen = text
    const mine = ++ticket
    take.disabled = true
    if (!text.trim()) return void (read.textContent = '')
    const p = await hsYoursAsk({ op: 'preview', text })
    if (mine !== ticket || seen !== text) return
    if (!p?.ok) {
      read.textContent = t(HS_YOURS_CODE_WORDS[p?.kind] || 'mc_yours_code_not')
      return
    }
    const c = p.counts
    read.textContent = t('mc_yours_read', [String(c.found), String(c.add), String(c.have), String(c.renamed)])
    take.disabled = !(p.add || p.favs?.length)
  }
  area.addEventListener('input', readIt)
  cancel.addEventListener('click', () => finishRef?.(false, true))
  take.addEventListener('click', () => finishRef?.(true, true))
  const el = hsPanePanelOpenWith({
    label: t('mc_yours_paste'),
    body,
    buttons: [cancel, take],
    // Enter in the box is a new line, never "add them" by accident
    onKey: () => {},
    onDone: async (ok) => {
      if (ok && !take.disabled) await hsYoursApply(area.value)
      hsYoursPanel = null
      hsYoursOpen().then(() => reload())
    },
  })
  if (!el) return
  hsYoursPanel = { render() {}, close() {} }
  finishRef = activePanePanel.finish
  area.focus()
}

/** put a pasted code's pictures on the device list, and pin its pinned pictures this list can name */
async function hsYoursApply(text) {
  const r = await hsYoursAsk({ op: 'apply', text })
  if (!r?.ok) return void showToast(t('mc_yours_load_failed'), 'error')
  showToast(t('mc_yours_took', [String(r.added)]), 'success')
  if (r.counts?.left) showToast(t('mc_emote_add_full'), 'info')
  const state = await hsYoursAsk({ op: 'state' })
  const rows = hsYoursRows(state)
  const byKey = new Map(rows.map((x) => [x.key.toLowerCase(), x]))
  let skipped = 0
  for (const key of r.favs || []) {
    const row = byKey.get(String(key).toLowerCase())
    if (!row) {
      skipped++
      continue
    }
    if (!row.pinned) hsToggleFavorite(row.word, hsYoursEmote(row))
  }
  if (skipped) showToast(t('mc_yours_pins_skipped', [String(skipped)]), 'info')
}

async function hsYoursBring(reload, count) {
  if (!hsAuthToken || !count) return
  const r = await hsYoursAsk({ op: 'bring' })
  hsYoursReport(r)
  await reload()
}

/** a sign-in union's result, in lines: what came over, any name that gave way, what stayed here */
function hsYoursReport(r) {
  if (!r?.ok) return void showToast(t('mc_yours_bring_failed'), 'error')
  if (r.failed && !r.brought) return void showToast(t('mc_yours_bring_failed'), 'error')
  if (r.brought) showToast(t('mc_yours_brought', [String(r.brought)]), 'success')
  for (const n of r.notes || []) {
    if (n.kind === 'alias_dropped') showToast(t('mc_yours_alias_dropped', [n.kept, n.dropped]), 'info')
    else if (n.kind === 'renamed') showToast(t('mc_yours_renamed', [n.wanted, n.got]), 'info')
  }
  if (r.left) showToast(t('mc_yours_left', [String(r.left)]), 'info')
}

/**
 * The one question, once per account per device: you saved N emotes on this device, bring them into your account?
 * Nothing is sent before "bring them to my account". Escape or a click away is no answer: it is asked again next load.
 * "keep on this device" is remembered for this account and never asked again (the list still offers it, with b).
 */
async function hsYoursMaybeAsk() {
  if (hsYoursAsking || !hsAuthToken || !hsCurrentUserId || hsYoursPanel) return
  if (typeof activePanePanel !== 'undefined' && activePanePanel) return
  hsYoursAsking = true
  try {
    const state = await hsYoursAsk({ op: 'state' })
    const count = state?.rows?.length || 0
    if (!state?.ok || !count || state.asked === String(hsCurrentUserId)) return
    const answer = await new Promise((resolve) => {
      const body = document.createElement('div')
      const title = document.createElement('div')
      title.className = 'hs-mc-confirm-msg'
      title.textContent = t('mc_yours_bring_title', [String(count)])
      const text = document.createElement('div')
      text.className = 'hs-yours-read'
      text.textContent = t('mc_yours_bring_body')
      body.append(title, text)
      const no = document.createElement('button')
      no.type = 'button'
      no.className = 'hs-mc-confirm-cancel'
      no.textContent = t('mc_yours_bring_no')
      const yes = document.createElement('button')
      yes.type = 'button'
      yes.className = 'hs-mc-confirm-ok'
      yes.textContent = t('mc_yours_bring_yes')
      let finishRef = null
      let said = null
      no.addEventListener('click', () => {
        said = 'no'
        finishRef?.(false, true)
      })
      yes.addEventListener('click', () => {
        said = 'yes'
        finishRef?.(true, true)
      })
      const el = hsPanePanelOpenWith({
        label: t('mc_yours_bring_title', [String(count)]),
        body,
        buttons: [no, yes],
        // Enter is not an answer to a question about publishing a list
        onKey: () => {},
        onDone: () => resolve(said),
      })
      if (!el) return resolve(null)
      finishRef = activePanePanel.finish
      no.focus()
    })
    // an answer is an answer: "bring them" asks no more either, and what could not come stays here (the list's b tries again)
    if (answer) await hsYoursAsk({ op: 'asked', accountId: hsCurrentUserId })
    if (answer === 'yes') hsYoursReport(await hsYoursAsk({ op: 'bring' }))
  } finally {
    hsYoursAsking = false
  }
}

/** the signed-out cold start: keep this tab's channel pictures (7tv, bttv, ffz) on this device. True when it worked */
async function hsYoursSaveChannel() {
  const pool = []
  for (const m of activeTabEmotePools()) {
    for (const [name, e] of m) if (e?.url) pool.push({ name, url: e.url, zeroWidth: !!(e.zero_width || e.zeroWidth) })
  }
  const r = await hsYoursAsk({ op: 'save_many', emotes: pool })
  if (!r?.ok) return false
  showToast(t('mc_emote_cold_start_imported', [String(r.added ?? 0)]), 'success')
  markPickerDirty()
  showEmotePicker(/** @type {any} */ (pickerTab))
  return true
}
