// saved-local.js — saved posts with no heatsync account. The ids live on this device (chrome.storage.local
// `hs_saved_posts`, newest first); the saved view reads the public rows by id. At login each id is saved to
// the account the same way a tap on "save" does (POST /api/bookmarks/:id), and leaves the device once taken.
//
// No import/export: concatenated into the multichat bundle (build.js).

const SAVED_LOCAL_KEY = 'hs_saved_posts'
const SAVED_LOCAL_CAP = 200
const SAVED_LOCAL_ID = /^[0-9a-z]{1,12}$/i

/** @param {unknown} raw whatever storage held: only plain post ids, unique, capped */
function savedLocalClean(raw) {
  const out = []
  const seen = new Set()
  if (!Array.isArray(raw)) return out
  for (const id of raw) {
    if (typeof id !== 'string' || !SAVED_LOCAL_ID.test(id) || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= SAVED_LOCAL_CAP) break
  }
  return out
}

/** the ids, newest first; [] when storage cannot be read */
async function savedLocalRead() {
  try {
    return savedLocalClean((await api.storage.local.get(SAVED_LOCAL_KEY))?.[SAVED_LOCAL_KEY])
  } catch (_) {
    return []
  }
}

/** 'ok' | 'full' | 'error' — saving a held id or unsaving an absent one is 'ok' */
async function savedLocalSet(id, on) {
  if (!SAVED_LOCAL_ID.test(String(id))) return 'error'
  try {
    const list = (await savedLocalRead()).filter((x) => x !== id)
    if (on) {
      if (list.length >= SAVED_LOCAL_CAP) return 'full'
      list.unshift(id)
    }
    await api.storage.local.set({ [SAVED_LOCAL_KEY]: list })
    return 'ok'
  } catch (_) {
    return 'error'
  }
}

let _savedMerging = false
/**
 * Signed in: move what was saved on this device to the account. One at a time, newest last so the account's
 * order matches. A post the account already holds or that is gone counts as taken; anything else (rate limit,
 * offline, a lapsed login) stops the run and leaves the rest for the next login.
 */
async function savedLocalMerge() {
  if (_savedMerging || !hsAuthToken) return 0
  _savedMerging = true
  let moved = 0
  try {
    for (const id of (await savedLocalRead()).reverse()) {
      if (!hsAuthToken) break
      const r = await apiFetch(`/api/bookmarks/${encodeURIComponent(id)}`, { method: 'POST' })
      if (!r?.ok && r?.status !== 409 && r?.status !== 404) break
      await savedLocalSet(id, false)
      if (r.ok) feedBookmarkSet(id, true)
      moved++
    }
  } catch (_) {
  } finally {
    _savedMerging = false
  }
  return moved
}
