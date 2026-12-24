// The settings row "send a test notification" and its click. No import/export: concatenated into the multichat
// bundle (build.js MULTICHAT_MODULES) before settings-ui.js, which draws pushTestRow(def) and calls pushTestClick(btn).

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
