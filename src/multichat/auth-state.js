// The login is held under either of two keys (the sealed token, or the clear-text one an older
// build left, which the background seals and then removes). A storage change names only the keys
// that changed, so each key's state is kept: reading "logged out" off the removal of the
// clear-text copy, a moment after the sealed one was written, showed a signed-in person as
// anonymous until the page was reloaded.
const _hsAuthKeys = { auth_token_encrypted: false, auth_token: false }
/** @param {Record<string, {newValue?: unknown}>} changes storage changes (or a full read, as newValue) */
function hsAuthAfter(changes) {
  for (const k in _hsAuthKeys) if (changes?.[k]) _hsAuthKeys[k] = !!changes[k].newValue
  return _hsAuthKeys.auth_token_encrypted || _hsAuthKeys.auth_token
}

/** a full read of both keys (startup) */
function hsAuthRead(data) {
  return hsAuthAfter({
    auth_token_encrypted: { newValue: data?.auth_token_encrypted },
    auth_token: { newValue: data?.auth_token },
  })
}

/** a sign-in or a sign-out: what the panel holds for the side that just ended is forgotten */
function hsAuthSideChanged() {
  hsTagFollowsReset()
  dmGroupsReset()
}

// A login (seen at startup or made now): what was kept on this device while signed out moves to the account.
function hsMergeDeviceData() {
  savedLocalMerge()
  hsFollowDeviceMerge()
  hsTagFollowDeviceMerge()
  ownNameReset()
}

// An account action asked of someone who is not signed in. Signed out is a supported way to use the
// extension, so it gets one plain info toast saying what to do, never the server's raw "Authentication
// required" in red. hsAuthToken is false once the read says no login, null until it has been read.
function hsNeedsAccountToast() {
  if (typeof showToast === 'function') showToast(t('mc_needs_account'), 'info')
}

/** known signed out before asking: toast and true, so the caller sends nothing and flips nothing */
function hsSignedOutGate() {
  if (typeof hsAuthToken === 'undefined' || hsAuthToken !== false) return false
  hsNeedsAccountToast()
  return true
}

/** the server refused for want of a login (401): toast and true, so the caller can undo and stop */
function hsNeedsAccount(resp) {
  if (resp?.status !== 401) return false
  hsNeedsAccountToast()
  return true
}
