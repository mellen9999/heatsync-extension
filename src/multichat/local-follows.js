// Signed out, a follow lives on this browser (lib/local-follows.js). This is the page's side: a copy of the
// list held in memory so a card or a menu can ask "do I follow them" without waiting on storage, and the one
// place a follow or an unfollow is written when there is no account.
let hsLocalFollows = []
let _hsLocalFollowsWatching = false

/** true only when the login is known gone: null (still being read) keeps the account path */
function hsLocalFollowMode() {
  return typeof hsAuthToken !== 'undefined' && hsAuthToken === false
}

function hsLocalFollowing(id) {
  return !!id && hsLocalFollows.some((e) => e.id === id)
}

async function hsLocalFollowsLoad() {
  hsLocalFollows = await lfRead(api.storage.local)
  return hsLocalFollows
}

/** start keeping the copy fresh: a follow made in another tab shows here, and the feed asks again */
function hsLocalFollowsInit() {
  hsLocalFollowsLoad().catch(() => {})
  if (_hsLocalFollowsWatching) return
  _hsLocalFollowsWatching = true
  const c = /** @type {any} */ (cleanup)
  c.addListener(api.storage.onChanged, (changes, area) => {
    if (area !== 'local' || !changes[LF_KEY]) return
    hsLocalFollows = lfClean(changes[LF_KEY].newValue)
    feedLoaded = false
  })
}

/** a card's profile, with its follow state read from the local list when signed out (the server answers none) */
function hsLocalFollowOverlay(profile) {
  if (!hsLocalFollowMode() || !profile?.id) return profile
  const on = hsLocalFollowing(profile.id)
  profile.relationship = { ...(profile.relationship || {}), youFollow: on, isFollowing: on }
  return profile
}

/** follow or unfollow with no account. 'ok' | 'full' | 'error' */
async function hsLocalFollowSet(id, username, want) {
  const store = api.storage.local
  if (!want) {
    const ok = await lfRemove(store, id)
    if (ok) hsLocalFollows = hsLocalFollows.filter((e) => e.id !== id)
    return ok ? 'ok' : 'error'
  }
  const r = await lfAdd(store, id, username)
  if (r === 'added') hsLocalFollows = [...hsLocalFollows, { id, username: String(username || '') }]
  return r === 'added' || r === 'have' ? 'ok' : r
}

/** the feed signed out: the followed authors' posts by time, no login. Nobody followed: an empty page, so
 *  the caller's hot fallback fills the tab. */
async function hsLocalFeedFetch(cursor) {
  if (!cursor) await hsLocalFollowsLoad()
  if (!hsLocalFollows.length) return { ok: true, data: { messages: [] } }
  const authors = hsLocalFollows.map((e) => encodeURIComponent(e.id)).join(',')
  const more = cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
  return apiFetch(`/api/messages?authors=${authors}&sort=time&limit=30${more}`, { auth: false })
}

/** "sync twitch follows" with no account: the background reads the browser's own twitch login and keeps the
 *  heatsync people among your follows on this device. Answers { ok, none?, text } (text: the button's next words). */
async function hsImportTwitchFollowsLocal() {
  let r = null
  try {
    r = await safeSendMessage({ type: 'import_twitch_follows_local' })
  } catch (_) {}
  // twitch answered and nobody you follow there has a heatsync account yet: say so (none: the feed stays empty, an
  // import again would find the same)
  // (the ones with no account are kept by name for their live lines, and count as synced)
  const n = (r?.added || 0) + (r?.watched || 0)
  if (r?.ok && !n && !r.have && !r.partial) return { ok: true, none: true, text: t('mc_local_import_none') }
  if (r?.ok)
    return {
      ok: true,
      text: (r.full && !r.watched) || r.watchFull ? t('mc_local_follow_full') : t('mc_social_synced', [String(n)]),
    }
  return { ok: false, text: hsImportFailText(r) }
}

/** the real reason a device sync failed, in words: the sender gate refused, no twitch login here, twitch refused
 *  (its own words when it gave some), the twitch tab it can ask through needs opening or reloading, twitch was
 *  too slow or out of reach, or the browser would not keep the list. Anything else: try again. */
const IMPORT_WHY_KEY = {
  no_tab: 'mc_local_import_open_twitch',
  stale_tab: 'mc_local_import_reload_twitch',
  slow: 'mc_local_import_twitch_slow',
  offline: 'mc_local_import_offline',
}
function hsImportFailText(r) {
  const why = r?.error
  if (why === 'twitch_login') return t('mc_local_import_twitch_login')
  if (why === 'unauthorized sender') return t('mc_local_import_sender')
  if (why === 'storage') return t('mc_local_import_storage')
  if (why === 'twitch_unavailable') {
    if (r.reason) return t('mc_local_import_twitch_said', [String(r.reason).slice(0, 60)])
    return t(Object.hasOwn(IMPORT_WHY_KEY, r.why) ? IMPORT_WHY_KEY[r.why] : 'mc_local_import_twitch_down')
  }
  return t('mc_social_try_again')
}
