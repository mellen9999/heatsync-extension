// chrome web store release leg: token → upload → publish, and when the store still reviews the
// last version (ITEM_NOT_UPDATABLE) cancel that review and send the new one instead of waiting.
// upload + publish use the v1.1 api; cancelSubmission exists only in v2 and needs the publisher id.
// https://developer.chrome.com/docs/webstore/api

import { readFileSync } from 'node:fs'

export const CWS_LOCKED = 'ITEM_NOT_UPDATABLE'
export const CWS_PUBLISHER_KEY = 'CWS_PUBLISHER_ID'

export async function refreshChromeAccessToken(creds, { fetchImpl = fetch } = {}) {
  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: creds.CWS_CLIENT_ID,
      client_secret: creds.CWS_CLIENT_SECRET,
      refresh_token: creds.CWS_REFRESH_TOKEN,
    }),
  })
  const data = await res.json()
  if (!res.ok || !data.access_token) {
    // invalid_grant on a token that used to work = google expired it. Refresh
    // tokens live only 7 days while the OAuth consent screen is in "Testing";
    // publishing the consent screen to production makes them permanent.
    if (data.error === 'invalid_grant') {
      throw new Error(
        'chrome token refresh failed: refresh token expired or revoked.\n' +
          '  re-mint it:  bun scripts/publish.js --cws-auth\n' +
          '  permanent fix: set the OAuth consent screen to "In production" (Testing expires tokens every 7 days)',
      )
    }
    throw new Error(
      `chrome token refresh failed: ${res.status} ${data.error || ''} ${data.error_description || ''}`.trim(),
    )
  }
  return data.access_token
}

export async function uploadChromeZip(token, zipPath, itemId, { fetchImpl = fetch } = {}) {
  const res = await fetchImpl(`https://www.googleapis.com/upload/chromewebstore/v1.1/items/${itemId}?uploadType=media`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'x-goog-api-version': '2' },
    body: readFileSync(zipPath),
  })
  const data = await res.json()
  if (data.uploadState !== 'SUCCESS') {
    const errs = (data.itemError || []).map((e) => `${e.error_code}: ${e.error_detail}`).join('; ')
    throw new Error(`chrome upload failed (${data.uploadState || res.status}): ${errs || JSON.stringify(data)}`)
  }
}

// CWS needs a beat between "upload accepted" and "publishable" — publishing
// immediately after the PUT answers 400 with an empty body (hit on the 1.7.43
// release; the identical call succeeded a minute later). Retry rather than
// failing a release that only needed to wait, and print the raw body when it
// really is broken — an empty "400 — " told us nothing.
export async function publishChromeItem(token, itemId, { fetchImpl = fetch, waitMs = 8000 } = {}) {
  const ATTEMPTS = 5
  let lastErr = ''
  for (let i = 1; i <= ATTEMPTS; i++) {
    const res = await fetchImpl(`https://www.googleapis.com/chromewebstore/v1.1/items/${itemId}/publish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'x-goog-api-version': '2', 'Content-Length': '0' },
    })
    const raw = await res.text()
    let data = {}
    try {
      data = JSON.parse(raw)
    } catch {}
    if ((data.status || []).includes('OK')) return
    lastErr = `${(data.status || []).join(',') || res.status} — ${(data.statusDetail || []).join('; ') || raw.trim() || '(empty body)'}`
    if (i < ATTEMPTS) {
      console.log(`  chrome: publish not ready (${lastErr}); retrying in ${waitMs / 1000}s [${i}/${ATTEMPTS - 1}]`)
      await new Promise((r) => setTimeout(r, waitMs))
    }
  }
  throw new Error(`chrome publish failed after ${ATTEMPTS} attempts: ${lastErr}`)
}

/** withdraws the version still in review; the answer is an empty body on success */
export async function cancelChromeSubmission(token, publisherId, itemId, { fetchImpl = fetch } = {}) {
  const res = await fetchImpl(
    `https://chromewebstore.googleapis.com/v2/publishers/${publisherId}/items/${itemId}:cancelSubmission`,
    { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Length': '0' } },
  )
  if (!res.ok) throw new Error(`cancelSubmission answered ${res.status} — ${(await res.text()).trim() || '(empty body)'}`)
}

/**
 * one release leg. a store still reviewing the last version gets that review cancelled and the new
 * version sent once more; when that is not possible the error carries `locked` so the caller arms
 * the hourly retry (today's behaviour), after saying loudly why.
 */
export async function publishChrome({ zipPath, creds, itemId, deps = {} }) {
  const log = deps.log || console.log
  const token = await refreshChromeAccessToken(creds, deps)
  const send = async () => {
    await uploadChromeZip(token, zipPath, itemId, deps)
    log('  chrome: publishing…')
    await publishChromeItem(token, itemId, deps)
  }
  log(`  chrome: uploading…`)
  try {
    await send()
  } catch (e) {
    if (!e.message.includes(CWS_LOCKED)) throw e
    const publisherId = creds[CWS_PUBLISHER_KEY]
    if (!publisherId) {
      log(
        `  chrome: still reviewing the last version and ${CWS_PUBLISHER_KEY} is not set, so it cannot be cancelled. ` +
          `add ${CWS_PUBLISHER_KEY}=<Publisher ID from the chrome web store developer dashboard account page> to ~/.config/heatsync/publish.env`,
      )
      throw lock(e)
    }
    try {
      log('  chrome: still reviewing the last version — cancelling that review, sending this one instead…')
      await cancelChromeSubmission(token, publisherId, itemId, deps)
      await send()
    } catch (e2) {
      log(`  chrome: !! cancel + resend FAILED (${e2.message.split('\n')[0]}) — falling back to the hourly retry, the old review stays`)
      throw lock(e2)
    }
  }
}

function lock(e) {
  e.locked = true
  return e
}
