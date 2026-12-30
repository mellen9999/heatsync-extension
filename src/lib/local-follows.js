// Follows kept on this browser for someone who is signed out of heatsync: [{ id, username }] under one
// chrome.storage.local key (every tab and the background read the same list). Mirrors the site's
// heatsync_local_follows. When the person signs in, lfMerge moves each one to the account.
// Bundled into the multichat and background scripts like the rest of src/lib (build.js LIB_ORDER, BG_LIB).
// Every function takes the storage area, so a tab and the worker share the code and a test can fake it.

const LF_KEY = 'heatsync_local_follows'
const LF_TAGS_KEY = 'heatsync_local_tags' // the same list shape for followed hashtags ({ id: tag, username: '' }); every function below takes the key last
// Channels followed by name only, for live lines (no heatsync account behind them): the same list shape, ids
// `w-twitch-<login>` and `w-kick-<slug>`, the username the channel's name. Never moved to the account (lfMerge is not run
// on this key): they have no heatsync id to move, and a login never takes one off.
const LF_WATCH_KEY = 'heatsync_local_watch'
const LF_CAP = 200
const LF_ID = /^[a-zA-Z0-9_-]{1,50}$/

/** @param {unknown} raw whatever storage held: only well-formed, unique entries survive */
function lfClean(raw) {
  const out = []
  const seen = new Set()
  if (!Array.isArray(raw)) return out
  for (const e of raw) {
    const id = typeof e?.id === 'string' ? e.id : ''
    if (!LF_ID.test(id) || seen.has(id)) continue
    seen.add(id)
    out.push({ id, username: typeof e.username === 'string' ? e.username.slice(0, 100) : '' })
    if (out.length >= LF_CAP) break
  }
  return out
}

/** the list, or [] when storage cannot be read */
async function lfRead(store, key = LF_KEY) {
  try {
    return lfClean((await store.get(key))?.[key])
  } catch (_) {
    return []
  }
}

/** 'added' | 'have' | 'full' | 'error' */
async function lfAdd(store, id, username, key = LF_KEY) {
  if (!LF_ID.test(String(id))) return 'error'
  try {
    const list = await lfRead(store, key)
    if (list.some((e) => e.id === id)) return 'have'
    if (list.length >= LF_CAP) return 'full'
    list.push({ id, username: String(username || '') })
    await store.set({ [key]: list })
    return 'added'
  } catch (_) {
    return 'error'
  }
}

/**
 * Add many in ONE write (an import): the new ones up to the cap, the rest counted. The list is re-read
 * first, so a follow made meanwhile is kept. Answers { added, have, full } (full: some did not fit) or
 * null when storage failed.
 */
async function lfAddMany(store, entries, key = LF_KEY) {
  try {
    const list = await lfRead(store, key)
    const known = new Set(list.map((e) => e.id))
    let added = 0
    let have = 0
    let full = false
    for (const e of entries) {
      if (!LF_ID.test(String(e?.id))) continue
      if (known.has(e.id)) {
        have++
        continue
      }
      if (list.length >= LF_CAP) {
        full = true
        break
      }
      known.add(e.id)
      list.push({ id: e.id, username: String(e.username || '').slice(0, 100) })
      added++
    }
    if (added) await store.set({ [key]: list })
    return { added, have, full }
  } catch (_) {
    return null
  }
}

/** true when the entry is gone (or never was) */
async function lfRemove(store, id, key = LF_KEY) {
  try {
    const list = await lfRead(store, key)
    const next = list.filter((e) => e.id !== id)
    if (next.length !== list.length) await store.set({ [key]: next })
    return true
  } catch (_) {
    return false
  }
}

/** the path that follows `e` on the account; a kick id also names the person, the server cannot look one up */
function lfFollowPath(e) {
  const hint = e.username && /^kick_\d+$/.test(e.id) ? `?kickUsername=${encodeURIComponent(e.username)}` : ''
  return `/api/follow/${encodeURIComponent(e.id)}${hint}`
}

/**
 * Move the local follows to the account, one at a time. post(entry) answers the HTTP status (throws when
 * offline). 200/409 done and 400/404 can never work: both leave the list. 429/5xx/throw keep the entry for
 * next time, and 429 (or 401: not really signed in) ends the run. The list is re-read after every step, so a
 * follow added meanwhile is never overwritten. Answers how many left the list.
 */
async function lfMerge(store, post, key = LF_KEY) {
  let moved = 0
  for (const e of await lfRead(store, key)) {
    let status = 0
    try {
      status = await post(e)
    } catch (_) {}
    if (status === 429 || status === 401) break
    if ((status === 200 || status === 409 || status === 400 || status === 404) && (await lfRemove(store, e.id, key)))
      moved++
  }
  return moved
}

/** the watch entry for a channel: { id, username } or null when the platform or name is not one the live check reads */
function lfWatchEntry(platform, login) {
  const name = String(login || '').toLowerCase()
  if (platform === 'twitch' && /^[a-z0-9_]{1,25}$/.test(name)) return { id: `w-twitch-${name}`, username: name }
  if (platform === 'kick' && /^[a-z0-9_-]{1,25}$/.test(name)) return { id: `w-kick-${name}`, username: name }
  return null
}
