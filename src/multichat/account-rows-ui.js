// Settings rows that live on the heatsync account (the privacy switches), and what the panel says when it cannot
// show them. Same as the site's settings › safety › privacy (client/settings/sections/safety.js): signed out, or
// before the account's values are read, the rows give way to ONE line that says why; never rows that look saved.
// No import/export: concatenated into the multichat bundle (build.js MULTICHAT_MODULES) before settings-ui.js,
// which asks acctNoteRows(def) first for every row it draws.

function acctNoteRow(textKey) {
  return {
    id: `acct-note:${textKey}`,
    mod: false,
    hay: t(textKey).toLowerCase(),
    html: `<div class="hs-mc-setting-row hs-mc-set-note">${escapeHtml(t(textKey))}</div>`,
  }
}

/**
 * The rows to draw INSTEAD of an account-only row, or null to draw it normally. The first account row carries the
 * line, the others draw nothing.
 * @param {{account?: boolean, accountFirst?: boolean}} def
 */
function acctNoteRows(def) {
  if (!def.account) return null
  const key = !hsAuthToken ? 'mc_set_priv_login' : getSetting('hs_acct_loaded') ? '' : 'mc_set_priv_unloaded'
  if (!key) return null
  return def.accountFirst ? [acctNoteRow(key)] : []
}

// "send a test notification" (next to the push switch): the site's own test, POST /api/push/test
// (client/settings/handlers/click-notifications.js; server/routes/push.ts), which sends one push to the push
// subscriptions the account already holds. The row shows only with push on, so a click never asks the browser for
// notification permission and sends nothing anywhere else. Signed out: it says it needs an account.
function pushTestRow(def) {
  const label = _setLabel(def)
  return {
    id: def.key,
    mod: false,
    hay: `${label} ${_setTip(def)} ${def.category} push test notification`.toLowerCase(),
    html:
      `<div class="hs-mc-setting-row" data-set-row="${def.key}">` +
      `<button type="button" data-push-test style="${FR_BTN}">${escapeHtml(label)}</button>` +
      `<span class="hs-mc-setting-label" data-tip="${escapeHtml(_setTip(def))}">${escapeHtml(_setTip(def))}</span>` +
      '<span data-push-test-status role="status"></span></div>',
  }
}

async function pushTestClick(btn) {
  if (btn.disabled) return
  const status = btn.parentElement?.querySelector('[data-push-test-status]')
  const say = (key) => {
    if (status) status.textContent = key ? t(key) : ''
  }
  if (!hsAuthToken) {
    hsNeedsAccountToast()
    return
  }
  btn.disabled = true
  say('')
  try {
    const r = await apiFetch('/api/push/test', { method: 'POST' })
    if (r?.ok) say('mc_set_push_test_sent')
    else if (!hsNeedsAccount(r)) say('mc_set_push_test_failed')
  } catch {
    say('mc_set_push_test_failed')
  }
  btn.disabled = false
}
