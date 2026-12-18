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
