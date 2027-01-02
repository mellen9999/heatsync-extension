// follow-events.js — which followed channels show their went-live / switched / offline lines: the data and the
// edits behind the settings manager (the panel itself is follow-events-ui.js).
//
// The SERVER holds the filter. The account's two settings, followEventChannels and followEventGames, are applied
// before a line is sent to any app, so this file never decides what shows. It reads the two settings and the
// person's twitch follow list, and edits the settings by the site's rules (hsFollowEvt, shared/follow-event-filters.ts:
// what a click on a channel means, check all, a game added). Every call goes through apiFetch → the background
// api_fetch proxy, the same routes the site's editor uses.
//
//   feData / feUi              what is loaded; what outlives a redraw (search, cursor, scroll, focus)
//   feLoadSettings()           the two lists, from /api/settings          → true when the screen must redraw
//   feLoadFollows(force)       the twitch follow list, kept 5 minutes
//   feLoadCategories()         live category names for the game box's suggestions
//   feRows() / feFilterRows()  every channel row; the rows a search shows; feWindow() the rows a scroll position draws
//   feToggle / feSetAll / feAddGame / feRemoveGame / feClearGames   the edits: shown at once, then sent
//   feAccountHides(p, c)       does the account's list hide this channel's lines (the gate; feWarm reads it without the panel)
//   feOnPush(msg)              the lists were edited on another client (the `follow_event_filters_changed` push)

const FE_FOLLOWS_TTL_MS = 5 * 60_000
const FE_CATS_TTL_MS = 10 * 60_000
const FE_RETRY_MS = 15000
const FE_REFRESH_MS = 5 * 60_000
const FE_BLANK = () => ({ mode: 'all', list: [] })
const feCollate = new Intl.Collator().compare

/** @typedef {{ at: number, channels: { login: string, displayName: string }[], logins: Set<string> }} FeFollows */

const feData = {
  loaded: false,
  loading: false,
  at: 0, // when the lists were last read
  failedAt: 0,
  unauthed: false,
  channels: FE_BLANK(), // { mode, list }: the minority, see shared/follow-event-filters.ts
  games: [],
  follows: /** @type {FeFollows | null} */ (null),
  followsStatus: '', // '' | 'loading' | 'failed' | 'no_twitch' | 'relink'
  note: '', // 'full': the list refused a change that would overfill it
  gamesNote: '', // 'full'
  saving: false,
  dirty: { channels: false, games: false },
}
// What outlives a redraw: the panel is drawn again on a settings change, and the search, the cursor and the scroll
// must not reset under someone mid-search.
const feUi = { query: '', cursor: 0, top: 0, game: '', focus: '' }
let feCats = null // { at, names }
let feRowsMemo = null // { follows, extraKey, rows }

const feBusy = () => feData.saving || feData.dirty.channels || feData.dirty.games

/** take lists as the account has them; `undefined` leaves that one alone. @returns {boolean} something changed */
function feAdopt(channels, games) {
  let changed = false
  if (channels !== undefined) {
    const next = hsFollowEvt.normalizeFollowEventChannels(channels) || FE_BLANK()
    if (JSON.stringify(next) !== JSON.stringify(feData.channels)) {
      feData.channels = next
      changed = true
    }
  }
  if (games !== undefined) {
    const next = hsFollowEvt.normalizeFollowEventGames(games) || []
    if (JSON.stringify(next) !== JSON.stringify(feData.games)) {
      feData.games = next
      changed = true
    }
  }
  return changed
}

/** does the account's list hide this channel's event lines (the gate every yellow line asks, follow-event-hide.js) */
function feAccountHides(platform, channel) {
  if (!hsAuthToken || !feData.loaded) return false
  const key = hsFollowEvt.followEventKey(platform, channel)
  // the server's own rule: in 'only' mode a name that is no channel is not on the list either
  return key ? !hsFollowEvt.isChannelShown(feData.channels, key) : feData.channels.mode === 'only'
}

/** signed in, read the two lists now, with no panel open: at start, at login, and when the socket is back (a change sent while it was away is never replayed) */
function feWarm() {
  if (hsAuthToken) void feLoadSettings().catch((e) => log('[follow-events] read failed', e))
}

/** signed out: what the last account's list said is not the next person's */
function feForget() {
  feData.loaded = false
  feData.channels = FE_BLANK()
  feData.games = []
}

/** read the account's two lists. A change this device has not sent yet is newer than the answer, and stays. */
async function feLoadSettings() {
  if (feData.loading) return false
  const first = !feData.loaded
  feData.loading = true
  const r = await apiFetch('/api/settings')
  feData.loading = false
  if (!r?.ok) {
    feData.failedAt = Date.now()
    feData.unauthed = r?.status === 401
    return first
  }
  const s = r.data?.settings || {}
  const changed = feBusy() ? false : feAdopt(s.followEventChannels ?? null, s.followEventGames ?? null)
  feData.loaded = true
  feData.failedAt = 0
  feData.unauthed = false
  feData.at = Date.now()
  return first || changed
}

/** the twitch follow list (the one the server polls), as a status the panel can say in words */
async function feLoadFollows(force = false) {
  const f = feData.follows
  if (!force && f && Date.now() - f.at < FE_FOLLOWS_TTL_MS) return
  if (feData.followsStatus === 'loading') return
  feData.followsStatus = 'loading'
  try {
    const r = await apiFetch('/api/twitch/followed-channels')
    const list = r?.ok ? r.data?.channels : null
    if (Array.isArray(list)) {
      const channels = list
        .filter((c) => c && typeof c.login === 'string' && c.login)
        .map((c) => ({
          login: c.login.toLowerCase(),
          displayName: typeof c.displayName === 'string' && c.displayName ? c.displayName : c.login,
        }))
      feData.follows = { at: Date.now(), channels, logins: new Set(channels.map((c) => c.login)) }
      feData.followsStatus = ''
    } else if (r?.status === 401) {
      // the server says which: a link with no follows grant needs reconnecting, no link at all needs linking
      feData.followsStatus = r.error === 'relink_required' ? 'relink' : 'no_twitch'
    } else {
      feData.followsStatus = 'failed'
    }
  } catch (e) {
    log('[follow-events] follow list failed', e)
    feData.followsStatus = 'failed'
  }
}

/** live category names for the game box's suggestions; best effort, a failure is just no suggestions */
async function feLoadCategories() {
  if (feCats && Date.now() - feCats.at < FE_CATS_TTL_MS) return feCats.names
  const r = await apiFetch('/api/live/categories')
  const names = (Array.isArray(r?.data?.categories) ? r.data.categories : [])
    .map((c) => c?.name)
    .filter((n) => typeof n === 'string' && n)
  if (r?.ok) feCats = { at: Date.now(), names }
  return names
}

/**
 * The rows the list draws: every follow, plus any listed channel the follow list does not hold (a kick channel
 * hidden from a row menu, a login you unfollowed), sorted by name. Twitch rows are keyed by their bare login, which
 * is what the list stores for twitch. Kept while neither the follows nor the off-list names change.
 */
function feRows() {
  const follows = feData.follows
  const extra = feData.channels.list.filter((k) => !follows?.logins.has(k)).sort()
  const extraKey = extra.join(',')
  if (feRowsMemo && feRowsMemo.follows === follows && feRowsMemo.extraKey === extraKey) return feRowsMemo.rows
  const byKey = new Map()
  for (const c of follows?.channels || []) byKey.set(c.login, { key: c.login, label: c.displayName })
  for (const k of extra) byKey.set(k, { key: k, label: k })
  const rows = [...byKey.values()].map((r) => ({ ...r, lc: r.label.toLowerCase() }))
  rows.sort((a, b) => feCollate(a.lc, b.lc))
  feRowsMemo = { follows, extraKey, rows }
  return rows
}

/** the slice of `total` rows (each `h` tall) a scroll box `visible` tall shows at `top`, plus `over` either side */
function feWindow(top, visible, h, total, over) {
  const first = Math.max(0, Math.floor(top / h) - over)
  const last = Math.min(total, Math.ceil((top + visible) / h) + over)
  return { first, last }
}

/** the rows a search shows: the label or the key holds every typed word */
function feFilterRows(rows, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return rows
  return rows.filter((r) => words.every((w) => r.lc.includes(w) || r.key.includes(w)))
}

// ── edits ──────────────────────────────────────────────────────────────────

function feCommitChannels(next) {
  if (!next) {
    feData.note = 'full'
    return false
  }
  feData.note = ''
  if (JSON.stringify(next) === JSON.stringify(feData.channels)) return true
  feData.channels = next
  feData.dirty.channels = true
  void feFlush()
  return true
}

/** one channel shown or hidden (the opposite of what it is now) */
function feToggle(key) {
  const st = feData.channels
  return feCommitChannels(hsFollowEvt.setChannelsShown(st, [key], !hsFollowEvt.isChannelShown(st, key)))
}

/** check all / uncheck all: `keys` is what the search shows, or `everything` when nothing is typed */
function feSetAll(keys, shown, everything) {
  if (!everything && !keys.length) return true // a search with no rows: nothing to check
  return feCommitChannels(hsFollowEvt.setChannelsShown(feData.channels, keys, shown, everything))
}

function feCommitGames(next) {
  feData.gamesNote = ''
  if (JSON.stringify(next) === JSON.stringify(feData.games)) return true
  feData.games = next
  feData.dirty.games = true
  void feFlush()
  return true
}

/** add a game by the typed name; false (and a note when the list is full) when nothing was added */
function feAddGame(raw) {
  const next = hsFollowEvt.withGame(feData.games, raw)
  if (!next) {
    feData.gamesNote =
      String(raw).trim() !== '' && feData.games.length >= hsFollowEvt.MAX_FOLLOW_EVENT_GAMES ? 'full' : ''
    return false
  }
  return feCommitGames(next)
}

const feRemoveGame = (name) => feCommitGames(hsFollowEvt.withoutGame(feData.games, name))
const feClearGames = () => feCommitGames([])

/**
 * Send what changed. One write at a time, and each carries the latest state, so a run of clicks is a few
 * requests and the last word is the person's. A write the server does not take puts the account's lists back
 * on screen (the server is the one place the filter lives) and says so.
 */
async function feFlush() {
  if (feData.saving) return
  feData.saving = true
  let failed = false
  try {
    while (feData.dirty.channels || feData.dirty.games) {
      const patches = {}
      if (feData.dirty.channels) patches.followEventChannels = feData.channels
      if (feData.dirty.games) patches.followEventGames = feData.games
      feData.dirty.channels = false
      feData.dirty.games = false
      const r = await apiFetch('/api/settings', { method: 'PUT', body: { patches } })
      // it took them only when it says when: a server that does not know the setting yet answers ok and stores nothing
      if (!(r?.ok && typeof r.ts === 'number')) {
        failed = true
        break
      }
    }
  } finally {
    feData.saving = false
  }
  if (!failed) return
  feData.dirty.channels = false
  feData.dirty.games = false
  showToast(t('mc_feed_action_failed'), 'error')
  if (await feLoadSettings()) feRepaint()
}

/** the account's lists changed elsewhere: another device, the site, a row menu "hide events" here */
function feOnPush(msg) {
  if (!hsAuthToken || !feData.loaded || feBusy()) return false
  if (feAdopt(msg?.channels, msg?.games)) feRepaint()
  return true
}
